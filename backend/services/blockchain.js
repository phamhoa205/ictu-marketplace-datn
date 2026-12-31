const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
require("dotenv").config();
const { ethers } = require("ethers");
const db = require("../database/database");

// Contract ABIs (synced from artifacts/contracts/ via backend/scripts/sync-abis.js)
const RewardToken = require("../contracts/RewardToken.json");
const RewardManager = require("../contracts/RewardManager.json");
const ICTUMarketplace = require("../contracts/ICTUMarketplace.json");

const tokenInterface = new ethers.Interface(RewardToken.abi);
const managerInterface = new ethers.Interface(RewardManager.abi);
const marketplaceInterface = new ethers.Interface(ICTUMarketplace.abi);

// Dynamic config getters (no hardcoded NCKH addresses or Hardhat #0 private key)
function getConfig() {
    const ibnBaseUrl = process.env.IBN_API_URL || process.env.IBN_BASE_URL || "https://ibn.ictu.edu.vn";
    const ibnAccountId = process.env.IBN_ACCOUNT_ID || "";
    const ibnApiKey = process.env.IBN_API_KEY || "";

    const rawChainMode = (process.env.CHAIN_MODE || "").trim().toLowerCase();
    let chainMode = rawChainMode;
    if (chainMode !== "gateway" && chainMode !== "rpc") {
        chainMode = ibnAccountId && ibnApiKey ? "gateway" : "rpc";
    }

    return {
        chainMode,
        isIbnGatewayMode: chainMode === "gateway",
        ibnBaseUrl,
        ibnAccountId,
        ibnApiKey,
        rpcUrl: process.env.RPC_URL || "http://127.0.0.1:8545",
        operatorPrivateKey: process.env.OPERATOR_PRIVATE_KEY || process.env.ADMIN_PRIVATE_KEY || "",
        rewardTokenAddress: process.env.REWARD_TOKEN_V2_ADDRESS || process.env.REWARD_TOKEN_ADDRESS || "",
        rewardManagerAddress: process.env.REWARD_MANAGER_ADDRESS || "",
        marketplaceAddress: process.env.MARKETPLACE_ADDRESS || ""
    };
}

let cachedRpcKey = "";
let cachedRpcBundle = null;

function getRpcBundle() {
    const cfg = getConfig();
    if (cfg.isIbnGatewayMode) return null;

    const cacheKey = `${cfg.rpcUrl}|${cfg.operatorPrivateKey}|${cfg.rewardTokenAddress}|${cfg.rewardManagerAddress}|${cfg.marketplaceAddress}`;
    if (cachedRpcBundle && cachedRpcKey === cacheKey) {
        return cachedRpcBundle;
    }

    if (!cfg.rpcUrl || !cfg.operatorPrivateKey) {
        return null;
    }

    const provider = new ethers.JsonRpcProvider(cfg.rpcUrl, undefined, { cacheTimeout: -1 });
    const wallet = new ethers.Wallet(cfg.operatorPrivateKey, provider);

    const rawTokenContract = cfg.rewardTokenAddress
        ? new ethers.Contract(cfg.rewardTokenAddress, RewardToken.abi, wallet)
        : null;
    const rawManagerContract = cfg.rewardManagerAddress
        ? new ethers.Contract(cfg.rewardManagerAddress, RewardManager.abi, wallet)
        : null;
    const rawMarketplaceContract = cfg.marketplaceAddress
        ? new ethers.Contract(cfg.marketplaceAddress, ICTUMarketplace.abi, wallet)
        : null;

    cachedRpcKey = cacheKey;
    cachedRpcBundle = {
        provider,
        wallet,
        rawTokenContract,
        rawManagerContract,
        rawMarketplaceContract
    };
    return cachedRpcBundle;
}

// Optional test/runtime override hook (used only in isolated tests)
let mockAdapter = null;
function setBlockchainAdapter(adapter) {
    mockAdapter = adapter || null;
}

