const path = require("path");
const fs = require("fs");
const bcrypt = require("bcrypt");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
require("dotenv").config();

const dbMode = (process.env.DB_MODE || "").trim().toLowerCase();
const forceLocal = dbMode === "local";
const tursoUrl = forceLocal ? "" : process.env.TURSO_DATABASE_URL;
const tursoAuthToken = forceLocal ? "" : process.env.TURSO_AUTH_TOKEN;
const isTurso = Boolean(!forceLocal && tursoUrl && tursoAuthToken);

let db = null;

function normalizeArgs(params) {
    if (params === undefined || params === null) return [];
    if (Array.isArray(params)) return params.map((p) => (p === undefined ? null : p));
    return [params === undefined ? null : params];
}

if (isTurso) {
    console.log(`[Database] Connecting to Turso Cloud SQLite (${tursoUrl})...`);
    const { createClient } = require("@libsql/client");
    const client = createClient({
        url: tursoUrl,
        authToken: tursoAuthToken
    });

    class TursoSqliteAdapter {
        constructor(libsqlClient) {
            this.client = libsqlClient;
            this.isTurso = true;
        }

        serialize(fn) {
            if (typeof fn === "function") fn();
            return this;
        }

        parallelize(fn) {
            if (typeof fn === "function") fn();
            return this;
        }

        run(sql, params, cb) {
            if (typeof params === "function") {
                cb = params;
                params = [];
            }
            const args = normalizeArgs(params);
            this.client
                .execute({ sql, args })
                .then((res) => {
                    const ctx = {
                        lastID: res.lastInsertRowid !== undefined ? Number(res.lastInsertRowid) : 0,
                        changes: res.rowsAffected !== undefined ? Number(res.rowsAffected) : 0
                    };
                    if (typeof cb === "function") cb.call(ctx, null);
                })
                .catch((err) => {
                    if (typeof cb === "function") {
                        cb.call({ lastID: 0, changes: 0 }, err);
                    } else {
                        console.error("Turso run error:", err.message);
                    }
                });
            return this;
        }

        get(sql, params, cb) {
            if (typeof params === "function") {
                cb = params;
                params = [];
            }
            const args = normalizeArgs(params);
            this.client
                .execute({ sql, args })
                .then((res) => {
                    const row = res.rows && res.rows.length > 0 ? { ...res.rows[0] } : undefined;
                    if (typeof cb === "function") cb(null, row);
                })
                .catch((err) => {
                    if (typeof cb === "function") {
                        cb(err, null);
                    } else {
                        console.error("Turso get error:", err.message);
                    }
                });
            return this;
        }

        all(sql, params, cb) {
            if (typeof params === "function") {
                cb = params;
                params = [];
            }
            const args = normalizeArgs(params);
            this.client
                .execute({ sql, args })
                .then((res) => {
                    const rows = (res.rows || []).map((r) => ({ ...r }));
                    if (typeof cb === "function") cb(null, rows);
                })
                .catch((err) => {
                    if (typeof cb === "function") {
                        cb(err, []);
                    } else {
                        console.error("Turso all error:", err.message);
                    }
                });
            return this;
        }

        exec(sql, cb) {
            this.client
                .executeMultiple(sql)
                .then(() => {
                    if (typeof cb === "function") cb(null);
                })
                .catch((err) => {
                    if (typeof cb === "function") cb(err);
                });
            return this;
        }

        close(cb) {
            if (this.client && typeof this.client.close === "function") {
                this.client.close();
            }
            if (typeof cb === "function") cb(null);
        }
    }

    db = new TursoSqliteAdapter(client);
} else {
    const sqlite3 = require("sqlite3").verbose();
    const defaultLocalPath = process.env.VERCEL
        ? "/tmp/datn-local.db"
        : path.resolve(__dirname, "datn-local.db");
    const dbPath = process.env.LOCAL_DB_PATH
        ? path.resolve(process.cwd(), process.env.LOCAL_DB_PATH)
        : defaultLocalPath;

    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    console.log(`[Database] Using local SQLite3 (${dbPath})...`);
    db = new sqlite3.Database(dbPath);
    db.isTurso = false;
    db.dbPath = dbPath;
}

