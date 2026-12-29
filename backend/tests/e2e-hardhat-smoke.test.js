/**
 * Real Hardhat Node E2E Smoke Test (Step 4A.4)
 * Boots a real temporary `npx hardhat node`, deploys RewardToken v2 + RewardManager + ICTUMarketplace,
 * runs Express Backend in CHAIN_MODE=rpc + DB_MODE=local (isolated temp SQLite),
 * verifies real EVM transactions, P2P lock, voucher burn, Escrow lock/settle, Event checkin mint,
 * and balance parity in /api/wallet/summary.
 *
 * Run: node backend/tests/e2e-hardhat-smoke.test.js
 */
const assert = require("assert");
const http = require("http");
const fs = require("fs");
const path = require("path");
const { spawn, execSync } = require("child_process");
const { ethers } = require("ethers");

const rootDir = path.resolve(__dirname, "../..");
const tmpDbPath = path.resolve(__dirname, `../database/tmp-e2e-${process.pid}.db`);
const tmpManifestPath = path.resolve(__dirname, `../database/tmp-e2e-deploy-${process.pid}.json`);
const RPC_URL = "http://127.0.0.1:8545";

// Derive Hardhat default funded accounts (#0 deployer/operator, #1 buyer, #2 seller) from standard test mnemonic
const HARDHAT_TEST_MNEMONIC = "test test test test test test test test test test test junk";
const hd0 = ethers.HDNodeWallet.fromPhrase(HARDHAT_TEST_MNEMONIC, undefined, "m/44'/60'/0'/0/0");
const hd1 = ethers.HDNodeWallet.fromPhrase(HARDHAT_TEST_MNEMONIC, undefined, "m/44'/60'/0'/0/1");
const hd2 = ethers.HDNodeWallet.fromPhrase(HARDHAT_TEST_MNEMONIC, undefined, "m/44'/60'/0'/0/2");

function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
}

async function waitForRpc(url, timeoutMs = 25000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        try {
            const res = await fetch(url, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] })
            });
            if (res.ok) {
                const body = await res.json();
                if (body && body.result) return;
            }
        } catch (_) {}
        await sleep(500);
    }
    throw new Error(`Timed out waiting for Hardhat node at ${url}`);
}