async function sendIbnTx(to, data, gasLimit = 350000) {
    const cfg = getConfig();
    if (!cfg.ibnAccountId || !cfg.ibnApiKey) {
        throw new Error("Missing IBN_ACCOUNT_ID or IBN_API_KEY in environment");
    }
    if (!to) {
        throw new Error("Target smart contract address is not configured");
    }

    const response = await fetch(`${cfg.ibnBaseUrl}/api/accounts/${cfg.ibnAccountId}/send-tx`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "X-API-Key": cfg.ibnApiKey
        },
        body: JSON.stringify({ to, data, gasLimit })
    });

    const body = await response.json();

    if (!response.ok && response.status !== 200 && response.status !== 202) {
        throw new Error(
            `IBN Gateway send-tx failed (HTTP ${response.status} ${body.code || ""}): ${
                body.error || body.message || JSON.stringify(body)
            }`
        );
    }

    const txHash = body.hash || body.txHash || body.transactionHash;
    const logs = Array.isArray(body.logs) ? body.logs : [];

    return {
        hash: txHash,
        wait: async () => {
            if (logs.length > 0) {
                return {
                    blockNumber: body.blockNumber || 1,
                    gasUsed: body.gasUsed ? BigInt(body.gasUsed) : BigInt(100000),
                    transactionHash: txHash,
                    hash: txHash,
                    logs
                };
            }
            // IBN Gateway returns HTTP 202 before mining; poll briefly for receipt/logs
            const polled = await pollIbnTxReceipt(txHash);
            return {
                blockNumber: (polled && polled.blockNumber) || body.blockNumber || 1,
                gasUsed: polled && polled.gasUsed ? BigInt(polled.gasUsed) : BigInt(100000),
                transactionHash: txHash,
                hash: txHash,
                logs: (polled && Array.isArray(polled.logs) ? polled.logs : logs)
            };
        }
    };
}

async function pollIbnTxReceipt(txHash, maxAttempts = 6, delayMs = 2000) {
    if (!txHash) return null;
    const cfg = getConfig();
    if (!cfg.isIbnGatewayMode) return null;

    for (let i = 0; i < maxAttempts; i++) {
        try {
            const res = await fetch(`${cfg.ibnBaseUrl}/api/transactions/${txHash}`, {
                method: "GET",
                headers: { "X-API-Key": cfg.ibnApiKey, Accept: "application/json" }
            });
            if (res.ok) {
                const data = await res.json();
                const receipt = data.receipt || data.transaction || data;
                if (receipt && (Array.isArray(receipt.logs) && receipt.logs.length > 0 || receipt.blockNumber)) {
                    return receipt;
                }
            }
        } catch (_) {
            // ignore transient poll error
        }
        await new Promise((r) => setTimeout(r, delayMs));
    }
    return null;
}

async function callIbnContractRead(contractName, contractAddress, method, args = []) {
    const cfg = getConfig();
    const res = await fetch(`${cfg.ibnBaseUrl}/api/contracts/${contractName}/call`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "X-API-Key": cfg.ibnApiKey
        },
        body: JSON.stringify({
            address: contractAddress || undefined,
            contractAddress: contractAddress || undefined,
            method,
            args
        })
    });
    if (!res.ok) {
        throw new Error(`IBN Gateway call ${contractName}.${method} failed (HTTP ${res.status})`);
    }
    return res.json();
}

function parseRewardAmount(rawAmount) {
    if (rawAmount === null || rawAmount === undefined) return 0;
    try {
        const rawBig = BigInt(rawAmount.toString());
        if (rawBig >= BigInt(10 ** 14)) {
            const formatted = ethers.formatUnits(rawBig, 18);
            return Math.round(Number(formatted));
        }
        return Number(rawBig);
    } catch (_) {
        return Number(rawAmount) || 0;
    }
}

function extractOrderIdFromReceipt(receipt) {
    if (!receipt || !Array.isArray(receipt.logs)) return null;
    for (const log of receipt.logs) {
        try {
            const parsed = marketplaceInterface.parseLog(log);
            if (parsed && parsed.name === "OrderCreated") {
                return Number(parsed.args.orderId ?? parsed.args[0]);
            }
        } catch (_) {
            // Log from another contract
        }
    }
    return null;
}

