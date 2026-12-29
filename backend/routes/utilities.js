const express = require("express");
const router = express.Router();
const { ethers } = require("ethers");

const db = require("../database/database");
const { tokenContract, marketplaceContract } = require("../services/blockchain");
const { verifyToken, isStudent, isMerchantOrAdmin } = require("../middleware/auth");
const {
    QR_TYPES,
    getQrHmacSecret,
    generateNonce,
    signQrPayload,
    hashQrToken
} = require("../utils/qrSecurity");

// GET /api/utilities - List utilities (STUDENT sees ACTIVE only; MERCHANT/ADMIN sees all)
router.get("/", verifyToken, async (req, res) => {
    try {
        const { q, category, status } = req.query;
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
        const offset = (page - 1) * limit;

        const isStaff = req.user.role === "MERCHANT" || req.user.role === "ADMIN";
        const conditions = [];
        const params = [];

        if (!isStaff) {
            conditions.push(`status = 'ACTIVE'`);
        } else if (status && ["ACTIVE", "INACTIVE"].includes(String(status).toUpperCase())) {
            conditions.push(`status = ?`);
            params.push(String(status).toUpperCase());
        }

        if (category) {
            conditions.push(`LOWER(category) = LOWER(?)`);
            params.push(String(category).trim());
        }

        if (q) {
            conditions.push(`(LOWER(title) LIKE LOWER(?) OR LOWER(COALESCE(description, '')) LIKE LOWER(?))`);
            const like = `%${String(q).trim()}%`;
            params.push(like, like);
        }

        const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
        const countRow = await db.getAsync(`SELECT COUNT(*) AS total FROM utilities ${where}`, params);
        const items = await db.allAsync(
            `SELECT * FROM utilities ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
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

// GET /api/utilities/my-vouchers - Logged-in student's vouchers (includes qr_payload & tx_hash)
router.get("/my-vouchers", verifyToken, isStudent, async (req, res) => {
    try {
        const studentId = req.user.studentId;
        if (!studentId) {
            return res.status(400).json({ error: "Tài khoản chưa liên kết mã sinh viên" });
        }

        const { status } = req.query;
        const params = [studentId];
        let statusClause = "";
        if (status && ["ISSUED", "USED", "EXPIRED"].includes(String(status).toUpperCase())) {
            statusClause = ` AND vr.status = ?`;
            params.push(String(status).toUpperCase());
        }

        const vouchers = await db.allAsync(
            `SELECT vr.*, u.title AS utility_title, u.category AS utility_category, u.image_url AS utility_image_url
             FROM voucher_redemptions vr
             JOIN utilities u ON u.id = vr.utility_id
             WHERE vr.student_id = ?${statusClause}
             ORDER BY vr.id DESC`,
            params
        );

        res.json({ vouchers });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/utilities/redemptions/history - Merchant/Admin verification history
router.get("/redemptions/history", verifyToken, isMerchantOrAdmin, async (req, res) => {
    try {
        const { date, status } = req.query;
        const conditions = [];
        const params = [];

        if (date) {
            conditions.push(`DATE(COALESCE(vr.used_at, vr.redeemed_at)) = DATE(?)`);
            params.push(String(date).trim());
        } else {
            conditions.push(`DATE(COALESCE(vr.used_at, vr.redeemed_at)) = DATE('now')`);
        }

        if (status && ["ISSUED", "USED", "EXPIRED"].includes(String(status).toUpperCase())) {
            conditions.push(`vr.status = ?`);
            params.push(String(status).toUpperCase());
        }

        const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
        const history = await db.allAsync(
            `SELECT vr.id, vr.utility_id, u.title AS utility_title, vr.student_id, vr.token_spent,
                    vr.status, vr.tx_hash, vr.redeemed_at, vr.used_at
             FROM voucher_redemptions vr
             JOIN utilities u ON u.id = vr.utility_id
             ${where}
             ORDER BY vr.id DESC`,
            params
        );

        res.json({ history });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/utilities/:id - Utility detail
router.get("/:id", verifyToken, async (req, res) => {
    try {
        const utility = await db.getAsync(`SELECT * FROM utilities WHERE id = ?`, [req.params.id]);
        if (!utility) {
            return res.status(404).json({ error: "Không tìm thấy tiện ích" });
        }
        const isStaff = req.user.role === "MERCHANT" || req.user.role === "ADMIN";
        if (!isStaff && utility.status !== "ACTIVE") {
            return res.status(404).json({ error: "Tiện ích không còn hoạt động" });
        }
        res.json(utility);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/utilities - Create utility (MERCHANT / ADMIN)
router.post("/", verifyToken, isMerchantOrAdmin, async (req, res) => {
    try {
        const { title, category, description, token_price, stock, image_url } = req.body || {};

        if (!title || !category || token_price === undefined) {
            return res.status(400).json({ error: "Thiếu thông tin bắt buộc: title, category, token_price" });
        }

        const price = Number(token_price);
        const qty = stock === undefined ? 0 : Number(stock);
        if (!Number.isInteger(price) || price <= 0) {
            return res.status(400).json({ error: "token_price phải là số nguyên dương" });
        }
        if (!Number.isInteger(qty) || qty < 0) {
            return res.status(400).json({ error: "stock phải là số nguyên >= 0" });
        }

        const result = await db.runAsync(
            `INSERT INTO utilities (title, category, description, token_price, stock, image_url, status, created_by)
             VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
            [
                String(title).trim(),
                String(category).trim(),
                description ? String(description).trim() : null,
                price,
                qty,
                image_url ? String(image_url).trim() : null,
                req.user.username
            ]
        );

        const created = await db.getAsync(`SELECT * FROM utilities WHERE id = ?`, [result.lastID]);
        res.status(201).json(created);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/utilities/:id - Update utility (MERCHANT / ADMIN)
router.put("/:id", verifyToken, isMerchantOrAdmin, async (req, res) => {
    try {
        const existing = await db.getAsync(`SELECT * FROM utilities WHERE id = ?`, [req.params.id]);
        if (!existing) {
            return res.status(404).json({ error: "Không tìm thấy tiện ích" });
        }

        const { title, category, description, token_price, stock, image_url } = req.body || {};
        const nextPrice = token_price !== undefined ? Number(token_price) : existing.token_price;
        const nextStock = stock !== undefined ? Number(stock) : existing.stock;

        if (!Number.isInteger(nextPrice) || nextPrice <= 0) {
            return res.status(400).json({ error: "token_price phải là số nguyên dương" });
        }
        if (!Number.isInteger(nextStock) || nextStock < 0) {
            return res.status(400).json({ error: "stock phải là số nguyên >= 0" });
        }

        await db.runAsync(
            `UPDATE utilities
             SET title = ?, category = ?, description = ?, token_price = ?, stock = ?, image_url = ?
             WHERE id = ?`,
            [
                title !== undefined ? String(title).trim() : existing.title,
                category !== undefined ? String(category).trim() : existing.category,
                description !== undefined ? String(description).trim() : existing.description,
                nextPrice,
                nextStock,
                image_url !== undefined ? String(image_url).trim() : existing.image_url,
                existing.id
            ]
        );

        const updated = await db.getAsync(`SELECT * FROM utilities WHERE id = ?`, [existing.id]);
        res.json(updated);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PATCH /api/utilities/:id/status - Toggle ACTIVE/INACTIVE (MERCHANT / ADMIN)
router.patch("/:id/status", verifyToken, isMerchantOrAdmin, async (req, res) => {
    try {
        const { status } = req.body || {};
        const nextStatus = String(status || "").toUpperCase();
        if (!["ACTIVE", "INACTIVE"].includes(nextStatus)) {
            return res.status(400).json({ error: "status phải là ACTIVE hoặc INACTIVE" });
        }

        const result = await db.runAsync(`UPDATE utilities SET status = ? WHERE id = ?`, [
            nextStatus,
            req.params.id
        ]);
        if (result.changes === 0) {
            return res.status(404).json({ error: "Không tìm thấy tiện ích" });
        }

        const updated = await db.getAsync(`SELECT * FROM utilities WHERE id = ?`, [req.params.id]);
        res.json(updated);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/utilities/:id/redeem - Redeem voucher with atomic stock reservation (STUDENT only)
router.post("/:id/redeem", verifyToken, isStudent, async (req, res) => {
    const utilityId = parseInt(req.params.id, 10);
    if (!Number.isInteger(utilityId) || utilityId <= 0) {
        return res.status(400).json({ error: "ID tiện ích không hợp lệ" });
    }

    const studentId = req.user.studentId;
    if (!studentId) {
        return res.status(400).json({ error: "Tài khoản sinh viên chưa có studentId" });
    }

    let stockReserved = false;

    try {
        const student = await db.getAsync(
            `SELECT * FROM students WHERE LOWER(studentId) = LOWER(?)`,
            [studentId]
        );
        if (!student || !ethers.isAddress(student.wallet)) {
            return res.status(404).json({ error: "Không tìm thấy ví sinh viên hợp lệ" });
        }

        const utility = await db.getAsync(`SELECT * FROM utilities WHERE id = ?`, [utilityId]);
        if (!utility) {
            return res.status(404).json({ error: "Không tìm thấy tiện ích" });
        }
        if (utility.status !== "ACTIVE") {
            return res.status(409).json({ error: "Tiện ích hiện đã tạm ngưng" });
        }

        // 1. Check on-chain token balance
        const balance = await tokenContract.balanceOf(student.wallet);
        if (BigInt(balance) < BigInt(utility.token_price)) {
            return res.status(400).json({
                error: "Số dư token không đủ để đổi tiện ích này",
                balance: balance.toString(),
                required: utility.token_price
            });
        }

        // 2. Atomic stock reservation BEFORE on-chain burn
        const reserve = await db.runAsync(
            `UPDATE utilities SET stock = stock - 1 WHERE id = ? AND stock > 0 AND status = 'ACTIVE'`,
            [utilityId]
        );
        if (reserve.changes === 0) {
            return res.status(409).json({ error: "Tiện ích đã hết suất đổi" });
        }
        stockReserved = true;

        // 3. On-chain redeemUtility()
        const nonce = generateNonce(16);
        const redemptionHash = ethers.keccak256(
            ethers.toUtf8Bytes(`VOUCHER|${utilityId}|${student.studentId}|${nonce}`)
        );

        let tx;
        try {
            tx = await marketplaceContract.redeemUtility(
                ethers.getAddress(student.wallet),
                utilityId,
                utility.token_price,
                redemptionHash
            );
            if (tx && typeof tx.wait === "function") {
                await tx.wait();
            }
        } catch (chainErr) {
            // Rollback stock reservation on chain failure
            await db.runAsync(`UPDATE utilities SET stock = stock + 1 WHERE id = ?`, [utilityId]);
            stockReserved = false;
            const isTimeout = /timeout|ETIMEDOUT|ECONNABORTED/i.test(chainErr.message || "");
            return res.status(isTimeout ? 504 : 502).json({
                error: "Giao dịch blockchain thất bại, đã hoàn lại tồn kho",
                details: chainErr.message
            });
        }

        // 4. Sign QR payload & persist redemption record
        const nowSec = Math.floor(Date.now() / 1000);
        const expSec = nowSec + 30 * 24 * 60 * 60; // 30 days validity for voucher
        const expiresAtIso = new Date(expSec * 1000).toISOString();

        const qrPayloadObj = signQrPayload(
            {
                type: QR_TYPES.VOUCHER_REDEEM,
                refId: String(utilityId),
                nonce,
                exp: expSec
            },
            getQrHmacSecret()
        );
        const qrPayloadStr = JSON.stringify(qrPayloadObj);
        const qrCodeHash = hashQrToken(qrPayloadObj);

        const ins = await db.runAsync(
            `INSERT INTO voucher_redemptions
                (utility_id, student_id, token_spent, qr_code_hash, qr_payload, expires_at, status, tx_hash)
             VALUES (?, ?, ?, ?, ?, ?, 'ISSUED', ?)`,
            [
                utilityId,
                student.studentId,
                utility.token_price,
                qrCodeHash,
                qrPayloadStr,
                expiresAtIso,
                tx ? tx.hash : null
            ]
        );

        const created = await db.getAsync(`SELECT * FROM voucher_redemptions WHERE id = ?`, [ins.lastID]);
        return res.status(201).json({
            success: true,
            redemption: created,
            qrPayload: qrPayloadObj
        });
    } catch (err) {
        if (stockReserved) {
            await db.runAsync(`UPDATE utilities SET stock = stock + 1 WHERE id = ?`, [utilityId]).catch(() => {});
        }
        return res.status(500).json({ error: err.message });
    }
});

module.exports = router;
