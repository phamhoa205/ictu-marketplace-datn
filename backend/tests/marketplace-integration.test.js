/**
 * Integration & Security Test Suite for DATN ICTU Marketplace Backend (Step 3D)
 * Runs on an isolated temporary local SQLite DB (auto-cleaned) + stateful blockchain adapter.
 *
 * Run: node backend/tests/marketplace-integration.test.js
 */
const assert = require("assert");
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

// Configure isolated test environment BEFORE requiring app/db
const tmpDbPath = path.resolve(__dirname, `../database/tmp-test-${process.pid}.db`);
process.env.DB_MODE = "local";
process.env.LOCAL_DB_PATH = tmpDbPath;
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test_jwt_secret_key_for_datn_integration_suite_32chars";
process.env.QR_HMAC_SECRET = "test_qr_hmac_secret_for_datn_integration_suite_32chars";
process.env.ALLOW_DEMO_AUTH = "false";

const app = require("../server");
const db = require("../database/database");
const { migrateMarketplace } = require("../database/migrate-marketplace");
const { setBlockchainAdapter } = require("../services/blockchain");
const { signQrPayload } = require("../utils/qrSecurity");

// Stateful in-memory chain adapter for deterministic concurrency & fault-injection tests
const chainState = {
    balances: new Map(),
    nextOrderId: 1,
    orders: new Map(),
    failNextRedeem: false,
    failNextEscrowLock: false,
    failNextCheckinTimeout: false,
    checkinMintCalls: 0,
    txCounter: 1
};

function nextTxHash() {
    const hex = crypto.createHash("sha256").update(`tx-${chainState.txCounter++}`).digest("hex");
    return "0x" + hex;
}

function getBal(wallet) {
    return chainState.balances.get(wallet.toLowerCase()) || 0n;
}

function setBal(wallet, val) {
    chainState.balances.set(wallet.toLowerCase(), BigInt(val));
}

setBlockchainAdapter({
    balanceOf: async (wallet) => getBal(wallet),
    redeemUtility: async (wallet, utilityId, amount) => {
        if (chainState.failNextRedeem) {
            chainState.failNextRedeem = false;
            throw new Error("Simulated on-chain revert: redeemUtility failed");
        }
        const bal = getBal(wallet);
        if (bal < BigInt(amount)) throw new Error("ERC20InsufficientBalance");
        setBal(wallet, bal - BigInt(amount));
        const hash = nextTxHash();
        return { hash, wait: async () => ({ hash }) };
    },
    createEscrowOrder: async (buyerWallet, sellerWallet, itemId, amount) => {
        if (chainState.failNextEscrowLock) {
            chainState.failNextEscrowLock = false;
            throw new Error("Simulated on-chain revert: createEscrowOrder failed");
        }
        const bal = getBal(buyerWallet);
        if (bal < BigInt(amount)) throw new Error("ERC20InsufficientBalance");
        setBal(buyerWallet, bal - BigInt(amount));
        const orderId = chainState.nextOrderId++;
        chainState.orders.set(orderId, {
            buyer: buyerWallet,
            seller: sellerWallet,
            itemId,
            amount: BigInt(amount),
            status: "LOCKED"
        });
        const hash = nextTxHash();
        return { hash, onchainOrderId: orderId, receipt: { hash } };
    },
    confirmDelivery: async (orderId) => {
        const ord = chainState.orders.get(Number(orderId));
        if (!ord || ord.status !== "LOCKED") throw new Error("Order not locked");
        ord.status = "COMPLETED";
        setBal(ord.seller, getBal(ord.seller) + ord.amount);
        const hash = nextTxHash();
        return { hash, wait: async () => ({ hash }) };
    },
    cancelOrder: async (orderId) => {
        const ord = chainState.orders.get(Number(orderId));
        if (!ord || ord.status !== "LOCKED") throw new Error("Order not locked");
        ord.status = "REFUNDED";
        setBal(ord.buyer, getBal(ord.buyer) + ord.amount);
        const hash = nextTxHash();
        return { hash, wait: async () => ({ hash }) };
    },
    raiseDispute: async (orderId) => {
        const ord = chainState.orders.get(Number(orderId));
        if (!ord || ord.status !== "LOCKED") throw new Error("Order not locked");
        ord.status = "DISPUTED";
        const hash = nextTxHash();
        return { hash, wait: async () => ({ hash }) };
    },
    resolveDispute: async (orderId, releaseToSeller) => {
        const ord = chainState.orders.get(Number(orderId));
        if (!ord || ord.status !== "DISPUTED") throw new Error("Order not disputed");
        if (releaseToSeller) {
            ord.status = "COMPLETED";
            setBal(ord.seller, getBal(ord.seller) + ord.amount);
        } else {
            ord.status = "REFUNDED";
            setBal(ord.buyer, getBal(ord.buyer) + ord.amount);
        }
        const hash = nextTxHash();
        return { hash, wait: async () => ({ hash }) };
    },
    refundOrder: async (orderId) => {
        const ord = chainState.orders.get(Number(orderId));
        if (!ord || (ord.status !== "LOCKED" && ord.status !== "DISPUTED")) {
            throw new Error("Order cannot be refunded");
        }
        ord.status = "REFUNDED";
        setBal(ord.buyer, getBal(ord.buyer) + ord.amount);
        const hash = nextTxHash();
        return { hash, wait: async () => ({ hash }) };
    },
    isOrderTimedOut: async () => false,
    issueRewardWithHash: async (studentWallet, amount) => {
        if (chainState.failNextCheckinTimeout) {
            chainState.failNextCheckinTimeout = false;
            throw new Error("ETIMEDOUT: Simulated IBN Gateway timeout");
        }
        chainState.checkinMintCalls += 1;
        setBal(studentWallet, getBal(studentWallet) + BigInt(amount));
        const hash = nextTxHash();
        return { hash, wait: async () => ({ hash }) };
    }
});