async function getStudentBalance(studentAddress) {
    if (mockAdapter && typeof mockAdapter.balanceOf === "function") {
        return BigInt(await mockAdapter.balanceOf(studentAddress));
    }

    const cleanAddress = ethers.getAddress(studentAddress.trim().toLowerCase());
    const cfg = getConfig();

    if (cfg.isIbnGatewayMode) {
        try {
            const data = await callIbnContractRead("RewardToken", cfg.rewardTokenAddress, "balanceOf", [
                cleanAddress
            ]);
            if (data && data.result !== undefined) {
                return BigInt(parseRewardAmount(data.result));
            }
        } catch (_) {
            // fallback below
        }
    } else {
        const rpc = getRpcBundle();
        if (rpc && rpc.rawTokenContract) {
            const bal = await rpc.rawTokenContract.balanceOf(cleanAddress);
            return BigInt(parseRewardAmount(bal));
        }
    }

    // Fallback: sum from local rewards table when chain read is unavailable
    return new Promise((resolve) => {
        db.get(
            `SELECT COALESCE(SUM(amount), 0) AS totalBalance FROM rewards WHERE LOWER(student) = LOWER(?)`,
            [cleanAddress],
            (err, row) => {
                if (err || !row) return resolve(BigInt(0));
                resolve(BigInt(row.totalBalance || 0));
            }
        );
    });
}

// ========================================================
// Smart Contract Adapters
// ========================================================

const tokenContract = {
    balanceOf: async (studentWallet) => getStudentBalance(studentWallet),
    name: async () => "ICTU Reward Token",
    symbol: async () => "ICTU",

    mint: async (studentWallet, amount) => {
        if (mockAdapter && mockAdapter.mint) return mockAdapter.mint(studentWallet, amount);
        const cfg = getConfig();
        if (cfg.isIbnGatewayMode) {
            const data = tokenInterface.encodeFunctionData("mint", [studentWallet, amount]);
            return sendIbnTx(cfg.rewardTokenAddress, data, 300000);
        }
        const rpc = getRpcBundle();
        if (rpc && rpc.rawTokenContract) return rpc.rawTokenContract.mint(studentWallet, amount);
        throw new Error("Blockchain connection not configured for RewardToken.mint");
    },

    grantRole: async (role, account) => {
        if (mockAdapter && mockAdapter.grantRole) return mockAdapter.grantRole(role, account);
        const cfg = getConfig();
        if (cfg.isIbnGatewayMode) {
            const data = tokenInterface.encodeFunctionData("grantRole", [role, account]);
            return sendIbnTx(cfg.rewardTokenAddress, data, 300000);
        }
        const rpc = getRpcBundle();
        if (rpc && rpc.rawTokenContract) return rpc.rawTokenContract.grantRole(role, account);
        throw new Error("Blockchain connection not configured for RewardToken.grantRole");
    },

    whitelistedRouters: async (routerAddress) => {
        if (mockAdapter && mockAdapter.whitelistedRouters) {
            return mockAdapter.whitelistedRouters(routerAddress);
        }
        const cfg = getConfig();
        if (cfg.isIbnGatewayMode) {
            const res = await fetch(`${cfg.ibnBaseUrl}/api/contracts/RewardToken/call`, {
                method: "POST",
                headers: { "Content-Type": "application/json", "X-API-Key": cfg.ibnApiKey },
                body: JSON.stringify({ method: "whitelistedRouters", args: [routerAddress] })
            });
            if (!res.ok) throw new Error(`IBN call whitelistedRouters failed (HTTP ${res.status})`);
            const data = await res.json();
            return Boolean(data.result);
        }
        const rpc = getRpcBundle();
        if (rpc && rpc.rawTokenContract) return Boolean(await rpc.rawTokenContract.whitelistedRouters(routerAddress));
        throw new Error("Blockchain connection not configured for RewardToken.whitelistedRouters");
    },

    setWhitelistedRouter: async (routerAddress, allowed) => {
        if (mockAdapter && mockAdapter.setWhitelistedRouter) {
            return mockAdapter.setWhitelistedRouter(routerAddress, allowed);
        }
        const cfg = getConfig();
        if (cfg.isIbnGatewayMode) {
            const data = tokenInterface.encodeFunctionData("setWhitelistedRouter", [routerAddress, allowed]);
            return sendIbnTx(cfg.rewardTokenAddress, data, 300000);
        }
        const rpc = getRpcBundle();
        if (rpc && rpc.rawTokenContract) return rpc.rawTokenContract.setWhitelistedRouter(routerAddress, allowed);
        throw new Error("Blockchain connection not configured for RewardToken.setWhitelistedRouter");
    }
};

