const express = require("express");
const router = express.Router();
const { ethers } = require("ethers");

const db = require("../database/database");
const { managerContract, marketplaceContract } = require("../services/blockchain");
const { verifyToken, isOrganizerOrAdmin } = require("../middleware/auth");
const {
    QR_TYPES,
    getQrHmacSecret,
    generateNonce,
    signQrPayload,
    verifyQrSignature,
    hashQrToken,
    parseQrInput,
    isValidEventTtl
} = require("../utils/qrSecurity");

// GET /api/qr/event/:id/current - Generate rotating dynamic QR (ORGANIZER / ADMIN only)
router.get("/event/:id/current", verifyToken, isOrganizerOrAdmin, async (req, res) => {
    try {
        const event = await db.getAsync(`SELECT * FROM events WHERE id = ?`, [req.params.id]);
        if (!event) {
            return res.status(404).json({ error: "Không tìm thấy sự kiện" });
        }
        if (event.status !== "ACTIVE") {
            return res.status(409).json({ error: "Sự kiện đã đóng, không thể phát mã QR điểm danh" });
        }

        const nowSec = Math.floor(Date.now() / 1000);
        const ttlSec = 25; // <= 30s anti-screenshot TTL
        const qrPayload = signQrPayload(
            {
                type: QR_TYPES.EVENT_CHECKIN,
                refId: String(event.id),
                nonce: generateNonce(12),
                exp: nowSec + ttlSec
            },
            event.qr_secret
        );

        res.json({
            eventId: event.id,
            title: event.title,
            rewardAmount: event.reward_amount,
            qrPayload,
            expiresInSeconds: ttlSec,
            refreshIntervalSeconds: 18
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/qr/verify - Unified QR Verification Gateway (EVENT_CHECKIN | VOUCHER_REDEEM | ESCROW_DELIVERY)
router.post("/verify", verifyToken, async (req, res) => {
    try {
        const rawInput = req.body && req.body.qrPayload !== undefined ? req.body.qrPayload : req.body;
        const payload = parseQrInput(rawInput);

        if (!payload) {
            return res.status(400).json({ error: "Định dạng mã QR không hợp lệ" });
        }

        const nowSec = Math.floor(Date.now() / 1000);

        // =====================================================
        // 1. EVENT_CHECKIN (STUDENT only)
        // =====================================================
        if (payload.type === QR_TYPES.EVENT_CHECKIN) {
            if (req.user.role !== "STUDENT") {
                return res.status(403).json({ error: "Chỉ sinh viên mới được quét mã QR điểm danh sự kiện" });
            }

            const eventId = parseInt(payload.refId, 10);
            if (!Number.isInteger(eventId) || eventId <= 0) {
                return res.status(400).json({ error: "Mã sự kiện trong QR không hợp lệ" });
            }

            const event = await db.getAsync(`SELECT * FROM events WHERE id = ?`, [eventId]);
            if (!event) {
                return res.status(404).json({ error: "Không tìm thấy sự kiện" });
            }

            // Timing-safe HMAC verification using per-event secret
            if (!verifyQrSignature(payload, event.qr_secret)) {
                return res.status(400).json({ error: "Chữ ký mã QR sự kiện không hợp lệ" });
            }

            if (!isValidEventTtl(payload.exp, nowSec)) {
                return res.status(400).json({ error: "Mã QR điểm danh đã hết hạn hoặc TTL không hợp lệ" });
            }

            if (event.status !== "ACTIVE") {
                return res.status(409).json({ error: "Sự kiện đã đóng" });
            }

            const nowMs = Date.now();
            const startMs = new Date(event.start_time).getTime();
            const endMs = new Date(event.end_time).getTime();
            if (nowMs < startMs || nowMs > endMs) {
                return res.status(409).json({ error: "Ngoài khung thời gian điểm danh của sự kiện" });
            }

            const student = await db.getAsync(
                `SELECT * FROM students WHERE LOWER(studentId) = LOWER(?)`,
                [req.user.studentId]
            );
            if (!student || !ethers.isAddress(student.wallet)) {
                return res.status(404).json({ error: "Không tìm thấy ví sinh viên hợp lệ" });
            }

            // Insert PENDING first (UNIQUE(event_id, student_id) blocks race conditions)
            try {
                await db.runAsync(
                    `INSERT INTO event_checkins (event_id, student_id, nonce_used, tx_status)
                     VALUES (?, ?, ?, 'PENDING')`,
                    [event.id, student.studentId, payload.nonce]
                );
            } catch (insErr) {
                if (/UNIQUE|constraint/i.test(insErr.message || "")) {
                    return res.status(409).json({ error: "Bạn đã điểm danh sự kiện này trước đó" });
                }
                throw insErr;
            }

            const reasonHash = ethers.keccak256(
                ethers.toUtf8Bytes(`EVENT_CHECKIN|${event.id}|${student.studentId}|${payload.nonce}`)
            );

            let tx;
            try {
                tx = await managerContract.issueRewardWithHash(
                    ethers.getAddress(student.wallet),
                    event.reward_amount,
                    reasonHash
                );
                if (tx && typeof tx.wait === "function") await tx.wait();
            } catch (chainErr) {
                await db.runAsync(
                    `UPDATE event_checkins SET tx_status = 'FAILED' WHERE event_id = ? AND student_id = ?`,
                    [event.id, student.studentId]
                );
                const isTimeout = /timeout|ETIMEDOUT|ECONNABORTED/i.test(chainErr.message || "");
                return res.status(isTimeout ? 504 : 502).json({
                    error: "Điểm danh đã ghi nhận nhưng giao dịch thưởng on-chain gặp lỗi; có thể thử lại sau",
                    txStatus: "FAILED",
                    details: chainErr.message
                });
            }

            await db.runAsync(
                `UPDATE event_checkins SET tx_status = 'CONFIRMED', tx_hash = ? WHERE event_id = ? AND student_id = ?`,
                [tx ? tx.hash : null, event.id, student.studentId]
            );

            await db.runAsync(
                `INSERT INTO rewards (student, amount, reason, transactionHash, evidence_hash)
                 VALUES (?, ?, ?, ?, ?)`,
                [
                    student.wallet,
                    event.reward_amount,
                    `Điểm danh sự kiện: ${event.title}`,
                    tx ? tx.hash : null,
                    reasonHash
                ]
            );

            return res.json({
                success: true,
                type: QR_TYPES.EVENT_CHECKIN,
                eventId: event.id,
                eventTitle: event.title,
                rewardAmount: event.reward_amount,
                txHash: tx ? tx.hash : null,
                txStatus: "CONFIRMED"
            });
        }

        // =====================================================
        // 2. VOUCHER_REDEEM (MERCHANT / ADMIN only)
        // =====================================================
        if (payload.type === QR_TYPES.VOUCHER_REDEEM) {
            if (req.user.role !== "MERCHANT" && req.user.role !== "ADMIN") {
                return res.status(403).json({ error: "Chỉ Quầy dịch vụ (MERCHANT) hoặc Admin mới được đối soát voucher" });
            }

            if (!verifyQrSignature(payload, getQrHmacSecret())) {
                return res.status(400).json({ error: "Chữ ký mã QR voucher không hợp lệ" });
            }

            if (nowSec > payload.exp) {
                return res.status(400).json({ error: "Mã QR voucher đã hết hạn sử dụng" });
            }

            const qrHash = hashQrToken(payload);

            // Atomic update ISSUED -> USED
            const upd = await db.runAsync(
                `UPDATE voucher_redemptions
                 SET status = 'USED', used_at = CURRENT_TIMESTAMP
                 WHERE qr_code_hash = ? AND status = 'ISSUED'`,
                [qrHash]
            );

            if (upd.changes === 0) {
                const existing = await db.getAsync(
                    `SELECT id, status, used_at, student_id FROM voucher_redemptions WHERE qr_code_hash = ?`,
                    [qrHash]
                );
                if (!existing) {
                    return res.status(404).json({ error: "Không tìm thấy voucher tương ứng trong hệ thống" });
                }
                return res.status(409).json({
                    error: "Voucher đã được sử dụng hoặc hết hiệu lực",
                    status: existing.status,
                    used_at: existing.used_at
                });
            }

            const voucher = await db.getAsync(
                `SELECT vr.id, vr.utility_id, u.title AS utility_title, vr.student_id,
                        vr.token_spent, vr.status, vr.tx_hash, vr.redeemed_at, vr.used_at
                 FROM voucher_redemptions vr
                 JOIN utilities u ON u.id = vr.utility_id
                 WHERE vr.qr_code_hash = ?`,
                [qrHash]
            );

            return res.json({
                success: true,
                type: QR_TYPES.VOUCHER_REDEEM,
                voucher
            });
        }

        // =====================================================
        // 3. ESCROW_DELIVERY (Buyer STUDENT only)
        // =====================================================
        if (payload.type === QR_TYPES.ESCROW_DELIVERY) {
            if (req.user.role !== "STUDENT") {
                return res.status(403).json({ error: "Chỉ sinh viên người mua mới được quét mã xác nhận nhận hàng" });
            }

            if (!verifyQrSignature(payload, getQrHmacSecret())) {
                return res.status(400).json({ error: "Chữ ký mã QR bàn giao Escrow không hợp lệ" });
            }

            if (nowSec > payload.exp) {
                return res.status(400).json({ error: "Mã QR bàn giao Escrow đã hết hạn" });
            }

            const qrHash = hashQrToken(payload);
            const order = await db.getAsync(
                `SELECT * FROM escrow_orders WHERE delivery_qr_hash = ?`,
                [qrHash]
            );
            if (!order) {
                return res.status(404).json({ error: "Không tìm thấy đơn hàng Escrow tương ứng" });
            }

            if (order.buyer_student_id !== req.user.studentId) {
                return res.status(403).json({ error: "Bạn không phải người mua của đơn hàng Escrow này" });
            }

            // Atomic transition LOCKED -> SETTLE_PENDING
            const lockRes = await db.runAsync(
                `UPDATE escrow_orders
                 SET status = 'SETTLE_PENDING', updated_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND status = 'LOCKED'`,
                [order.id]
            );
            if (lockRes.changes === 0) {
                return res.status(409).json({
                    error: "Đơn hàng Escrow đã được xác nhận hoặc không ở trạng thái LOCKED",
                    status: order.status
                });
            }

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
                const isTimeout = /timeout|ETIMEDOUT|ECONNABORTED/i.test(chainErr.message || "");
                return res.status(isTimeout ? 504 : 502).json({
                    error: "Giải ngân Escrow trên Blockchain thất bại, đã khôi phục trạng thái LOCKED",
                    details: chainErr.message
                });
            }

            await db.runAsync(
                `UPDATE escrow_orders
                 SET status = 'COMPLETED', settle_tx_hash = ?, updated_at = CURRENT_TIMESTAMP
                 WHERE id = ?`,
                [tx ? tx.hash : null, order.id]
            );
            await db.runAsync(
                `UPDATE marketplace_items SET status = 'SOLD', updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
                [order.item_id]
            );

            return res.json({
                success: true,
                type: QR_TYPES.ESCROW_DELIVERY,
                orderId: order.id,
                onchainOrderId: order.onchain_order_id,
                amount: order.amount,
                settleTxHash: tx ? tx.hash : null,
                status: "COMPLETED"
            });
        }

        return res.status(400).json({ error: `Loại mã QR không được hỗ trợ: ${payload.type}` });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

module.exports = router;