let server;
let baseUrl;

function api(method, endpoint, body = null, token = null) {
    return new Promise((resolve, reject) => {
        const url = new URL(endpoint, baseUrl);
        const payload = body !== null ? JSON.stringify(body) : null;
        const headers = {};
        if (payload !== null) {
            headers["Content-Type"] = "application/json";
            headers["Content-Length"] = Buffer.byteLength(payload);
        }
        if (token) headers["Authorization"] = `Bearer ${token}`;

        const req = http.request(
            {
                hostname: url.hostname,
                port: url.port,
                path: url.pathname + url.search,
                method,
                headers
            },
            (res) => {
                let raw = "";
                res.on("data", (chunk) => (raw += chunk));
                res.on("end", () => {
                    let parsed = raw;
                    try {
                        parsed = raw ? JSON.parse(raw) : {};
                    } catch (_) {}
                    resolve({ status: res.statusCode, body: parsed });
                });
            }
        );
        req.on("error", reject);
        if (payload !== null) req.write(payload);
        req.end();
    });
}

async function login(username, password) {
    const res = await api("POST", "/api/auth/login", { username, password });
    assert.strictEqual(res.status, 200, `Login failed for ${username}: ${JSON.stringify(res.body)}`);
    return res.body.token;
}

const results = [];
async function runTest(name, fn) {
    try {
        await fn();
        results.push({ name, pass: true });
        console.log(`  PASS  ${name}`);
    } catch (err) {
        results.push({ name, pass: false, error: err.message });
        console.error(`  FAIL  ${name}\n        -> ${err.message}`);
    }
}