const managerContract = {
    issueReward: async (studentWallet, amount, reason) => {
        if (mockAdapter && mockAdapter.issueReward) return mockAdapter.issueReward(studentWallet, amount, reason);
        const cfg = getConfig();
        if (cfg.isIbnGatewayMode) {
            const data = managerInterface.encodeFunctionData("issueReward", [studentWallet, amount, reason]);
            return sendIbnTx(cfg.rewardManagerAddress, data, 350000);
        }
        const rpc = getRpcBundle();
        if (rpc && rpc.rawManagerContract) return rpc.rawManagerContract.issueReward(studentWallet, amount, reason);
        throw new Error("Blockchain connection not configured for RewardManager.issueReward");
    },

    issueRewardWithHash: async (studentWallet, amount, reasonHash) => {
        if (mockAdapter && mockAdapter.issueRewardWithHash) {
            return mockAdapter.issueRewardWithHash(studentWallet, amount, reasonHash);
        }
        const cfg = getConfig();
        if (cfg.isIbnGatewayMode) {
            const data = managerInterface.encodeFunctionData("issueRewardWithHash", [
                studentWallet,
                amount,
                reasonHash
            ]);
            return sendIbnTx(cfg.rewardManagerAddress, data, 350000);
        }
        const rpc = getRpcBundle();
        if (rpc && rpc.rawManagerContract) {
            return rpc.rawManagerContract.issueRewardWithHash(studentWallet, amount, reasonHash);
        }
        throw new Error("Blockchain connection not configured for RewardManager.issueRewardWithHash");
    },

    approveProposal: async (proposalId) => {
        if (mockAdapter && mockAdapter.approveProposal) return mockAdapter.approveProposal(proposalId);
        const cfg = getConfig();
        if (cfg.isIbnGatewayMode) {
            const data = managerInterface.encodeFunctionData("approveProposal", [proposalId]);
            return sendIbnTx(cfg.rewardManagerAddress, data, 350000);
        }
        const rpc = getRpcBundle();
        if (rpc && rpc.rawManagerContract) return rpc.rawManagerContract.approveProposal(proposalId);
        throw new Error("Blockchain connection not configured for RewardManager.approveProposal");
    },

    createProposal: async (studentWallet, amount, reason) => {
        if (mockAdapter && mockAdapter.createProposal) return mockAdapter.createProposal(studentWallet, amount, reason);
        const cfg = getConfig();
        if (cfg.isIbnGatewayMode) {
            const data = managerInterface.encodeFunctionData("createProposal", [studentWallet, amount, reason]);
            return sendIbnTx(cfg.rewardManagerAddress, data, 350000);
        }
        const rpc = getRpcBundle();
        if (rpc && rpc.rawManagerContract) return rpc.rawManagerContract.createProposal(studentWallet, amount, reason);
        throw new Error("Blockchain connection not configured for RewardManager.createProposal");
    },

    batchIssueReward: async (students, amounts, evidenceHash) => {
        if (mockAdapter && mockAdapter.batchIssueReward) {
            return mockAdapter.batchIssueReward(students, amounts, evidenceHash);
        }
        const cfg = getConfig();
        if (cfg.isIbnGatewayMode) {
            const data = managerInterface.encodeFunctionData("batchIssueReward", [students, amounts, evidenceHash]);
            return sendIbnTx(cfg.rewardManagerAddress, data, 1000000);
        }
        const rpc = getRpcBundle();
        if (rpc && rpc.rawManagerContract) {
            return rpc.rawManagerContract.batchIssueReward(students, amounts, evidenceHash);
        }
        throw new Error("Blockchain connection not configured for RewardManager.batchIssueReward");
    }
};