function api(baseUrl, method, endpoint, body = null, token = null) {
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

async function main() {
    let hhProc = null;
    let server = null;
    let db = null;
    const steps = [];

    function record(name, ok, detail = "") {
        steps.push({ name, ok, detail });
        console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
    }

    try {
        console.log("\n=== E2E SMOKE TEST ON REAL LOCAL HARDHAT NODE ===\n");

        // 1. Start temporary Hardhat node
        hhProc = spawn(
            process.platform === "win32" ? "cmd.exe" : "npx",
            process.platform === "win32" ? ["/c", "npx hardhat node"] : ["hardhat", "node"],
            { cwd: rootDir, stdio: "ignore" }
        );
        await waitForRpc(RPC_URL);
        record("[E2E-01] Start temporary local Hardhat node", true, RPC_URL);

        // 2. Deploy RewardToken v2 + RewardManager + ICTUMarketplace using deployMarketplace.ts
        execSync("npx hardhat run scripts/deployMarketplace.ts --network localhost", {
            cwd: rootDir,
            stdio: "pipe",
            env: {
                ...process.env,
                DEPLOY_OUTPUT_PATH: tmpManifestPath
            }
        });
        assert.ok(fs.existsSync(tmpManifestPath), "Temporary deployment manifest was not created");
        const manifest = JSON.parse(fs.readFileSync(tmpManifestPath, "utf8"));
        const { RewardTokenV2, RewardManager, ICTUMarketplace } = manifest.contracts;
        assert.ok(RewardTokenV2 && RewardManager && ICTUMarketplace, "Missing contract addresses");
        record(
            "[E2E-02] Deploy contracts via scripts/deployMarketplace.ts",
            true,
            `Token=${RewardTokenV2.slice(0, 10)}.. Market=${ICTUMarketplace.slice(0, 10)}..`
        );

        // 3. Configure Backend env in RPC mode + isolated temp SQLite DB
        process.env.DB_MODE = "local";
        process.env.LOCAL_DB_PATH = tmpDbPath;
        process.env.CHAIN_MODE = "rpc";
        process.env.RPC_URL = RPC_URL;
        process.env.OPERATOR_PRIVATE_KEY = hd0.privateKey;
        process.env.REWARD_TOKEN_V2_ADDRESS = RewardTokenV2;
        process.env.REWARD_MANAGER_ADDRESS = RewardManager;
        process.env.MARKETPLACE_ADDRESS = ICTUMarketplace;
        process.env.JWT_SECRET = "e2e_jwt_secret_key_for_real_hardhat_smoke_test_32chars";
        process.env.QR_HMAC_SECRET = "e2e_qr_hmac_secret_for_real_hardhat_smoke_test_32chars";
        process.env.ALLOW_DEMO_AUTH = "false";
        process.env.NODE_ENV = "test";

        const app = require("../server");
        db = require("../database/database");
        await db.ready;

        server = http.createServer(app);
        await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
        const baseUrl = `http://127.0.0.1:${server.address().port}`;

        // Direct ethers provider & contracts for on-chain ground-truth verification
        const provider = new ethers.JsonRpcProvider(RPC_URL);
        const operatorSigner = new ethers.Wallet(hd0.privateKey, provider);
        const buyerSigner = new ethers.Wallet(hd1.privateKey, provider);
        const sellerWalletAddr = hd2.address;

        const tokenAbi = require("../contracts/RewardToken.json").abi;
        const managerAbi = require("../contracts/RewardManager.json").abi;
        const tokenOnChain = new ethers.Contract(RewardTokenV2, tokenAbi, operatorSigner);
        const managerOnChain = new ethers.Contract(RewardManager, managerAbi, operatorSigner);

        // 4. Mint 500 ICTU to Buyer (DTC235180075 == hd1.address) & verify P2P transfer is REVERTED
        const mintTx = await managerOnChain.issueReward(hd1.address, 500n, "E2E Initial Funding");
        await mintTx.wait();
        assert.strictEqual(await tokenOnChain.balanceOf(hd1.address), 500n);

        let p2pReverted = false;
        try {
            const p2pTx = await tokenOnChain.connect(buyerSigner).transfer(sellerWalletAddr, 10n);
            await p2pTx.wait();
        } catch (err) {
            p2pReverted = /Peer-to-peer transfer is locked|revert/i.test(err.message || "");
        }
        assert.strictEqual(p2pReverted, true, "Direct P2P transfer Buyer->Seller MUST revert on RewardToken v2");
        record("[E2E-03] Mint 500 ICTU on EVM & verify direct P2P transfer reverts", true, "balance=500, P2P blocked");

        // Login roles
        const login = async (username, password) => {
            const r = await api(baseUrl, "POST", "/api/auth/login", { username, password });
            assert.strictEqual(r.status, 200, `Login failed for ${username}`);
            return r.body.token;
        };
        const merchantToken = await login("merchant@ictu.edu.vn", "123456");
        const organizerToken = await login("organizer@ictu.edu.vn", "123456");
        const buyerToken = await login("dtc235180075", "ictu@123456"); // wallet == hd1.address
        const sellerToken = await login("dtc235180076", "ictu@123456"); // wallet == hd2.address

        // 5. Voucher Redeem -> Real Burn on EVM -> QR Verify (200) -> Repeat Scan (409)
        const utilRes = await api(
            baseUrl,
            "POST",
            "/api/utilities",
            { title: "Ve gui xe E2E", category: "Gửi xe", token_price: 50, stock: 2 },
            merchantToken
        );
        assert.strictEqual(utilRes.status, 201);

        const redeemRes = await api(baseUrl, "POST", `/api/utilities/${utilRes.body.id}/redeem`, {}, buyerToken);
        assert.strictEqual(redeemRes.status, 201, `Redeem failed: ${JSON.stringify(redeemRes.body)}`);
        assert.strictEqual(await tokenOnChain.balanceOf(hd1.address), 450n, "On-chain balance must be 450 after burn");

        const scan1 = await api(baseUrl, "POST", "/api/qr/verify", { qrPayload: redeemRes.body.qrPayload }, merchantToken);
        assert.strictEqual(scan1.status, 200);
        const scan2 = await api(baseUrl, "POST", "/api/qr/verify", { qrPayload: redeemRes.body.qrPayload }, merchantToken);
        assert.strictEqual(scan2.status, 409);
        record("[E2E-04] Voucher redeem burns 50 ICTU on EVM + QR verify 200 + replay 409", true, "balance=450");

        // 6. Marketplace Escrow: Buy -> Lock 100 ICTU in ICTUMarketplace -> Buyer scans delivery QR -> Seller gets 100 ICTU
        const itemRes = await api(
            baseUrl,
            "POST",
            "/api/marketplace/items",
            { title: "Giao trinh Blockchain E2E", category: "Giáo trình", price_token: 100 },
            sellerToken
        );
        assert.strictEqual(itemRes.status, 201);

        const buyRes = await api(baseUrl, "POST", `/api/marketplace/items/${itemRes.body.id}/buy`, {}, buyerToken);
        assert.strictEqual(buyRes.status, 201, `Buy failed: ${JSON.stringify(buyRes.body)}`);
        assert.strictEqual(buyRes.body.order.onchain_order_id, 1, "onchain_order_id must be parsed as 1 from OrderCreated log");
        assert.strictEqual(await tokenOnChain.balanceOf(hd1.address), 350n);
        assert.strictEqual(await tokenOnChain.balanceOf(ICTUMarketplace), 100n);

        const sellerOrders = await api(baseUrl, "GET", "/api/escrow/orders?role=seller", null, sellerToken);
        const deliveryQr = JSON.parse(sellerOrders.body.orders[0].delivery_qr_payload);

        const deliverRes = await api(baseUrl, "POST", "/api/qr/verify", { qrPayload: deliveryQr }, buyerToken);
        assert.strictEqual(deliverRes.status, 200);
        assert.strictEqual(deliverRes.body.status, "COMPLETED");
        assert.strictEqual(await tokenOnChain.balanceOf(sellerWalletAddr), 100n);
        assert.strictEqual(await tokenOnChain.balanceOf(ICTUMarketplace), 0n);
        record("[E2E-05] Escrow lock (100 ICTU in contract) + QR delivery settles to Seller", true, "buyer=350, seller=100, contract=0");

        // 7. Dynamic Event QR -> issueRewardWithHash mints +30 ICTU on real EVM
        const now = Date.now();
        const evRes = await api(
            baseUrl,
            "POST",
            "/api/events",
            {
                title: "Workshop E2E Hardhat",
                reward_amount: 30,
                start_time: new Date(now - 60000).toISOString(),
                end_time: new Date(now + 3600000).toISOString()
            },
            organizerToken
        );
        assert.strictEqual(evRes.status, 201);

        const qrEventRes = await api(baseUrl, "GET", `/api/qr/event/${evRes.body.id}/current`, null, organizerToken);
        assert.strictEqual(qrEventRes.status, 200);

        const checkinRes = await api(baseUrl, "POST", "/api/qr/verify", { qrPayload: qrEventRes.body.qrPayload }, buyerToken);
        assert.strictEqual(checkinRes.status, 200, `Checkin failed: ${JSON.stringify(checkinRes.body)}`);
        assert.strictEqual(checkinRes.body.txStatus, "CONFIRMED");
        assert.strictEqual(await tokenOnChain.balanceOf(hd1.address), 380n);
        record("[E2E-06] Event dynamic QR check-in mints +30 ICTU via issueRewardWithHash", true, "buyer=380");

        // 8. Verify /api/wallet/summary matches on-chain balanceOf 100% (no Wei/integer drift)
        const walletRes = await api(baseUrl, "GET", "/api/wallet/summary", null, buyerToken);
        assert.strictEqual(walletRes.status, 200);
        const onChainBal = Number(await tokenOnChain.balanceOf(hd1.address));
        assert.strictEqual(walletRes.body.balance, onChainBal);
        assert.strictEqual(walletRes.body.balance, 380);
        record("[E2E-07] GET /api/wallet/summary matches on-chain balanceOf 100%", true, `api=${walletRes.body.balance} === chain=${onChainBal}`);

        console.log(`\n=== E2E SUMMARY: ${steps.filter((s) => s.ok).length}/${steps.length} PASSED ===\n`);
    } catch (err) {
        console.error("\nE2E SMOKE TEST FAILED:", err);
        process.exitCode = 1;
    } finally {
        if (server) await new Promise((resolve) => server.close(resolve));
        if (db) await new Promise((resolve) => db.close(() => resolve()));
        if (hhProc && hhProc.pid) {
            try {
                if (process.platform === "win32") {
                    execSync(`taskkill /PID ${hhProc.pid} /T /F`, { stdio: "ignore" });
                } else {
                    hhProc.kill("SIGTERM");
                }
            } catch (_) {}
        }
        for (const f of [tmpDbPath, tmpManifestPath]) {
            if (fs.existsSync(f)) {
                try {
                    fs.unlinkSync(f);
                } catch (_) {}
            }
        }
    }
}

main();
