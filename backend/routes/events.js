const express = require("express");
const router = express.Router();
const { ethers } = require("ethers");

const db = require("../database/database");
const { managerContract } = require("../services/blockchain");
const { verifyToken, isOrganizerOrAdmin, requireRoles } = require("../middleware/auth");
const { generateEventSecret } = require("../utils/qrSecurity");

// GET /api/events - List events (NEVER exposes qr_secret)
router.get("/", verifyToken, async (req, res) => {
    try {
        const { status } = req.query;
        const conditions = [];
        const params = [];

        if (status && ["ACTIVE", "CLOSED"].includes(String(status).toUpperCase())) {
            conditions.push(`status = ?`);
            params.push(String(status).toUpperCase());
        } else if (req.user.role === "STUDENT") {
            conditions.push(`status = 'ACTIVE'`);
        }

        const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
        const events = await db.allAsync(
            `SELECT id, title, organizer, reward_amount, start_time, end_time, status, created_at
             FROM events
             ${where}
             ORDER BY id DESC`,
            params
        );

        res.json({ events });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/events - Create event with dedicated qr_secret (ORGANIZER / ADMIN)
router.post("/", verifyToken, isOrganizerOrAdmin, async (req, res) => {
    try {
        const { title, organizer, reward_amount, start_time, end_time } = req.body || {};

        if (!title || reward_amount === undefined || !start_time || !end_time) {
            return res.status(400).json({
                error: "Thiếu thông tin bắt buộc: title, reward_amount, start_time, end_time"
            });
        }

        const reward = Number(reward_amount);
        if (!Number.isInteger(reward) || reward <= 0) {
            return res.status(400).json({ error: "reward_amount phải là số nguyên dương" });
        }

        const startDate = new Date(start_time);
        const endDate = new Date(end_time);
        if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
            return res.status(400).json({ error: "start_time / end_time không hợp lệ" });
        }

        const qrSecret = generateEventSecret();
        const orgName = organizer ? String(organizer).trim() : (req.user.name || req.user.username);

        const ins = await db.runAsync(
            `INSERT INTO events (title, organizer, reward_amount, start_time, end_time, qr_secret, status)
             VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE')`,
            [
                String(title).trim(),
                orgName,
                reward,
                startDate.toISOString(),
                endDate.toISOString(),
                qrSecret
            ]
        );

        const created = await db.getAsync(
            `SELECT id, title, organizer, reward_amount, start_time, end_time, status, created_at
             FROM events WHERE id = ?`,
            [ins.lastID]
        );

        res.status(201).json(created);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/events/:id - Update event (ORGANIZER / ADMIN)
router.put("/:id", verifyToken, isOrganizerOrAdmin, async (req, res) => {
    try {
        const existing = await db.getAsync(`SELECT * FROM events WHERE id = ?`, [req.params.id]);
        if (!existing) {
            return res.status(404).json({ error: "Không tìm thấy sự kiện" });
        }

        const { title, organizer, reward_amount, start_time, end_time, status } = req.body || {};
        const nextReward = reward_amount !== undefined ? Number(reward_amount) : existing.reward_amount;
        if (!Number.isInteger(nextReward) || nextReward <= 0) {
            return res.status(400).json({ error: "reward_amount phải là số nguyên dương" });
        }

        const nextStatus = status ? String(status).toUpperCase() : existing.status;
        if (!["ACTIVE", "CLOSED"].includes(nextStatus)) {
            return res.status(400).json({ error: "status phải là ACTIVE hoặc CLOSED" });
        }

        await db.runAsync(
            `UPDATE events
             SET title = ?, organizer = ?, reward_amount = ?, start_time = ?, end_time = ?, status = ?
             WHERE id = ?`,
            [
                title !== undefined ? String(title).trim() : existing.title,
                organizer !== undefined ? String(organizer).trim() : existing.organizer,
                nextReward,
                start_time !== undefined ? new Date(start_time).toISOString() : existing.start_time,
                end_time !== undefined ? new Date(end_time).toISOString() : existing.end_time,
                nextStatus,
                existing.id
            ]
        );

        const updated = await db.getAsync(
            `SELECT id, title, organizer, reward_amount, start_time, end_time, status, created_at
             FROM events WHERE id = ?`,
            [existing.id]
        );

        res.json(updated);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/events/:id/checkins - Check-in list (ORGANIZER / ADMIN)
router.get("/:id/checkins", verifyToken, isOrganizerOrAdmin, async (req, res) => {
    try {
        const event = await db.getAsync(`SELECT id FROM events WHERE id = ?`, [req.params.id]);
        if (!event) {
            return res.status(404).json({ error: "Không tìm thấy sự kiện" });
        }

        const checkins = await db.allAsync(
            `SELECT ec.*, s.name AS student_name, s.wallet AS student_wallet
             FROM event_checkins ec
             LEFT JOIN students s ON LOWER(s.studentId) = LOWER(ec.student_id)
             WHERE ec.event_id = ?
             ORDER BY ec.id DESC`,
            [event.id]
        );

        res.json({ checkins });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/events/:id/retry-checkin - Atomic retry for FAILED check-in (STUDENT or ADMIN)
router.post("/:id/retry-checkin", verifyToken, requireRoles("STUDENT", "ADMIN"), async (req, res) => {
    const eventId = parseInt(req.params.id, 10);
    if (!Number.isInteger(eventId) || eventId <= 0) {
        return res.status(400).json({ error: "ID sự kiện không hợp lệ" });
    }

    const targetStudentId =
        req.user.role === "ADMIN" ? String((req.body && req.body.studentId) || "").trim() : req.user.studentId;
    if (!targetStudentId) {
        return res.status(400).json({ error: "Thiếu mã sinh viên cần thử lại điểm danh" });
    }

    let locked = false;

    try {
        const event = await db.getAsync(`SELECT * FROM events WHERE id = ?`, [eventId]);
        if (!event) {
            return res.status(404).json({ error: "Không tìm thấy sự kiện" });
        }

        const student = await db.getAsync(
            `SELECT * FROM students WHERE LOWER(studentId) = LOWER(?)`,
            [targetStudentId]
        );
        if (!student || !ethers.isAddress(student.wallet)) {
            return res.status(404).json({ error: "Không tìm thấy ví sinh viên hợp lệ" });
        }

        // Atomic transition FAILED -> PENDING to prevent concurrent double-mint
        const lockRes = await db.runAsync(
            `UPDATE event_checkins
             SET tx_status = 'PENDING'
             WHERE event_id = ? AND student_id = ? AND tx_status = 'FAILED'`,
            [eventId, student.studentId]
        );
        if (lockRes.changes === 0) {
            return res.status(409).json({
                error: "Không có lượt điểm danh FAILED nào để thử lại (hoặc đang được xử lý)"
            });
        }
        locked = true;

        const checkin = await db.getAsync(
            `SELECT * FROM event_checkins WHERE event_id = ? AND student_id = ?`,
            [eventId, student.studentId]
        );

        const reasonHash = ethers.keccak256(
            ethers.toUtf8Bytes(`EVENT_CHECKIN|${eventId}|${student.studentId}|${checkin.nonce_used}`)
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
                [eventId, student.studentId]
            );
            locked = false;
            const isTimeout = /timeout|ETIMEDOUT|ECONNABORTED/i.test(chainErr.message || "");
            return res.status(isTimeout ? 504 : 502).json({
                error: "Gửi giao dịch thưởng điểm danh thất bại, vui lòng thử lại",
                details: chainErr.message
            });
        }

        await db.runAsync(
            `UPDATE event_checkins SET tx_status = 'CONFIRMED', tx_hash = ? WHERE event_id = ? AND student_id = ?`,
            [tx ? tx.hash : null, eventId, student.studentId]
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

        const updated = await db.getAsync(
            `SELECT * FROM event_checkins WHERE event_id = ? AND student_id = ?`,
            [eventId, student.studentId]
        );

        res.json({ success: true, checkin: updated });
    } catch (err) {
        if (locked) {
            await db
                .runAsync(
                    `UPDATE event_checkins SET tx_status = 'FAILED' WHERE event_id = ? AND student_id = ? AND tx_status = 'PENDING'`,
                    [eventId, targetStudentId]
                )
                .catch(() => {});
        }
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