const marketplaceContract = {
    redeemUtility: async (studentWallet, utilityId, amount, redemptionHash) => {
        if (mockAdapter && mockAdapter.redeemUtility) {
            return mockAdapter.redeemUtility(studentWallet, utilityId, amount, redemptionHash);
        }
        const cfg = getConfig();
        if (cfg.isIbnGatewayMode) {
            const data = marketplaceInterface.encodeFunctionData("redeemUtility", [
                studentWallet,
                utilityId,
                amount,
                redemptionHash
            ]);
            return sendIbnTx(cfg.marketplaceAddress, data, 350000);
        }
        const rpc = getRpcBundle();
        if (rpc && rpc.rawMarketplaceContract) {
            return rpc.rawMarketplaceContract.redeemUtility(studentWallet, utilityId, amount, redemptionHash);
        }
        throw new Error("Blockchain connection not configured for ICTUMarketplace.redeemUtility");
    },

    createEscrowOrder: async (buyerWallet, sellerWallet, itemId, amount) => {
        if (mockAdapter && mockAdapter.createEscrowOrder) {
            return mockAdapter.createEscrowOrder(buyerWallet, sellerWallet, itemId, amount);
        }
        const cfg = getConfig();
        let tx;
        if (cfg.isIbnGatewayMode) {
            const data = marketplaceInterface.encodeFunctionData("createEscrowOrder", [
                buyerWallet,
                sellerWallet,
                itemId,
                amount
            ]);
            tx = await sendIbnTx(cfg.marketplaceAddress, data, 400000);
        } else {
            const rpc = getRpcBundle();
            if (!rpc || !rpc.rawMarketplaceContract) {
                throw new Error("Blockchain connection not configured for ICTUMarketplace.createEscrowOrder");
            }
            tx = await rpc.rawMarketplaceContract.createEscrowOrder(buyerWallet, sellerWallet, itemId, amount);
        }

        const receipt = await tx.wait();
        let onchainOrderId = extractOrderIdFromReceipt(receipt);

        // Fallback for IBN Gateway HTTP 202 when receipt logs are not returned synchronously:
        // read nextOrderId() from ICTUMarketplace and compute (nextOrderId - 1)
        if (!onchainOrderId && cfg.isIbnGatewayMode) {
            try {
                const nextRes = await callIbnContractRead(
                    "ICTUMarketplace",
                    cfg.marketplaceAddress,
                    "nextOrderId",
                    []
                );
                if (nextRes && nextRes.result !== undefined) {
                    const nextVal = Number(BigInt(nextRes.result.toString()));
                    if (nextVal > 1) onchainOrderId = nextVal - 1;
                }
            } catch (_) {
                // leave null so caller triggers safe rollback
            }
        }

        return {
            hash: tx.hash,
            onchainOrderId,
            receipt
        };
    },

    confirmDelivery: async (onchainOrderId) => {
        if (mockAdapter && mockAdapter.confirmDelivery) return mockAdapter.confirmDelivery(onchainOrderId);
        const cfg = getConfig();
        if (cfg.isIbnGatewayMode) {
            const data = marketplaceInterface.encodeFunctionData("confirmDelivery", [onchainOrderId]);
            return sendIbnTx(cfg.marketplaceAddress, data, 350000);
        }
        const rpc = getRpcBundle();
        if (rpc && rpc.rawMarketplaceContract) return rpc.rawMarketplaceContract.confirmDelivery(onchainOrderId);
        throw new Error("Blockchain connection not configured for ICTUMarketplace.confirmDelivery");
    },

    cancelOrder: async (onchainOrderId) => {
        if (mockAdapter && mockAdapter.cancelOrder) return mockAdapter.cancelOrder(onchainOrderId);
        const cfg = getConfig();
        if (cfg.isIbnGatewayMode) {
            const data = marketplaceInterface.encodeFunctionData("cancelOrder", [onchainOrderId]);
            return sendIbnTx(cfg.marketplaceAddress, data, 350000);
        }
        const rpc = getRpcBundle();
        if (rpc && rpc.rawMarketplaceContract) return rpc.rawMarketplaceContract.cancelOrder(onchainOrderId);
        throw new Error("Blockchain connection not configured for ICTUMarketplace.cancelOrder");
    },

    raiseDispute: async (onchainOrderId) => {
        if (mockAdapter && mockAdapter.raiseDispute) return mockAdapter.raiseDispute(onchainOrderId);
        const cfg = getConfig();
        if (cfg.isIbnGatewayMode) {
            const data = marketplaceInterface.encodeFunctionData("raiseDispute", [onchainOrderId]);
            return sendIbnTx(cfg.marketplaceAddress, data, 300000);
        }
        const rpc = getRpcBundle();
        if (rpc && rpc.rawMarketplaceContract) return rpc.rawMarketplaceContract.raiseDispute(onchainOrderId);
        throw new Error("Blockchain connection not configured for ICTUMarketplace.raiseDispute");
    },

    resolveDispute: async (onchainOrderId, releaseToSeller) => {
        if (mockAdapter && mockAdapter.resolveDispute) {
            return mockAdapter.resolveDispute(onchainOrderId, releaseToSeller);
        }
        const cfg = getConfig();
        if (cfg.isIbnGatewayMode) {
            const data = marketplaceInterface.encodeFunctionData("resolveDispute", [onchainOrderId, releaseToSeller]);
            return sendIbnTx(cfg.marketplaceAddress, data, 350000);
        }
        const rpc = getRpcBundle();
        if (rpc && rpc.rawMarketplaceContract) {
            return rpc.rawMarketplaceContract.resolveDispute(onchainOrderId, releaseToSeller);
        }
        throw new Error("Blockchain connection not configured for ICTUMarketplace.resolveDispute");
    },

    refundOrder: async (onchainOrderId) => {
        if (mockAdapter && mockAdapter.refundOrder) return mockAdapter.refundOrder(onchainOrderId);
        const cfg = getConfig();
        if (cfg.isIbnGatewayMode) {
            const data = marketplaceInterface.encodeFunctionData("refundOrder", [onchainOrderId]);
            return sendIbnTx(cfg.marketplaceAddress, data, 350000);
        }
        const rpc = getRpcBundle();
        if (rpc && rpc.rawMarketplaceContract) return rpc.rawMarketplaceContract.refundOrder(onchainOrderId);
        throw new Error("Blockchain connection not configured for ICTUMarketplace.refundOrder");
    },

    isOrderTimedOut: async (onchainOrderId) => {
        if (mockAdapter && mockAdapter.isOrderTimedOut) return mockAdapter.isOrderTimedOut(onchainOrderId);
        const cfg = getConfig();
        if (cfg.isIbnGatewayMode) {
            const res = await fetch(`${cfg.ibnBaseUrl}/api/contracts/ICTUMarketplace/call`, {
                method: "POST",
                headers: { "Content-Type": "application/json", "X-API-Key": cfg.ibnApiKey },
                body: JSON.stringify({ method: "isOrderTimedOut", args: [onchainOrderId] })
            });
            if (!res.ok) return false;
            const data = await res.json();
            return Boolean(data.result);
        }
        const rpc = getRpcBundle();
        if (rpc && rpc.rawMarketplaceContract) {
            return Boolean(await rpc.rawMarketplaceContract.isOrderTimedOut(onchainOrderId));
        }
        return false;
    },

    getOrder: async (onchainOrderId) => {
        if (mockAdapter && mockAdapter.getOrder) return mockAdapter.getOrder(onchainOrderId);
        const cfg = getConfig();
        if (cfg.isIbnGatewayMode) {
            const res = await fetch(`${cfg.ibnBaseUrl}/api/contracts/ICTUMarketplace/call`, {
                method: "POST",
                headers: { "Content-Type": "application/json", "X-API-Key": cfg.ibnApiKey },
                body: JSON.stringify({ method: "getOrder", args: [onchainOrderId] })
            });
            if (!res.ok) throw new Error(`IBN call getOrder failed (HTTP ${res.status})`);
            const data = await res.json();
            return data.result;
        }
        const rpc = getRpcBundle();
        if (rpc && rpc.rawMarketplaceContract) return rpc.rawMarketplaceContract.getOrder(onchainOrderId);
        throw new Error("Blockchain connection not configured for ICTUMarketplace.getOrder");
    }
};

