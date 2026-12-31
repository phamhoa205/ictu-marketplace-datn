/**
 * Idempotent Migration for 6 new DATN ICTU Marketplace tables.
 * Compatible with both local SQLite3 and Turso Cloud LibSQL.
 * NEVER drops or alters the 5 existing NCKH tables.
 */

async function execSql(database, sql) {
    if (typeof database.runAsync === "function") {
        return database.runAsync(sql);
    }
    return new Promise((resolve, reject) => {
        database.run(sql, [], function (err) {
            if (err) return reject(err);
            resolve({ lastID: this ? this.lastID : 0, changes: this ? this.changes : 0 });
        });
    });
}

async function migrateMarketplace(database) {
    const statements = [
        // 1. utilities
        `CREATE TABLE IF NOT EXISTS utilities (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            category TEXT NOT NULL,
            description TEXT,
            token_price INTEGER NOT NULL CHECK(token_price > 0),
            stock INTEGER NOT NULL DEFAULT 0 CHECK(stock >= 0),
            image_url TEXT,
            status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE', 'INACTIVE')),
            created_by TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`,

        // 2. voucher_redemptions
        `CREATE TABLE IF NOT EXISTS voucher_redemptions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            utility_id INTEGER NOT NULL,
            student_id TEXT NOT NULL,
            token_spent INTEGER NOT NULL,
            qr_code_hash TEXT UNIQUE NOT NULL,
            qr_payload TEXT NOT NULL,
            expires_at DATETIME,
            status TEXT NOT NULL DEFAULT 'ISSUED' CHECK(status IN ('ISSUED', 'USED', 'EXPIRED')),
            tx_hash TEXT,
            redeemed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            used_at DATETIME,
            FOREIGN KEY (utility_id) REFERENCES utilities(id)
        )`,

        // 3. marketplace_items
        `CREATE TABLE IF NOT EXISTS marketplace_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            seller_student_id TEXT NOT NULL,
            title TEXT NOT NULL,
            category TEXT NOT NULL,
            condition_note TEXT,
            price_token INTEGER NOT NULL CHECK(price_token > 0),
            image_url TEXT,
            status TEXT NOT NULL DEFAULT 'AVAILABLE' CHECK(status IN ('AVAILABLE', 'PENDING_LOCK', 'IN_ESCROW', 'SOLD', 'CANCELLED')),
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`,

        // 4. escrow_orders
        `CREATE TABLE IF NOT EXISTS escrow_orders (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            onchain_order_id INTEGER UNIQUE NOT NULL,
            item_id INTEGER NOT NULL,
            buyer_student_id TEXT NOT NULL,
            seller_student_id TEXT NOT NULL,
            amount INTEGER NOT NULL CHECK(amount > 0),
            delivery_qr_hash TEXT UNIQUE NOT NULL,
            delivery_qr_payload TEXT NOT NULL,
            dispute_reason TEXT,
            dispute_image_url TEXT,
            status TEXT NOT NULL DEFAULT 'LOCKED' CHECK(status IN ('LOCKED', 'SETTLE_PENDING', 'COMPLETED', 'REFUNDED', 'DISPUTED')),
            lock_tx_hash TEXT,
            settle_tx_hash TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (item_id) REFERENCES marketplace_items(id)
        )`,

        // 5. events
        `CREATE TABLE IF NOT EXISTS events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            organizer TEXT NOT NULL,
            reward_amount INTEGER NOT NULL CHECK(reward_amount > 0),
            start_time DATETIME NOT NULL,
            end_time DATETIME NOT NULL,
            qr_secret TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE', 'CLOSED')),
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`,

        // 6. event_checkins
        `CREATE TABLE IF NOT EXISTS event_checkins (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            event_id INTEGER NOT NULL,
            student_id TEXT NOT NULL,
            nonce_used TEXT NOT NULL,
            tx_hash TEXT,
            tx_status TEXT NOT NULL DEFAULT 'PENDING' CHECK(tx_status IN ('PENDING', 'CONFIRMED', 'FAILED')),
            checked_in_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(event_id, student_id),
            FOREIGN KEY (event_id) REFERENCES events(id)
        )`,

        // Indexes
        `CREATE INDEX IF NOT EXISTS idx_utilities_status ON utilities(status)`,
        `CREATE INDEX IF NOT EXISTS idx_voucher_redemptions_student_id ON voucher_redemptions(student_id)`,
        `CREATE INDEX IF NOT EXISTS idx_voucher_redemptions_qr_code_hash ON voucher_redemptions(qr_code_hash)`,
        `CREATE INDEX IF NOT EXISTS idx_voucher_redemptions_status ON voucher_redemptions(status)`,
        `CREATE INDEX IF NOT EXISTS idx_marketplace_items_status ON marketplace_items(status)`,
        `CREATE INDEX IF NOT EXISTS idx_marketplace_items_seller ON marketplace_items(seller_student_id)`,
        `CREATE INDEX IF NOT EXISTS idx_escrow_orders_buyer ON escrow_orders(buyer_student_id)`,
        `CREATE INDEX IF NOT EXISTS idx_escrow_orders_seller ON escrow_orders(seller_student_id)`,
        `CREATE INDEX IF NOT EXISTS idx_escrow_orders_item_id ON escrow_orders(item_id)`,
        `CREATE INDEX IF NOT EXISTS idx_escrow_orders_status ON escrow_orders(status)`,
        `CREATE INDEX IF NOT EXISTS idx_escrow_orders_delivery_qr_hash ON escrow_orders(delivery_qr_hash)`,
        `CREATE INDEX IF NOT EXISTS idx_events_status ON events(status)`,
        `CREATE INDEX IF NOT EXISTS idx_event_checkins_event_id ON event_checkins(event_id)`,
        `CREATE INDEX IF NOT EXISTS idx_event_checkins_student_id ON event_checkins(student_id)`
    ];

    for (const sql of statements) {
        await execSql(database, sql);
    }

    return { migratedTables: 6, statementsExecuted: statements.length };
}

module.exports = { migrateMarketplace };

if (require.main === module) {
    const db = require("./database");
    db.ready
        .then(() => migrateMarketplace(db))
        .then((res) => {
            console.log(`[Migration] Marketplace migration complete (${res.migratedTables} tables verified).`);
            db.close();
            process.exit(0);
        })
        .catch((err) => {
            console.error("[Migration] Failed:", err);
            process.exit(1);
        });
}