// ========================================================
// Promise Helpers (works identically on SQLite3 & Turso)
// ========================================================
db.runAsync = function runAsync(sql, params = []) {
    return new Promise((resolve, reject) => {
        this.run(sql, params, function (err) {
            if (err) return reject(err);
            resolve({
                lastID: this && this.lastID !== undefined ? this.lastID : 0,
                changes: this && this.changes !== undefined ? this.changes : 0
            });
        });
    });
};

db.getAsync = function getAsync(sql, params = []) {
    return new Promise((resolve, reject) => {
        this.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row);
        });
    });
};

db.allAsync = function allAsync(sql, params = []) {
    return new Promise((resolve, reject) => {
        this.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
};

// ========================================================
// Core 5 Tables (NCKH compatible) + 6 Marketplace Tables
// ========================================================
async function initTablesAndSeed(database) {
    const { migrateMarketplace } = require("./migrate-marketplace");
    if (!database.isTurso) {
        await database.runAsync("PRAGMA foreign_keys = ON").catch(() => {});
        await database.runAsync("PRAGMA busy_timeout = 5000").catch(() => {});
    }

    // 1. Rewards Table
    await database.runAsync(`
        CREATE TABLE IF NOT EXISTS rewards (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student TEXT NOT NULL,
            amount INTEGER NOT NULL,
            reason TEXT,
            transactionHash TEXT,
            evidence_name TEXT,
            evidence_hash TEXT,
            evidence_data TEXT,
            createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    // 2. Students Table
    await database.runAsync(`
        CREATE TABLE IF NOT EXISTS students (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            studentId TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            wallet TEXT UNIQUE NOT NULL,
            email TEXT
        )
    `);

    // 3. Users Table
    await database.runAsync(`
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password TEXT NOT NULL,
            role TEXT NOT NULL,
            studentId TEXT,
            name TEXT,
            createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    // 4. Proposals Table
    await database.runAsync(`
        CREATE TABLE IF NOT EXISTS proposals (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            teacherUsername TEXT NOT NULL,
            teacherName TEXT,
            studentId TEXT NOT NULL,
            studentName TEXT,
            studentWallet TEXT NOT NULL,
            amount INTEGER NOT NULL,
            reason TEXT NOT NULL,
            status TEXT DEFAULT 'PENDING',
            transactionHash TEXT,
            rejectReason TEXT,
            evidence_name TEXT,
            evidence_hash TEXT,
            evidence_data TEXT,
            createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
            updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    // 5. Teacher / Staff Whitelist Table
    await database.runAsync(`
        CREATE TABLE IF NOT EXISTS teacher_whitelist (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            department TEXT DEFAULT 'Khoa Công nghệ Thông tin',
            role TEXT DEFAULT 'TEACHER',
            createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    // Safe column migrations for legacy DBs
    const alterStatements = [
        `ALTER TABLE users ADD COLUMN name TEXT`,
        `ALTER TABLE proposals ADD COLUMN evidence_name TEXT`,
        `ALTER TABLE proposals ADD COLUMN evidence_hash TEXT`,
        `ALTER TABLE proposals ADD COLUMN evidence_data TEXT`,
        `ALTER TABLE rewards ADD COLUMN evidence_name TEXT`,
        `ALTER TABLE rewards ADD COLUMN evidence_hash TEXT`,
        `ALTER TABLE rewards ADD COLUMN evidence_data TEXT`
    ];
    for (const stmt of alterStatements) {
        await database.runAsync(stmt).catch(() => {});
    }

    // 6. Migrate 6 new DATN Marketplace tables (idempotent)
    await migrateMarketplace(database);

    // 7. Seed default dev accounts only when SKIP_DEFAULT_SEED !== 'true'
    if (process.env.SKIP_DEFAULT_SEED !== "true") {
        const staffHash = bcrypt.hashSync("123456", 10);
        const studentHash = bcrypt.hashSync("ictu@123456", 10);

        const whitelistSeeds = [
            ["nvthanh@ictu.edu.vn", "TS. Nguyễn Văn Thành", "Khoa Công nghệ Thông tin", "TEACHER"],
            ["teacher@ictu.edu.vn", "TS. Nguyễn Văn Thành", "Khoa Công nghệ Thông tin", "TEACHER"],
            ["ptthao@ictu.edu.vn", "ThS. Phan Thị Thảo", "Khoa Khoa học Máy tính", "TEACHER"],
            ["merchant@ictu.edu.vn", "Quầy Tiện ích ICTU", "Trung tâm Dịch vụ Sinh viên", "MERCHANT"],
            ["organizer@ictu.edu.vn", "Ban Tổ chức Sự kiện ICTU", "Đoàn Thanh niên - Hội Sinh viên", "ORGANIZER"],
            ["admin@ictu.edu.vn", "Ban Quản trị Trường ICTU", "Phòng Đào tạo & NCKH", "ADMIN"]
        ];
        for (const row of whitelistSeeds) {
            await database.runAsync(
                `INSERT OR IGNORE INTO teacher_whitelist (email, name, department, role) VALUES (?, ?, ?, ?)`,
                row
            );
        }

        const userSeeds = [
            ["admin", staffHash, "ADMIN", null, "Ban Quản trị Trường ICTU"],
            ["admin@ictu.edu.vn", staffHash, "ADMIN", null, "Ban Quản trị Trường ICTU"],
            ["nvthanh@ictu.edu.vn", staffHash, "TEACHER", null, "TS. Nguyễn Văn Thành - Khoa CNTT"],
            ["ptthao@ictu.edu.vn", staffHash, "TEACHER", null, "ThS. Phan Thị Thảo - Khoa KHMT"],
            ["teacher@ictu.edu.vn", staffHash, "TEACHER", null, "TS. Nguyễn Văn Thành - Khoa CNTT"],
            ["teacher", staffHash, "TEACHER", null, "TS. Nguyễn Văn Thành - Khoa CNTT"],
            ["merchant@ictu.edu.vn", staffHash, "MERCHANT", null, "Quầy Tiện ích ICTU"],
            ["organizer@ictu.edu.vn", staffHash, "ORGANIZER", null, "Ban Tổ chức Sự kiện ICTU"],
            ["dtc235180075", studentHash, "STUDENT", "DTC235180075", "Phạm Minh Hòa"],
            ["dtc235180076", studentHash, "STUDENT", "DTC235180076", "Trần Văn Nam"],
            ["dtc235180077", studentHash, "STUDENT", "DTC235180077", "Nguyễn Thị Lan"]
        ];
        for (const row of userSeeds) {
            await database.runAsync(
                `INSERT OR IGNORE INTO users (username, password, role, studentId, name) VALUES (?, ?, ?, ?, ?)`,
                row
            );
        }

        const studentSeeds = [
            ["DTC235180075", "Phạm Minh Hòa", "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", "dtc235180075@ictu.edu.vn"],
            ["DTC235180076", "Trần Văn Nam", "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC", "dtc235180076@ictu.edu.vn"],
            ["DTC235180077", "Nguyễn Thị Lan", "0x90F79bf6EB2c4f870365E785982E1f101E93b906", "dtc235180077@ictu.edu.vn"]
        ];
        for (const row of studentSeeds) {
            await database.runAsync(
                `INSERT OR IGNORE INTO students (studentId, name, wallet, email) VALUES (?, ?, ?, ?)`,
                row
            );
        }
    }
}

db.ready = initTablesAndSeed(db).catch((err) => {
    console.error("[Database] Initialization error:", err);
    throw err;
});

module.exports = db;
