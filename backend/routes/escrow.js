const express = require("express");
const router = express.Router();

const db = require("../database/database");
const { marketplaceContract } = require("../services/blockchain");
const { verifyToken, requireRoles, isAdmin } = require("../middleware/auth");

const ESCROW_TIMEOUT_MS = 72 * 60 * 60 * 1000;

function sanitizeOrderForUser(order, user) {
    if (!order) return null;
    const copy = { ...order };
    const isSeller = user.role === "STUDENT" && user.studentId === order.seller_student_id;
    const isAdminUser = user.role === "ADMIN";
    if (!isSeller && !isAdminUser) {
        delete copy.delivery_qr_payload;
    }
    return copy;
}

function computeLocalTimeout(order) {
    if (!order || order.status !== "LOCKED" || !order.created_at) return false;
    const createdMs = new Date(order.created_at).getTime();
    if (Number.isNaN(createdMs)) return false;
    return Date.now() - createdMs >= ESCROW_TIMEOUT_MS;
}

// GET /api/escrow/orders - Orders for logged-in student or all orders for ADMIN
router.get("/orders", verifyToken, requireRoles("STUDENT", "ADMIN"), async (req, res) => {
    try {
        const { status, role } = req.query;
        const conditions = [];
        const params = [];

        if (req.user.role === "STUDENT") {
            if (role === "buyer") {
                conditions.push(`eo.buyer_student_id = ?`);
                params.push(req.user.studentId);
            } else if (role === "seller") {
                conditions.push(`eo.seller_student_id = ?`);
                params.push(req.user.studentId);
            } else {
                conditions.push(`(eo.buyer_student_id = ? OR eo.seller_student_id = ?)`);
                params.push(req.user.studentId, req.user.studentId);
            }
        }

        if (status) {
            const st = String(status).toUpperCase();
            if (["LOCKED", "SETTLE_PENDING", "COMPLETED", "REFUNDED", "DISPUTED"].includes(st)) {
                conditions.push(`eo.status = ?`);
                params.push(st);
            }
        }

        const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
        const rows = await db.allAsync(
            `SELECT eo.*, mi.title AS item_title, mi.image_url AS item_image_url
             FROM escrow_orders eo
             JOIN marketplace_items mi ON mi.id = eo.item_id
             ${where}
             ORDER BY eo.id DESC`,
            params
        );

        const orders = rows.map((row) => ({
            ...sanitizeOrderForUser(row, req.user),
            isTimedOut: computeLocalTimeout(row)
        }));

        res.json({ orders });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/escrow/orders/:id - Order detail (only buyer, seller, or ADMIN)
router.get("/orders/:id", verifyToken, requireRoles("STUDENT", "ADMIN"), async (req, res) => {
    try {
        const order = await db.getAsync(
            `SELECT eo.*, mi.title AS item_title, mi.image_url AS item_image_url
             FROM escrow_orders eo
             JOIN marketplace_items mi ON mi.id = eo.item_id
             WHERE eo.id = ?`,
            [req.params.id]
        );
        if (!order) {
            return res.status(404).json({ error: "Không tìm thấy đơn hàng Escrow" });
        }

        if (
            req.user.role === "STUDENT" &&
            req.user.studentId !== order.buyer_student_id &&
            req.user.studentId !== order.seller_student_id
        ) {
            return res.status(403).json({ error: "Bạn không có quyền xem đơn hàng này" });
        }

        let onchainTimedOut = false;
        try {
            onchainTimedOut = await marketplaceContract.isOrderTimedOut(order.onchain_order_id);
        } catch (_) {
            onchainTimedOut = false;
        }

        res.json({
            ...sanitizeOrderForUser(order, req.user),
            isTimedOut: computeLocalTimeout(order) || Boolean(onchainTimedOut)
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/escrow/orders/:id/cancel - Seller or Admin cancels LOCKED order
router.post("/orders/:id/cancel", verifyToken, requireRoles("STUDENT", "ADMIN"), async (req, res) => {
    try {
        const order = await db.getAsync(`SELECT * FROM escrow_orders WHERE id = ?`, [req.params.id]);
        if (!order) {
            return res.status(404).json({ error: "Không tìm thấy đơn hàng Escrow" });
        }

        const isSeller = req.user.role === "STUDENT" && req.user.studentId === order.seller_student_id;
        if (req.user.role !== "ADMIN" && !isSeller) {
            return res.status(403).json({ error: "Chỉ người bán hoặc Admin mới được hủy đơn hàng" });
        }

        if (order.status !== "LOCKED") {
            return res.status(409).json({ error: "Chỉ có thể hủy đơn hàng đang ở trạng thái LOCKED" });
        }

        const tx = await marketplaceContract.cancelOrder(order.onchain_order_id);
        if (tx && typeof tx.wait === "function") await tx.wait();

        const nextItemStatus = req.body && req.body.cancelListing ? "CANCELLED" : "AVAILABLE";

        await db.runAsync(
            `UPDATE escrow_orders SET status = 'REFUNDED', settle_tx_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [tx ? tx.hash : null, order.id]
        );
        await db.runAsync(
            `UPDATE marketplace_items SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [nextItemStatus, order.item_id]
        );

        const updated = await db.getAsync(`SELECT * FROM escrow_orders WHERE id = ?`, [order.id]);
        res.json({ success: true, order: sanitizeOrderForUser(updated, req.user) });
    } catch (err) {
        res.status(502).json({ error: "Hủy đơn hàng trên Blockchain thất bại", details: err.message });
    }
});

// POST /api/escrow/orders/:id/confirm - Buyer direct confirmation (atomic LOCKED -> SETTLE_PENDING)
router.post("/orders/:id/confirm", verifyToken, requireRoles("STUDENT"), async (req, res) => {
    let lockedForSettle = false;
    const orderId = parseInt(req.params.id, 10);

    try {
        const order = await db.getAsync(`SELECT * FROM escrow_orders WHERE id = ?`, [orderId]);
        if (!order) {
            return res.status(404).json({ error: "Không tìm thấy đơn hàng Escrow" });
        }
        if (order.buyer_student_id !== req.user.studentId) {
            return res.status(403).json({ error: "Chỉ người mua mới có quyền xác nhận đã nhận hàng" });
        }

        const lockRes = await db.runAsync(
            `UPDATE escrow_orders SET status = 'SETTLE_PENDING', updated_at = CURRENT_TIMESTAMP
             WHERE id = ? AND status = 'LOCKED'`,
            [order.id]
        );
        if (lockRes.changes === 0) {
            return res.status(409).json({ error: "Đơn hàng không ở trạng thái LOCKED hoặc đang được giải ngân" });
        }
        lockedForSettle = true;

        let tx;
        try {
            tx = await marketplaceContract.confirmDelivery(order.onchain_order_id);
            if (tx && typeof tx.wait === "function") await tx.wait();
        } catch (chainErr) {
            await db.runAsync(
                `UPDATE escrow_orders SET status = 'LOCKED', updated_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND status = 'SETTLE_PENDING'`,
                [order.id]
            );
            lockedForSettle = false;
            const isTimeout = /timeout|ETIMEDOUT|ECONNABORTED/i.test(chainErr.message || "");
            return res.status(isTimeout ? 504 : 502).json({
                error: "Giải ngân trên Blockchain thất bại, đã hoàn trạng thái LOCKED",
                details: chainErr.message
            });
        }

        await db.runAsync(
            `UPDATE escrow_orders SET status = 'COMPLETED', settle_tx_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [tx ? tx.hash : null, order.id]
        );
        await db.runAsync(
            `UPDATE marketplace_items SET status = 'SOLD', updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [order.item_id]
        );

        const updated = await db.getAsync(`SELECT * FROM escrow_orders WHERE id = ?`, [order.id]);
        res.json({ success: true, order: sanitizeOrderForUser(updated, req.user) });
    } catch (err) {
        if (lockedForSettle) {
            await db
                .runAsync(
                    `UPDATE escrow_orders SET status = 'LOCKED', updated_at = CURRENT_TIMESTAMP
                     WHERE id = ? AND status = 'SETTLE_PENDING'`,
                    [orderId]
                )
                .catch(() => {});
        }
        res.status(500).json({ error: err.message });
    }
});

// POST /api/escrow/orders/:id/dispute - Raise dispute (Buyer anytime while LOCKED, Seller if >= 72h, Admin)
router.post("/orders/:id/dispute", verifyToken, requireRoles("STUDENT", "ADMIN"), async (req, res) => {
    try {
        const order = await db.getAsync(`SELECT * FROM escrow_orders WHERE id = ?`, [req.params.id]);
        if (!order) {
            return res.status(404).json({ error: "Không tìm thấy đơn hàng Escrow" });
        }
        if (order.status !== "LOCKED") {
            return res.status(409).json({ error: "Chỉ có thể khiếu nại đơn hàng đang ở trạng thái LOCKED" });
        }

        const isBuyer = req.user.role === "STUDENT" && req.user.studentId === order.buyer_student_id;
        const isSeller = req.user.role === "STUDENT" && req.user.studentId === order.seller_student_id;

        if (req.user.role === "STUDENT") {
            if (!isBuyer && !isSeller) {
                return res.status(403).json({ error: "Bạn không liên quan tới đơn hàng này" });
            }
            if (isSeller && !isBuyer) {
                let onchainTimedOut = false;
                try {
                    onchainTimedOut = await marketplaceContract.isOrderTimedOut(order.onchain_order_id);
                } catch (_) {
                    onchainTimedOut = false;
                }
                if (!computeLocalTimeout(order) && !onchainTimedOut) {
                    return res.status(403).json({
                        error: "Người bán chỉ được mở tranh chấp khi đơn hàng quá hạn 72 giờ"
                    });
                }
            }
        }

        const { reason, image_url } = req.body || {};
        const tx = await marketplaceContract.raiseDispute(order.onchain_order_id);
        if (tx && typeof tx.wait === "function") await tx.wait();

        await db.runAsync(
            `UPDATE escrow_orders
             SET status = 'DISPUTED', dispute_reason = ?, dispute_image_url = ?, updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [
                reason ? String(reason).trim() : "Tranh chấp giao dịch Escrow",
                image_url ? String(image_url).trim() : null,
                order.id
            ]
        );

        const updated = await db.getAsync(`SELECT * FROM escrow_orders WHERE id = ?`, [order.id]);
        res.json({ success: true, order: sanitizeOrderForUser(updated, req.user) });
    } catch (err) {
        res.status(502).json({ error: "Mở tranh chấp trên Blockchain thất bại", details: err.message });
    }
});

// POST /api/escrow/orders/:id/resolve - Admin resolves DISPUTED order
router.post("/orders/:id/resolve", verifyToken, isAdmin, async (req, res) => {
    try {
        const { releaseToSeller, relistItem } = req.body || {};
        if (typeof releaseToSeller !== "boolean") {
            return res.status(400).json({ error: "Trường releaseToSeller (boolean) là bắt buộc" });
        }

        const order = await db.getAsync(`SELECT * FROM escrow_orders WHERE id = ?`, [req.params.id]);
        if (!order) {
            return res.status(404).json({ error: "Không tìm thấy đơn hàng Escrow" });
        }
        if (order.status !== "DISPUTED") {
            return res.status(409).json({ error: "Đơn hàng không ở trạng thái DISPUTED" });
        }

        const tx = await marketplaceContract.resolveDispute(order.onchain_order_id, releaseToSeller);
        if (tx && typeof tx.wait === "function") await tx.wait();

        const nextOrderStatus = releaseToSeller ? "COMPLETED" : "REFUNDED";
        const nextItemStatus = releaseToSeller ? "SOLD" : relistItem ? "AVAILABLE" : "CANCELLED";

        await db.runAsync(
            `UPDATE escrow_orders SET status = ?, settle_tx_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [nextOrderStatus, tx ? tx.hash : null, order.id]
        );
        await db.runAsync(
            `UPDATE marketplace_items SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [nextItemStatus, order.item_id]
        );

        const updated = await db.getAsync(`SELECT * FROM escrow_orders WHERE id = ?`, [order.id]);
        res.json({ success: true, order: updated });
    } catch (err) {
        res.status(502).json({ error: "Xử lý tranh chấp trên Blockchain thất bại", details: err.message });
    }
});

// POST /api/escrow/orders/:id/refund - Admin directly refunds LOCKED or DISPUTED order
router.post("/orders/:id/refund", verifyToken, isAdmin, async (req, res) => {
    try {
        const order = await db.getAsync(`SELECT * FROM escrow_orders WHERE id = ?`, [req.params.id]);
        if (!order) {
            return res.status(404).json({ error: "Không tìm thấy đơn hàng Escrow" });
        }
        if (order.status !== "LOCKED" && order.status !== "DISPUTED") {
            return res.status(409).json({ error: "Chỉ có thể hoàn tiền đơn hàng ở trạng thái LOCKED hoặc DISPUTED" });
        }

        const tx = await marketplaceContract.refundOrder(order.onchain_order_id);
        if (tx && typeof tx.wait === "function") await tx.wait();

        const nextItemStatus = req.body && req.body.cancelListing ? "CANCELLED" : "AVAILABLE";

        await db.runAsync(
            `UPDATE escrow_orders SET status = 'REFUNDED', settle_tx_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [tx ? tx.hash : null, order.id]
        );
        await db.runAsync(
            `UPDATE marketplace_items SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [nextItemStatus, order.item_id]
        );

        const updated = await db.getAsync(`SELECT * FROM escrow_orders WHERE id = ?`, [order.id]);
        res.json({ success: true, order: updated });
    } catch (err) {
        res.status(502).json({ error: "Hoàn tiền đơn hàng trên Blockchain thất bại", details: err.message });
    }
});

module.exports = router;