async function checkConnection() {
    const cfg = getConfig();
    if (cfg.isIbnGatewayMode) {
        let gatewayOnline = false;
        try {
            const ping = await fetch(`${cfg.ibnBaseUrl}/api/dashboard/stats`, {
                headers: { "X-API-Key": cfg.ibnApiKey }
            });
            gatewayOnline = ping.ok;
        } catch (_) {
            gatewayOnline = false;
        }
        return {
            connected: gatewayOnline,
            mode: "IBN_GATEWAY",
            network: process.env.IBN_NETWORK || "production",
            chainId: "2025",
            gatewayUrl: cfg.ibnBaseUrl,
            accountId: cfg.ibnAccountId,
            tokenAddress: cfg.rewardTokenAddress,
            managerAddress: cfg.rewardManagerAddress,
            marketplaceAddress: cfg.marketplaceAddress
        };
    }

    const rpc = getRpcBundle();
    if (rpc && rpc.provider) {
        try {
            const net = await rpc.provider.getNetwork();
            const blockNumber = await rpc.provider.getBlockNumber();
            return {
                connected: true,
                mode: "LOCAL_RPC",
                chainId: net.chainId.toString(),
                blockNumber,
                operatorAddress: rpc.wallet ? rpc.wallet.address : null,
                tokenAddress: cfg.rewardTokenAddress,
                managerAddress: cfg.rewardManagerAddress,
                marketplaceAddress: cfg.marketplaceAddress
            };
        } catch (error) {
            return { connected: false, mode: "LOCAL_RPC", error: error.message };
        }
    }

    return {
        connected: false,
        mode: "DISCONNECTED",
        tokenAddress: cfg.rewardTokenAddress,
        managerAddress: cfg.rewardManagerAddress,
        marketplaceAddress: cfg.marketplaceAddress
    };
}