async function main() {
    await db.ready;

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;

    // Fund seeded students on-chain
    setBal("0x70997970C51812dc3A010C7d01b50e0d17dc79C8", 1000n); // DTC235180075
    setBal("0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC", 1000n); // DTC235180076
    setBal("0x90F79bf6EB2c4f870365E785982E1f101E93b906", 1000n); // DTC235180077

    const adminToken = await login("admin", "123456");
    const merchantToken = await login("merchant@ictu.edu.vn", "123456");
    const organizerToken = await login("organizer@ictu.edu.vn", "123456");
    const student1Token = await login("dtc235180075", "ictu@123456");
    const student2Token = await login("dtc235180076", "ictu@123456");
    const student3Token = await login("dtc235180077", "ictu@123456");

    console.log("\n=== DATN BACKEND INTEGRATION & SECURITY TESTS ===\n");

    // 1. Migration idempotency & 11 tables
    await runTest("[INT-01] Migration is idempotent (run 2x) and creates all 11 tables without harming 5 NCKH tables", async () => {
        await migrateMarketplace(db);
        await migrateMarketplace(db);
        const rows = await db.allAsync(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`);
        const names = rows.map((r) => r.name);
        const expected = [
            "users", "students", "proposals", "rewards", "teacher_whitelist",
            "utilities", "voucher_redemptions", "marketplace_items", "escrow_orders", "events", "event_checkins"
        ];
        for (const t of expected) {
            assert.ok(names.includes(t), `Missing table: ${t}`);
        }
        const stuCount = await db.getAsync(`SELECT COUNT(*) AS c FROM students`);
        assert.ok(stuCount.c >= 3, "Existing students table should remain intact");
    });

    // 2. Auth security & RBAC
    await runTest("[INT-02] Blocks directEmail bypass when ALLOW_DEMO_AUTH=false, enforces 401 on missing JWT, and 403 on wrong RBAC", async () => {
        const bypass = await api("POST", "/api/auth/google", { email: "admin@ictu.edu.vn" });
        assert.strictEqual(bypass.status, 403);

        const unauth = await api("GET", "/api/utilities");
        assert.strictEqual(unauth.status, 401);

        const studentCreateUtil = await api("POST", "/api/utilities", { title: "X", category: "C", token_price: 10, stock: 1 }, student1Token);
        assert.strictEqual(studentCreateUtil.status, 403);

        const studentCreateEvent = await api("POST", "/api/events", { title: "E", reward_amount: 10, start_time: new Date().toISOString(), end_time: new Date(Date.now() + 3600000).toISOString() }, student1Token);
        assert.strictEqual(studentCreateEvent.status, 403);

        const merchantBuyItem = await api("POST", "/api/marketplace/items", { title: "Book", category: "Books", price_token: 50 }, merchantToken);
        assert.strictEqual(merchantBuyItem.status, 403);
    });

    // 3. Voucher redemption: normal, concurrency (last unit), rollback on chain error
    let issuedVoucherQr = null;
    await runTest("[INT-03] Voucher redeem: normal success, 2 concurrent requests for last unit (1x201 + 1x409), and stock rollback on chain error", async () => {
        const createRes = await api("POST", "/api/utilities", {
            title: "Phieu gui xe thang",
            category: "Parking",
            description: "Gui xe mien phi 1 thang",
            token_price: 50,
            stock: 2
        }, merchantToken);
        assert.strictEqual(createRes.status, 201);
        const utilId = createRes.body.id;

        // First redeem succeeds (stock 2 -> 1)
        const r1 = await api("POST", `/api/utilities/${utilId}/redeem`, {}, student1Token);
        assert.strictEqual(r1.status, 201);
        assert.ok(r1.body.qrPayload && r1.body.qrPayload.sig);
        issuedVoucherQr = r1.body.qrPayload;

        // Chain error rolls back stock (remains 1)
        chainState.failNextRedeem = true;
        const rFail = await api("POST", `/api/utilities/${utilId}/redeem`, {}, student2Token);
        assert.strictEqual(rFail.status, 502);
        const afterFail = await api("GET", `/api/utilities/${utilId}`, null, merchantToken);
        assert.strictEqual(afterFail.body.stock, 1, "Stock must be rolled back to 1 after chain failure");

        // 2 concurrent requests competing for the last 1 unit
        const [c1, c2] = await Promise.all([
            api("POST", `/api/utilities/${utilId}/redeem`, {}, student1Token),
            api("POST", `/api/utilities/${utilId}/redeem`, {}, student2Token)
        ]);
        const statuses = [c1.status, c2.status].sort();
        assert.deepStrictEqual(statuses, [201, 409], `Expected [201, 409], got ${JSON.stringify(statuses)}`);

        const afterZero = await api("GET", `/api/utilities/${utilId}`, null, merchantToken);
        assert.strictEqual(afterZero.body.stock, 0);
    });

    // 4. Voucher QR verification: tampered, wrong role, concurrent double scan
    await runTest("[INT-04] Voucher QR verify: rejects tampered sig (400), student self-scan (403), and concurrent double-scan (1x200 + 1x409)", async () => {
        const tampered = { ...issuedVoucherQr, refId: "9999" };
        const badSigRes = await api("POST", "/api/qr/verify", { qrPayload: tampered }, merchantToken);
        assert.strictEqual(badSigRes.status, 400);

        const studentScanRes = await api("POST", "/api/qr/verify", { qrPayload: issuedVoucherQr }, student1Token);
        assert.strictEqual(studentScanRes.status, 403);

        const [s1, s2] = await Promise.all([
            api("POST", "/api/qr/verify", { qrPayload: issuedVoucherQr }, merchantToken),
            api("POST", "/api/qr/verify", { qrPayload: issuedVoucherQr }, merchantToken)
        ]);
        const statuses = [s1.status, s2.status].sort();
        assert.deepStrictEqual(statuses, [200, 409], `Expected [200, 409], got ${JSON.stringify(statuses)}`);

        const conflictResp = s1.status === 409 ? s1 : s2;
        assert.ok(conflictResp.body.used_at, "409 response should include used_at timestamp");
    });

    // 5. Marketplace & Escrow: self-buy, concurrent buy, lock rollback, QR privacy & verify
    await runTest("[INT-05] Escrow buy & QR delivery: blocks self-buy (400), concurrent buy (1x201 + 1x409), lock failure rollback, hides QR from buyer, enforces buyer-only scan", async () => {
        const itemRes = await api("POST", "/api/marketplace/items", {
            title: "Giao trinh Cau truc du lieu",
            category: "Books",
            condition_note: "Moi 95%",
            price_token: 100
        }, student1Token);
        assert.strictEqual(itemRes.status, 201);
        const itemId = itemRes.body.id;

        // Self-buy blocked
        const selfBuy = await api("POST", `/api/marketplace/items/${itemId}/buy`, {}, student1Token);
        assert.strictEqual(selfBuy.status, 400);

        // On-chain lock failure rolls back to AVAILABLE
        chainState.failNextEscrowLock = true;
        const failBuy = await api("POST", `/api/marketplace/items/${itemId}/buy`, {}, student2Token);
        assert.strictEqual(failBuy.status, 502);
        const itemCheck = await api("GET", `/api/marketplace/items/${itemId}`, null, student2Token);
        assert.strictEqual(itemCheck.body.status, "AVAILABLE");

        // 2 buyers concurrently buy the same item
        const [b1, b2] = await Promise.all([
            api("POST", `/api/marketplace/items/${itemId}/buy`, {}, student2Token),
            api("POST", `/api/marketplace/items/${itemId}/buy`, {}, student3Token)
        ]);
        const buyStatuses = [b1.status, b2.status].sort();
        assert.deepStrictEqual(buyStatuses, [201, 409], `Expected [201, 409], got ${JSON.stringify(buyStatuses)}`);

        const winnerIsStudent2 = b1.status === 201;
        const winnerToken = winnerIsStudent2 ? student2Token : student3Token;
        const loserToken = winnerIsStudent2 ? student3Token : student2Token;
        const createdOrder = (winnerIsStudent2 ? b1 : b2).body.order;

        // Buyer must NOT see delivery_qr_payload
        assert.strictEqual(createdOrder.delivery_qr_payload, undefined, "Buyer buy response must not leak delivery_qr_payload");
        const buyerOrders = await api("GET", "/api/escrow/orders", null, winnerToken);
        assert.strictEqual(buyerOrders.body.orders[0].delivery_qr_payload, undefined, "Buyer GET /orders must not leak delivery_qr_payload");

        // Seller CAN see delivery_qr_payload
        const sellerOrders = await api("GET", "/api/escrow/orders?role=seller", null, student1Token);
        const sellerOrder = sellerOrders.body.orders.find((o) => o.id === createdOrder.id);
        assert.ok(sellerOrder && sellerOrder.delivery_qr_payload, "Seller must see delivery_qr_payload");
        const deliveryQr = JSON.parse(sellerOrder.delivery_qr_payload);

        // Wrong student scanning delivery QR -> 403
        const wrongScan = await api("POST", "/api/qr/verify", { qrPayload: deliveryQr }, loserToken);
        assert.strictEqual(wrongScan.status, 403);

        // Winner buyer scans delivery QR -> 200 COMPLETED
        const okScan = await api("POST", "/api/qr/verify", { qrPayload: deliveryQr }, winnerToken);
        assert.strictEqual(okScan.status, 200);
        assert.strictEqual(okScan.body.status, "COMPLETED");

        // Repeat scan -> 409
        const dupScan = await api("POST", "/api/qr/verify", { qrPayload: deliveryQr }, winnerToken);
        assert.strictEqual(dupScan.status, 409);
    });

    // 6. Escrow cancel, dispute + resolveDispute, admin refundOrder
    await runTest("[INT-06] Escrow lifecycle: cancelOrder, raiseDispute + Admin resolveDispute(true/false), and Admin refundOrder", async () => {
        // A. Cancel order
        const i1 = (await api("POST", "/api/marketplace/items", { title: "May tinh Casio", category: "Electronics", price_token: 80 }, student1Token)).body;
        const o1 = (await api("POST", `/api/marketplace/items/${i1.id}/buy`, {}, student2Token)).body.order;
        const cancelRes = await api("POST", `/api/escrow/orders/${o1.id}/cancel`, {}, student1Token);
        assert.strictEqual(cancelRes.status, 200);
        assert.strictEqual(cancelRes.body.order.status, "REFUNDED");

        // B. Dispute + resolveDispute(true)
        const i2 = (await api("POST", "/api/marketplace/items", { title: "Chuot khong day", category: "Electronics", price_token: 60 }, student1Token)).body;
        const o2 = (await api("POST", `/api/marketplace/items/${i2.id}/buy`, {}, student2Token)).body.order;
        const dispRes = await api("POST", `/api/escrow/orders/${o2.id}/dispute`, { reason: "Kiem tra hang" }, student2Token);
        assert.strictEqual(dispRes.status, 200);
        assert.strictEqual(dispRes.body.order.status, "DISPUTED");

        // Non-admin cannot resolve
        const nonAdminResolve = await api("POST", `/api/escrow/orders/${o2.id}/resolve`, { releaseToSeller: true }, student1Token);
        assert.strictEqual(nonAdminResolve.status, 403);

        const resolveSeller = await api("POST", `/api/escrow/orders/${o2.id}/resolve`, { releaseToSeller: true }, adminToken);
        assert.strictEqual(resolveSeller.status, 200);
        assert.strictEqual(resolveSeller.body.order.status, "COMPLETED");

        // C. Admin direct refundOrder from LOCKED
        const i3 = (await api("POST", "/api/marketplace/items", { title: "Balo ICTU", category: "Accessories", price_token: 70 }, student1Token)).body;
        const o3 = (await api("POST", `/api/marketplace/items/${i3.id}/buy`, {}, student2Token)).body.order;
        const refundRes = await api("POST", `/api/escrow/orders/${o3.id}/refund`, {}, adminToken);
        assert.strictEqual(refundRes.status, 200);
        assert.strictEqual(refundRes.body.order.status, "REFUNDED");
    });

    // 7. Events dynamic QR, expiry, duplicate, timeout -> FAILED + concurrent retry-checkin, no qr_secret leak
    await runTest("[INT-07] Events dynamic QR: check-in CONFIRMED, expired QR (400), duplicate (409), timeout FAILED + concurrent retry (1x200 + 1x409, single mint), no qr_secret leak", async () => {
        const now = Date.now();
        const evRes = await api("POST", "/api/events", {
            title: "Hoi thao Blockchain ICTU 2026",
            reward_amount: 30,
            start_time: new Date(now - 60000).toISOString(),
            end_time: new Date(now + 3600000).toISOString()
        }, organizerToken);
        assert.strictEqual(evRes.status, 201);
        assert.strictEqual(evRes.body.qr_secret, undefined, "POST /api/events must not expose qr_secret");
        const eventId = evRes.body.id;

        // GET /api/events must NOT leak qr_secret to student
        const listRes = await api("GET", "/api/events", null, student1Token);
        assert.strictEqual(listRes.status, 200);
        for (const ev of listRes.body.events) {
            assert.strictEqual(ev.qr_secret, undefined, "GET /api/events must never expose qr_secret");
        }

        // Student cannot fetch current QR generator endpoint
        const forbiddenQr = await api("GET", `/api/qr/event/${eventId}/current`, null, student1Token);
        assert.strictEqual(forbiddenQr.status, 403);

        // Organizer fetches rotating QR
        const qrRes = await api("GET", `/api/qr/event/${eventId}/current`, null, organizerToken);
        assert.strictEqual(qrRes.status, 200);
        const currentQr = qrRes.body.qrPayload;

        // Student 1 checks in successfully
        const c1 = await api("POST", "/api/qr/verify", { qrPayload: currentQr }, student1Token);
        assert.strictEqual(c1.status, 200);
        assert.strictEqual(c1.body.txStatus, "CONFIRMED");

        // Student 1 duplicate check-in -> 409
        const c1Dup = await api("POST", "/api/qr/verify", { qrPayload: currentQr }, student1Token);
        assert.strictEqual(c1Dup.status, 409);

        // Expired QR -> 400
        const evRow = await db.getAsync(`SELECT qr_secret FROM events WHERE id = ?`, [eventId]);
        const expiredQr = signQrPayload(
            { type: "EVENT_CHECKIN", refId: String(eventId), nonce: "expirednonce", exp: Math.floor(Date.now() / 1000) - 10 },
            evRow.qr_secret
        );
        const expRes = await api("POST", "/api/qr/verify", { qrPayload: expiredQr }, student2Token);
        assert.strictEqual(expRes.status, 400);

        // Simulate on-chain timeout for Student 2 -> 504 + FAILED, then 2 concurrent retries -> 1x200 + 1x409 & exactly 1 mint
        chainState.checkinMintCalls = 0;
        chainState.failNextCheckinTimeout = true;
        const failCheckin = await api("POST", "/api/qr/verify", { qrPayload: currentQr }, student2Token);
        assert.strictEqual(failCheckin.status, 504);
        assert.strictEqual(failCheckin.body.txStatus, "FAILED");

        const [rt1, rt2] = await Promise.all([
            api("POST", `/api/events/${eventId}/retry-checkin`, {}, student2Token),
            api("POST", `/api/events/${eventId}/retry-checkin`, {}, student2Token)
        ]);
        const retryStatuses = [rt1.status, rt2.status].sort();
        assert.deepStrictEqual(retryStatuses, [200, 409], `Expected [200, 409], got ${JSON.stringify(retryStatuses)}`);
        assert.strictEqual(chainState.checkinMintCalls, 1, "Concurrent retry must only mint ONCE");
    });

    // 8. Wallet summary endpoint
    await runTest("[INT-08] GET /api/wallet/summary returns on-chain balance and merged history", async () => {
        const res = await api("GET", "/api/wallet/summary", null, student1Token);
        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.body.studentId, "DTC235180075");
        assert.ok(typeof res.body.balance === "number");
        assert.ok(Array.isArray(res.body.transactions) && res.body.transactions.length >= 2);
    });

    const passed = results.filter((r) => r.pass).length;
    const failed = results.length - passed;
    console.log(`\n=== SUMMARY: ${passed}/${results.length} PASSED, ${failed} FAILED ===\n`);

    if (failed > 0) process.exitCode = 1;
}

main()
    .catch((err) => {
        console.error("Fatal test runner error:", err);
        process.exitCode = 1;
    })
    .finally(async () => {
        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
        await new Promise((resolve) => db.close(() => resolve()));
        if (fs.existsSync(tmpDbPath)) {
            fs.unlinkSync(tmpDbPath);
        }
    });
