const express = require("express");
const router = express.Router();

const db = require("../database/database");
const { tokenContract } = require("../services/blockchain");
const { verifyToken, requireRoles } = require("../middleware/auth");

// GET /api/wallet/summary - Unified wallet balance & transaction history for Mobile Tab 1 & Web
router.get("/summary", verifyToken, requireRoles("STUDENT", "ADMIN"), async (req, res) => {
    try {
        const targetStudentId =
            req.user.role === "ADMIN" && req.query.studentId
                ? String(req.query.studentId).trim()
                : req.user.studentId;

        if (!targetStudentId) {
            return res.status(400).json({ error: "Thiếu studentId" });
        }

        const student = await db.getAsync(
            `SELECT * FROM students WHERE LOWER(studentId) = LOWER(?)`,
            [targetStudentId]
        );
        if (!student) {
            return res.status(404).json({ error: "Không tìm thấy hồ sơ sinh viên" });
        }

        const balanceBig = await tokenContract.balanceOf(student.wallet);

        const [rewards, vouchers, escrowOrders] = await Promise.all([
            db.allAsync(
                `SELECT id, amount, reason, transactionHash, createdAt
                 FROM rewards WHERE LOWER(student) = LOWER(?)
                 ORDER BY id DESC LIMIT 50`,
                [student.wallet]
            ),
            db.allAsync(
                `SELECT vr.id, vr.token_spent, vr.status, vr.tx_hash, vr.redeemed_at, u.title
                 FROM voucher_redemptions vr
                 JOIN utilities u ON u.id = vr.utility_id
                 WHERE vr.student_id = ?
                 ORDER BY vr.id DESC LIMIT 50`,
                [student.studentId]
            ),
            db.allAsync(
                `SELECT eo.id, eo.onchain_order_id, eo.buyer_student_id, eo.seller_student_id,
                        eo.amount, eo.status, eo.lock_tx_hash, eo.settle_tx_hash, eo.created_at, eo.updated_at,
                        mi.title AS item_title
                 FROM escrow_orders eo
                 JOIN marketplace_items mi ON mi.id = eo.item_id
                 WHERE eo.buyer_student_id = ? OR eo.seller_student_id = ?
                 ORDER BY eo.id DESC LIMIT 50`,
                [student.studentId, student.studentId]
            )
        ]);

        const transactions = [];

        for (const r of rewards) {
            transactions.push({
                type: "REWARD",
                direction: "IN",
                amount: Number(r.amount),
                description: r.reason || "Nhận thưởng ICTU Token",
                txHash: r.transactionHash || null,
                timestamp: r.createdAt
            });
        }

        for (const v of vouchers) {
            transactions.push({
                type: "VOUCHER_REDEEM",
                direction: "OUT",
                amount: Number(v.token_spent),
                description: `Đổi tiện ích: ${v.title}`,
                status: v.status,
                txHash: v.tx_hash || null,
                timestamp: v.redeemed_at
            });
        }

        for (const o of escrowOrders) {
            const isBuyer = o.buyer_student_id === student.studentId;
            if (isBuyer) {
                transactions.push({
                    type: "ESCROW_LOCK",
                    direction: "OUT",
                    amount: Number(o.amount),
                    description: `Đặt mua ký quỹ: ${o.item_title}`,
                    status: o.status,
                    txHash: o.lock_tx_hash || null,
                    timestamp: o.created_at
                });
                if (o.status === "REFUNDED") {
                    transactions.push({
                        type: "ESCROW_REFUND",
                        direction: "IN",
                        amount: Number(o.amount),
                        description: `Hoàn tiền ký quỹ: ${o.item_title}`,
                        status: o.status,
                        txHash: o.settle_tx_hash || null,
                        timestamp: o.updated_at || o.created_at
                    });
                }
            } else if (o.status === "COMPLETED") {
                transactions.push({
                    type: "ESCROW_SALE",
                    direction: "IN",
                    amount: Number(o.amount),
                    description: `Bán vật phẩm: ${o.item_title}`,
                    status: o.status,
                    txHash: o.settle_tx_hash || null,
                    timestamp: o.updated_at || o.created_at
                });
            }
        }

        transactions.sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());

        res.json({
            studentId: student.studentId,
            name: student.name,
            wallet: student.wallet,
            balance: Number(balanceBig),
            symbol: "ICTU",
            transactions
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
