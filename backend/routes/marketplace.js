const express = require("express");
const router = express.Router();
const { ethers } = require("ethers");

const db = require("../database/database");
const { tokenContract, marketplaceContract } = require("../services/blockchain");
const { verifyToken, isStudent } = require("../middleware/auth");
const {
    QR_TYPES,
    getQrHmacSecret,
    generateNonce,
    signQrPayload,
    hashQrToken
} = require("../utils/qrSecurity");

// GET /api/marketplace/items - Search, filter, paginate marketplace items
router.get("/items", verifyToken, async (req, res) => {
    try {
        const { q, category, status } = req.query;
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
        const offset = (page - 1) * limit;

        const conditions = [];
        const params = [];

        if (status) {
            const st = String(status).toUpperCase();
            if (["AVAILABLE", "PENDING_LOCK", "IN_ESCROW", "SOLD", "CANCELLED"].includes(st)) {
                conditions.push(`mi.status = ?`);
                params.push(st);
            }
        } else {
            conditions.push(`mi.status = 'AVAILABLE'`);
        }

        if (category) {
            conditions.push(`LOWER(mi.category) = LOWER(?)`);
            params.push(String(category).trim());
        }

        if (q) {
            conditions.push(`(LOWER(mi.title) LIKE LOWER(?) OR LOWER(COALESCE(mi.condition_note, '')) LIKE LOWER(?))`);
            const like = `%${String(q).trim()}%`;
            params.push(like, like);
        }

        const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
        const countRow = await db.getAsync(
            `SELECT COUNT(*) AS total FROM marketplace_items mi ${where}`,
            params
        );
        const items = await db.allAsync(
            `SELECT mi.*, s.name AS seller_name
             FROM marketplace_items mi
             LEFT JOIN students s ON LOWER(s.studentId) = LOWER(mi.seller_student_id)
             ${where}
             ORDER BY mi.id DESC LIMIT ? OFFSET ?`,
            [...params, limit, offset]
        );

        res.json({
            items,
            pagination: {
                page,
                limit,
                total: countRow ? Number(countRow.total) : 0
            }
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/marketplace/my-items - Student's own listings
router.get("/my-items", verifyToken, isStudent, async (req, res) => {
    try {
        const items = await db.allAsync(
            `SELECT * FROM marketplace_items WHERE seller_student_id = ? ORDER BY id DESC`,
            [req.user.studentId]
        );
        res.json({ items });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/marketplace/items/:id - Item detail
router.get("/items/:id", verifyToken, async (req, res) => {
    try {
        const item = await db.getAsync(
            `SELECT mi.*, s.name AS seller_name
             FROM marketplace_items mi
             LEFT JOIN students s ON LOWER(s.studentId) = LOWER(mi.seller_student_id)
             WHERE mi.id = ?`,
            [req.params.id]
        );
        if (!item) {
            return res.status(404).json({ error: "Không tìm thấy vật phẩm" });
        }
        res.json(item);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/marketplace/items - Create listing (STUDENT only)
router.post("/items", verifyToken, isStudent, async (req, res) => {
    try {
        const { title, category, condition_note, price_token, image_url } = req.body || {};

        if (!title || !category || price_token === undefined) {
            return res.status(400).json({ error: "Thiếu thông tin bắt buộc: title, category, price_token" });
        }

        const price = Number(price_token);
        if (!Number.isInteger(price) || price <= 0) {
            return res.status(400).json({ error: "price_token phải là số nguyên dương" });
        }

        const ins = await db.runAsync(
            `INSERT INTO marketplace_items (seller_student_id, title, category, condition_note, price_token, image_url, status)
             VALUES (?, ?, ?, ?, ?, ?, 'AVAILABLE')`,
            [
                req.user.studentId,
                String(title).trim(),
                String(category).trim(),
                condition_note ? String(condition_note).trim() : null,
                price,
                image_url ? String(image_url).trim() : null
            ]
        );

        const created = await db.getAsync(`SELECT * FROM marketplace_items WHERE id = ?`, [ins.lastID]);
        res.status(201).json(created);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/marketplace/items/:id - Update listing (owner STUDENT only, AVAILABLE only)
router.put("/items/:id", verifyToken, isStudent, async (req, res) => {
    try {
        const item = await db.getAsync(`SELECT * FROM marketplace_items WHERE id = ?`, [req.params.id]);
        if (!item) {
            return res.status(404).json({ error: "Không tìm thấy vật phẩm" });
        }
        if (item.seller_student_id !== req.user.studentId) {
            return res.status(403).json({ error: "Bạn không có quyền chỉnh sửa tin đăng của người khác" });
        }
        if (item.status !== "AVAILABLE") {
            return res.status(409).json({ error: "Không thể chỉnh sửa vật phẩm khi không ở trạng thái AVAILABLE" });
        }

        const { title, category, condition_note, price_token, image_url } = req.body || {};
        const nextPrice = price_token !== undefined ? Number(price_token) : item.price_token;
        if (!Number.isInteger(nextPrice) || nextPrice <= 0) {
            return res.status(400).json({ error: "price_token phải là số nguyên dương" });
        }

        await db.runAsync(
            `UPDATE marketplace_items
             SET title = ?, category = ?, condition_note = ?, price_token = ?, image_url = ?, updated_at = CURRENT_TIMESTAMP
             WHERE id = ? AND status = 'AVAILABLE'`,
            [
                title !== undefined ? String(title).trim() : item.title,
                category !== undefined ? String(category).trim() : item.category,
                condition_note !== undefined ? String(condition_note).trim() : item.condition_note,
                nextPrice,
                image_url !== undefined ? String(image_url).trim() : item.image_url,
                item.id
            ]
        );

        const updated = await db.getAsync(`SELECT * FROM marketplace_items WHERE id = ?`, [item.id]);
        res.json(updated);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE /api/marketplace/items/:id - Soft cancel listing (owner STUDENT only, AVAILABLE only)
router.delete("/items/:id", verifyToken, isStudent, async (req, res) => {
    try {
        const item = await db.getAsync(`SELECT * FROM marketplace_items WHERE id = ?`, [req.params.id]);
        if (!item) {
            return res.status(404).json({ error: "Không tìm thấy vật phẩm" });
        }
        if (item.seller_student_id !== req.user.studentId) {
            return res.status(403).json({ error: "Bạn không có quyền gỡ tin đăng của người khác" });
        }
        if (item.status !== "AVAILABLE") {
            return res.status(409).json({ error: "Không thể gỡ vật phẩm đang trong giao dịch Escrow hoặc đã bán" });
        }

        const result = await db.runAsync(
            `UPDATE marketplace_items SET status = 'CANCELLED', updated_at = CURRENT_TIMESTAMP
             WHERE id = ? AND status = 'AVAILABLE'`,
            [item.id]
        );
        if (result.changes === 0) {
            return res.status(409).json({ error: "Trạng thái vật phẩm đã thay đổi" });
        }

        res.json({ success: true, message: "Đã gỡ tin đăng vật phẩm" });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/marketplace/items/:id/buy - Buy item via Escrow with atomic PENDING_LOCK (STUDENT only)
router.post("/items/:id/buy", verifyToken, isStudent, async (req, res) => {
    const itemId = parseInt(req.params.id, 10);
    if (!Number.isInteger(itemId) || itemId <= 0) {
        return res.status(400).json({ error: "ID vật phẩm không hợp lệ" });
    }

    const buyerStudentId = req.user.studentId;
    let lockedItem = false;

    try {
        const item = await db.getAsync(`SELECT * FROM marketplace_items WHERE id = ?`, [itemId]);
        if (!item) {
            return res.status(404).json({ error: "Không tìm thấy vật phẩm" });
        }

        if (item.seller_student_id.toLowerCase() === String(buyerStudentId).toLowerCase()) {
            return res.status(400).json({ error: "Bạn không thể tự mua vật phẩm của chính mình" });
        }

        const buyer = await db.getAsync(
            `SELECT * FROM students WHERE LOWER(studentId) = LOWER(?)`,
            [buyerStudentId]
        );
        const seller = await db.getAsync(
            `SELECT * FROM students WHERE LOWER(studentId) = LOWER(?)`,
            [item.seller_student_id]
        );

        if (!buyer || !ethers.isAddress(buyer.wallet)) {
            return res.status(404).json({ error: "Không tìm thấy ví hợp lệ của người mua" });
        }
        if (!seller || !ethers.isAddress(seller.wallet)) {
            return res.status(404).json({ error: "Không tìm thấy ví hợp lệ của người bán" });
        }

        // 1. Check buyer on-chain balance
        const balance = await tokenContract.balanceOf(buyer.wallet);
        if (BigInt(balance) < BigInt(item.price_token)) {
            return res.status(400).json({
                error: "Số dư token không đủ để đặt mua vật phẩm này",
                balance: balance.toString(),
                required: item.price_token
            });
        }

        // 2. Atomic transition AVAILABLE -> PENDING_LOCK BEFORE on-chain call
        const lockRes = await db.runAsync(
            `UPDATE marketplace_items
             SET status = 'PENDING_LOCK', updated_at = CURRENT_TIMESTAMP
             WHERE id = ? AND status = 'AVAILABLE'`,
            [itemId]
        );
        if (lockRes.changes === 0) {
            return res.status(409).json({ error: "Vật phẩm đã có người khác đặt mua hoặc không còn sẵn sàng" });
        }
        lockedItem = true;

        // 3. Call on-chain createEscrowOrder()
        let chainResult;
        try {
            chainResult = await marketplaceContract.createEscrowOrder(
                ethers.getAddress(buyer.wallet),
                ethers.getAddress(seller.wallet),
                itemId,
                item.price_token
            );
            if (!chainResult || !chainResult.onchainOrderId) {
                throw new Error("Không trích xuất được onchain_order_id từ giao dịch Escrow");
            }
        } catch (chainErr) {
            await db.runAsync(
                `UPDATE marketplace_items SET status = 'AVAILABLE', updated_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND status = 'PENDING_LOCK'`,
                [itemId]
            );
            lockedItem = false;
            const isTimeout = /timeout|ETIMEDOUT|ECONNABORTED/i.test(chainErr.message || "");
            return res.status(isTimeout ? 504 : 502).json({
                error: "Khóa token ký quỹ trên Blockchain thất bại, đã khôi phục trạng thái vật phẩm",
                details: chainErr.message
            });
        }

        // 4. Persist IN_ESCROW + escrow_orders with delivery QR (only seller can view QR payload)
        const nonce = generateNonce(16);
        const nowSec = Math.floor(Date.now() / 1000);
        const expSec = nowSec + 14 * 24 * 60 * 60; // 14 days for physical handover
        const deliveryQrObj = signQrPayload(
            {
                type: QR_TYPES.ESCROW_DELIVERY,
                refId: String(chainResult.onchainOrderId),
                nonce,
                exp: expSec
            },
            getQrHmacSecret()
        );
        const deliveryQrStr = JSON.stringify(deliveryQrObj);
        const deliveryQrHash = hashQrToken(deliveryQrObj);

        await db.runAsync(
            `UPDATE marketplace_items SET status = 'IN_ESCROW', updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [itemId]
        );

        const ins = await db.runAsync(
            `INSERT INTO escrow_orders
                (onchain_order_id, item_id, buyer_student_id, seller_student_id, amount,
                 delivery_qr_hash, delivery_qr_payload, status, lock_tx_hash)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'LOCKED', ?)`,
            [
                chainResult.onchainOrderId,
                itemId,
                buyer.studentId,
                seller.studentId,
                item.price_token,
                deliveryQrHash,
                deliveryQrStr,
                chainResult.hash || null
            ]
        );

        const order = await db.getAsync(`SELECT * FROM escrow_orders WHERE id = ?`, [ins.lastID]);
        // Never leak delivery_qr_payload to buyer
        const safeOrder = { ...order };
        delete safeOrder.delivery_qr_payload;

        return res.status(201).json({
            success: true,
            order: safeOrder
        });
    } catch (err) {
        if (lockedItem) {
            await db
                .runAsync(
                    `UPDATE marketplace_items SET status = 'AVAILABLE', updated_at = CURRENT_TIMESTAMP
                     WHERE id = ? AND status = 'PENDING_LOCK'`,
                    [itemId]
                )
                .catch(() => {});
        }
        return res.status(500).json({ error: err.message });
    }
});

module.exports = router;