async function syncTransactionsFromIBN() {
    const cfg = getConfig();
    if (!cfg.isIbnGatewayMode || !cfg.rewardManagerAddress) {
        return { success: false, syncedCount: 0, reason: "NOT_IN_GATEWAY_MODE" };
    }
    try {
        const endpoint = `${cfg.ibnBaseUrl}/api/accounts/${cfg.ibnAccountId}/transactions?limit=200`;
        const response = await fetch(endpoint, {
            method: "GET",
            headers: { "X-API-Key": cfg.ibnApiKey, Accept: "application/json" }
        });
        if (!response.ok) {
            return { success: false, syncedCount: 0, error: `HTTP ${response.status}` };
        }
        const body = await response.json();
        const txList = Array.isArray(body)
            ? body
            : body.transactions || body.data || body.items || [];
        return { success: true, syncedCount: txList.length };
    } catch (error) {
        return { success: false, syncedCount: 0, error: error.message };
    }
}

module.exports = {
    getConfig,
    tokenContract,
    managerContract,
    marketplaceContract,
    checkConnection,
    parseRewardAmount,
    syncTransactionsFromIBN,
    setBlockchainAdapter,
    get rewardTokenAddress() {
        return getConfig().rewardTokenAddress;
    },
    get rewardManagerAddress() {
        return getConfig().rewardManagerAddress;
    },
    get marketplaceAddress() {
        return getConfig().marketplaceAddress;
    },
    get isIbnGatewayMode() {
        return getConfig().isIbnGatewayMode;
    }
};
