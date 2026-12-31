const express = require("express");
const router = express.Router();
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const { ethers } = require("ethers");

const db = require("../database/database");
const { getJwtSecret, verifyToken, isAdmin, VALID_ROLES } = require("../middleware/auth");

function isDemoAuthAllowed() {
    return process.env.ALLOW_DEMO_AUTH === "true" && process.env.NODE_ENV !== "production";
}

function isBcryptHash(hash) {
    return typeof hash === "string" && /^\$2[aby]\$/.test(hash);
}

// ========================
// Login (bcrypt only, no plaintext or default-password bypass)
// ========================
router.post("/login", (req, res) => {
    const { username, password } = req.body || {};

    if (!username || !password) {
        return res.status(400).json({
            error: "Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu"
        });
    }

    const cleanUsername = String(username).trim();

    db.get(
        `SELECT * FROM users WHERE LOWER(username) = LOWER(?) OR (studentId IS NOT NULL AND LOWER(studentId) = LOWER(?))`,
        [cleanUsername, cleanUsername],
        (err, user) => {
            if (err) {
                return res.status(500).json({ error: err.message });
            }

            if (!user || !isBcryptHash(user.password)) {
                return res.status(401).json({
                    error: "Tài khoản hoặc mật khẩu không chính xác"
                });
            }

            let passwordMatches = false;
            try {
                passwordMatches = bcrypt.compareSync(String(password), user.password);
            } catch (_) {
                passwordMatches = false;
            }

            if (!passwordMatches) {
                return res.status(401).json({
                    error: "Tài khoản hoặc mật khẩu không chính xác"
                });
            }

            const token = jwt.sign(
                {
                    id: user.id,
                    username: user.username,
                    role: user.role,
                    studentId: user.studentId,
                    name: user.name || user.username
                },
                getJwtSecret(),
                { expiresIn: "8h" }
            );

            if (user.role === "STUDENT" && user.studentId) {
                db.get(
                    `SELECT name, wallet, email FROM students WHERE LOWER(studentId) = LOWER(?)`,
                    [user.studentId],
                    (studentErr, student) => {
                        return res.json({
                            message: "Login success",
                            username: user.username,
                            role: user.role,
                            studentId: user.studentId,
                            studentName: student ? student.name : (user.name || user.username),
                            name: student ? student.name : (user.name || user.username),
                            wallet: student ? student.wallet : null,
                            token
                        });
                    }
                );
            } else {
                return res.json({
                    message: "Login success",
                    username: user.username,
                    role: user.role,
                    studentId: user.studentId,
                    name: user.name || user.username,
                    teacherName: user.name || user.username,
                    token
                });
            }
        }
    );
});

// ========================
// Google Sign-In / OAuth 2.0 Authentication
// ========================
router.post("/google", async (req, res) => {
    try {
        const { access_token, credential, email: directEmail, name: directName } = req.body || {};

        let email = "";
        let fullName = "";

        if (access_token) {
            try {
                const userinfoRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
                    headers: { Authorization: `Bearer ${access_token}` }
                });
                if (!userinfoRes.ok) {
                    return res.status(401).json({
                        error: "Mã xác thực Google Access Token không hợp lệ hoặc đã hết hạn."
                    });
                }
                const payload = await userinfoRes.json();
                email = payload.email ? String(payload.email).trim().toLowerCase() : "";
                fullName = payload.name || payload.given_name || (email ? email.split("@")[0] : "");
            } catch (aErr) {
                return res.status(500).json({
                    error: "Không thể kết nối đến máy chủ Google để xác thực Access Token: " + aErr.message
                });
            }
        } else if (credential) {
            try {
                const googleRes = await fetch(
                    `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
                );
                if (!googleRes.ok) {
                    return res.status(401).json({
                        error: "Mã xác thực Google ID Token không hợp lệ hoặc đã hết hạn."
                    });
                }
                const payload = await googleRes.json();
                if (
                    process.env.GOOGLE_CLIENT_ID &&
                    payload.aud &&
                    payload.aud !== process.env.GOOGLE_CLIENT_ID
                ) {
                    return res.status(401).json({
                        error: "Google ID Token không khớp với ứng dụng ICTU Marketplace."
                    });
                }
                email = payload.email ? String(payload.email).trim().toLowerCase() : "";
                fullName = payload.name || payload.given_name || (email ? email.split("@")[0] : "");
            } catch (gErr) {
                return res.status(500).json({
                    error: "Không thể kết nối đến máy chủ Google để xác thực ID Token: " + gErr.message
                });
            }
        } else if (directEmail) {
            if (!isDemoAuthAllowed()) {
                return res.status(403).json({
                    error: "Chế độ đăng nhập demo (directEmail) đã bị tắt. Vui lòng xác thực bằng Google OAuth."
                });
            }
            email = String(directEmail).trim().toLowerCase();
            fullName = directName || email.split("@")[0];
        } else {
            return res.status(400).json({
                error: "Thiếu mã xác thực Google (access_token hoặc credential)"
            });
        }

        if (!email) {
            return res.status(400).json({
                error: "Không nhận được địa chỉ email từ tài khoản Google"
            });
        }

        const existingUser = await db.getAsync(
            `SELECT * FROM users WHERE LOWER(username) = LOWER(?)`,
            [email]
        );

        const staffRoles = ["ADMIN", "TEACHER", "MERCHANT", "ORGANIZER"];
        if (existingUser && staffRoles.includes(existingUser.role)) {
            const token = jwt.sign(
                {
                    id: existingUser.id,
                    username: existingUser.username,
                    role: existingUser.role,
                    studentId: null,
                    name: existingUser.name || fullName
                },
                getJwtSecret(),
                { expiresIn: "8h" }
            );
            return res.json({
                success: true,
                message: "Google login success",
                role: existingUser.role,
                username: existingUser.username,
                name: existingUser.name || fullName,
                teacherName: existingUser.name || fullName,
                token
            });
        }

        const whitelisted = await db.getAsync(
            `SELECT * FROM teacher_whitelist WHERE LOWER(email) = LOWER(?)`,
            [email]
        );

        if (whitelisted) {
            const role = VALID_ROLES.includes(whitelisted.role) ? whitelisted.role : "TEACHER";
            const displayName = whitelisted.name || fullName;
            // Store an unusable bcrypt random hash for SSO-provisioned accounts
            const unusableHash = bcrypt.hashSync(ethers.hexlify(ethers.randomBytes(24)), 10);

            await db.runAsync(
                `INSERT OR IGNORE INTO users (username, password, role, name) VALUES (?, ?, ?, ?)`,
                [email, unusableHash, role, displayName]
            );
            const uRow = await db.getAsync(`SELECT id FROM users WHERE LOWER(username) = LOWER(?)`, [email]);
            const token = jwt.sign(
                { id: uRow ? uRow.id : 0, username: email, role, studentId: null, name: displayName },
                getJwtSecret(),
                { expiresIn: "8h" }
            );
            return res.json({
                success: true,
                message: "Google login success",
                role,
                username: email,
                name: displayName,
                teacherName: displayName,
                token
            });
        }

        const isIctuDomain = email.endsWith("@ictu.edu.vn") || email.endsWith("@ms.ictu.edu.vn");
        if (!isIctuDomain) {
            return res.status(403).json({
                error: "Vui lòng chọn tài khoản Email do trường ICTU cấp (@ictu.edu.vn) để đăng nhập!"
            });
        }

        let extractedId = email.split("@")[0].toUpperCase();
        if (extractedId.includes(".")) {
            extractedId = extractedId.split(".")[0].toUpperCase();
        }

        let student = await db.getAsync(
            `SELECT * FROM students WHERE LOWER(studentId) = LOWER(?) OR (email IS NOT NULL AND LOWER(email) = LOWER(?))`,
            [extractedId, email]
        );

        if (!student) {
            const hash = ethers.keccak256(ethers.toUtf8Bytes(email));
            const newWallet = ethers.getAddress("0x" + hash.slice(-40));
            const sName = fullName || `Sinh viên ${extractedId}`;
            await db.runAsync(
                `INSERT OR IGNORE INTO students (studentId, name, wallet, email) VALUES (?, ?, ?, ?)`,
                [extractedId, sName, newWallet, email]
            );
            student = { studentId: extractedId, name: sName, wallet: newWallet, email };
        }

        const unusableHash = bcrypt.hashSync(ethers.hexlify(ethers.randomBytes(24)), 10);
        await db.runAsync(
            `INSERT OR IGNORE INTO users (username, password, role, studentId, name) VALUES (?, ?, 'STUDENT', ?, ?)`,
            [email, unusableHash, student.studentId, student.name || fullName]
        );
        const uRow = await db.getAsync(`SELECT id FROM users WHERE LOWER(username) = LOWER(?)`, [email]);

        const token = jwt.sign(
            {
                id: uRow ? uRow.id : 0,
                username: email,
                role: "STUDENT",
                studentId: student.studentId,
                name: student.name || fullName
            },
            getJwtSecret(),
            { expiresIn: "8h" }
        );

        return res.json({
            success: true,
            message: "Google student login success",
            role: "STUDENT",
            username: email,
            studentId: student.studentId,
            studentName: student.name || fullName,
            name: student.name || fullName,
            wallet: student.wallet,
            token
        });
    } catch (err) {
        console.error("Auth google route error:", err);
        return res.status(500).json({ error: "Lỗi xử lý xác thực Google: " + err.message });
    }
});

// ========================
// Change Password (bcrypt only)
// ========================
router.post("/change-password", verifyToken, (req, res) => {
    const { oldPassword, newPassword } = req.body || {};

    if (!oldPassword || !newPassword) {
        return res.status(400).json({
            error: "Vui lòng nhập mật khẩu hiện tại và mật khẩu mới"
        });
    }

    if (String(newPassword).length < 6) {
        return res.status(400).json({
            error: "Mật khẩu mới phải có ít nhất 6 ký tự"
        });
    }

    db.get(`SELECT * FROM users WHERE id = ?`, [req.user.id], (err, user) => {
        if (err) return res.status(500).json({ error: err.message });
        if (!user) return res.status(404).json({ error: "Không tìm thấy thông tin tài khoản" });

        if (!isBcryptHash(user.password) || !bcrypt.compareSync(String(oldPassword), user.password)) {
            return res.status(400).json({ error: "Mật khẩu hiện tại không đúng" });
        }

        const hashedPassword = bcrypt.hashSync(String(newPassword), 10);
        db.run(`UPDATE users SET password = ? WHERE id = ?`, [hashedPassword, user.id], function (updateErr) {
            if (updateErr) return res.status(500).json({ error: updateErr.message });
            return res.json({
                success: true,
                message: "Đổi mật khẩu thành công! Vui lòng ghi nhớ mật khẩu mới."
            });
        });
    });
});

// ========================
// Current User Profile
// ========================
router.get("/me", verifyToken, (req, res) => {
    db.get(
        `SELECT id, username, role, studentId, name, createdAt FROM users WHERE id = ?`,
        [req.user.id],
        (err, user) => {
            if (err) return res.status(500).json({ error: err.message });
            if (!user) return res.status(404).json({ error: "User not found" });

            if (user.role === "STUDENT" && user.studentId) {
                db.get(
                    `SELECT name, wallet, email FROM students WHERE LOWER(studentId) = LOWER(?)`,
                    [user.studentId],
                    (sErr, student) => {
                        return res.json({ ...user, studentDetails: student || null });
                    }
                );
            } else {
                return res.json(user);
            }
        }
    );
});

// ========================
// Legacy SSO Demo Endpoint (disabled unless ALLOW_DEMO_AUTH=true && non-prod)
// ========================
router.post("/sso-login", async (req, res) => {
    if (!isDemoAuthAllowed()) {
        return res.status(403).json({
            error: "Chế độ SSO demo không mật khẩu đã bị tắt. Vui lòng dùng Google OAuth hoặc đăng nhập mật khẩu."
        });
    }

    const { email, name, provider } = req.body || {};
    if (!email) {
        return res.status(400).json({ error: "Vui lòng cung cấp địa chỉ email trường" });
    }
    const cleanEmail = String(email).trim().toLowerCase();
    if (!cleanEmail.endsWith("@ictu.edu.vn")) {
        return res.status(400).json({ error: "Hệ thống chỉ chấp nhận email '@ictu.edu.vn'" });
    }

    try {
        const whitelisted = await db.getAsync(
            `SELECT * FROM teacher_whitelist WHERE LOWER(email) = LOWER(?)`,
            [cleanEmail]
        );
        if (!whitelisted) {
            return res.status(403).json({ error: `Email '${cleanEmail}' chưa nằm trong Whitelist.` });
        }

        const role = VALID_ROLES.includes(whitelisted.role) ? whitelisted.role : "TEACHER";
        const displayName = whitelisted.name || name || cleanEmail.split("@")[0];
        const unusableHash = bcrypt.hashSync(ethers.hexlify(ethers.randomBytes(24)), 10);

        await db.runAsync(
            `INSERT OR IGNORE INTO users (username, password, role, name) VALUES (?, ?, ?, ?)`,
            [cleanEmail, unusableHash, role, displayName]
        );
        const uRow = await db.getAsync(`SELECT * FROM users WHERE LOWER(username) = LOWER(?)`, [cleanEmail]);

        const token = jwt.sign(
            {
                id: uRow.id,
                username: uRow.username,
                role: uRow.role || role,
                name: uRow.name || displayName,
                email: cleanEmail,
                authMethod: "SSO_ICTU"
            },
            getJwtSecret(),
            { expiresIn: "8h" }
        );

        return res.json({
            success: true,
            message: `Đăng nhập SSO thành công (${provider || "ICTU SSO"})`,
            username: uRow.username,
            name: uRow.name || displayName,
            role: uRow.role || role,
            email: cleanEmail,
            department: whitelisted.department,
            token
        });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

// ========================
// Whitelist Management Endpoints
// ========================
router.get("/whitelist", verifyToken, isAdmin, (req, res) => {
    db.all(
        `SELECT id, email, name, department, role, createdAt FROM teacher_whitelist ORDER BY id ASC`,
        [],
        (err, rows) => {
            if (err) return res.status(500).json({ error: err.message });
            res.json(rows || []);
        }
    );
});

router.post("/whitelist", verifyToken, isAdmin, (req, res) => {
    const { email, name, department, role } = req.body || {};

    if (!email || !name) {
        return res.status(400).json({ error: "Email và Tên cán bộ là bắt buộc" });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    if (!cleanEmail.endsWith("@ictu.edu.vn")) {
        return res.status(400).json({ error: "Email phải có đuôi trường '@ictu.edu.vn'" });
    }

    const assignedRole = role ? String(role).toUpperCase() : "TEACHER";
    if (!VALID_ROLES.includes(assignedRole)) {
        return res.status(400).json({ error: `Vai trò không hợp lệ. Chấp nhận: ${VALID_ROLES.join(", ")}` });
    }

    db.run(
        `INSERT INTO teacher_whitelist (email, name, department, role) VALUES (?, ?, ?, ?)`,
        [cleanEmail, String(name).trim(), department ? String(department).trim() : "Khoa Công nghệ Thông tin", assignedRole],
        function (err) {
            if (err) {
                if (err.message.includes("UNIQUE")) {
                    return res.status(409).json({ error: `Email '${cleanEmail}' đã có trong danh sách Whitelist` });
                }
                return res.status(500).json({ error: err.message });
            }

            res.status(201).json({
                success: true,
                message: `Đã cấp quyền Whitelist cho ${name} (${cleanEmail})`,
                id: this.lastID
            });
        }
    );
});

router.delete("/whitelist/:id", verifyToken, isAdmin, (req, res) => {
    db.run(`DELETE FROM teacher_whitelist WHERE id = ?`, [req.params.id], function (err) {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ success: true, message: "Đã thu hồi quyền Whitelist" });
    });
});

module.exports = router;
