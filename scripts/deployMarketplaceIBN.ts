import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { ethers } from "ethers";

const require = createRequire(import.meta.url);
const dotenvPath = path.resolve(process.cwd(), "backend/node_modules/dotenv");
const dotenv = require(dotenvPath);

// Load env from ./backend/.env (fallback ./.env) without overriding existing process.env
dotenv.config({ path: "./backend/.env" });
dotenv.config({ path: "./.env" });

const DRY_RUN = process.argv.includes("--dry-run") || process.env.DRY_RUN === "true";
const IBN_ACCOUNT_ID = process.env.IBN_ACCOUNT_ID || "";
const IBN_API_KEY = process.env.IBN_API_KEY || "";
const BASE_URL = (process.env.IBN_API_URL || process.env.IBN_BASE_URL || "https://ibn.ictu.edu.vn").replace(/\/+$/, "");
const CHAIN = process.env.IBN_NETWORK || "production";
const CHAIN_ID = 2025;
const BLOCK_WAIT_MS = 8000;
const MAX_RETRIES = 3;
const DEFAULT_GAS_LIMIT = 4000000;

interface DeployResponse {
  hash: string;
  contractAddress: string;
  nonce?: number;
  chain?: string;
  gasLimit?: string;
  status?: string;
  error?: string;
  message?: string;
  code?: string;
}

interface SendTxResponse {
  hash?: string;
  txHash?: string;
  transactionHash?: string;
  error?: string;
  message?: string;
  code?: string;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function resolveAdminWalletAddress(): Promise<string> {
  if (process.env.IBN_ADMIN_ADDRESS && ethers.isAddress(process.env.IBN_ADMIN_ADDRESS)) {
    return ethers.getAddress(process.env.IBN_ADMIN_ADDRESS);
  }

  const res = await fetch(`${BASE_URL}/api/accounts/${IBN_ACCOUNT_ID}`, {
    method: "GET",
    headers: { "X-API-Key": IBN_API_KEY, Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(
      `Cannot fetch custodial wallet address from GET /api/accounts/${IBN_ACCOUNT_ID} (HTTP ${res.status}). Set IBN_ADMIN_ADDRESS in env if needed.`
    );
  }
  const body = (await res.json()) as Record<string, unknown>;
  const addr = String(
    body.address || body.walletAddress || (body.account as Record<string, unknown> | undefined)?.address || ""
  );
  if (!ethers.isAddress(addr)) {
    throw new Error(`Invalid admin wallet address returned by IBN Gateway: ${addr}`);
  }
  return ethers.getAddress(addr);
}

async function deployContractWithRetry(params: {
  contractName: string;
  bytecode: string;
  abi?: unknown[];
  constructorArgs?: unknown[];
}): Promise<DeployResponse> {
  const { contractName, bytecode, abi, constructorArgs } = params;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    console.log(`\n[Attempt ${attempt}/${MAX_RETRIES}] Deploying ${contractName} via IBN Gateway...`);

    const payload: Record<string, unknown> = {
      accountId: IBN_ACCOUNT_ID,
      chain: CHAIN,
      bytecode,
    };

    if (constructorArgs && constructorArgs.length > 0) {
      payload.abi = abi;
      payload.constructorArgs = constructorArgs;
    }

    if (attempt > 1) {
      payload.gasLimit = DEFAULT_GAS_LIMIT;
      console.log(`   [Fallback] Explicitly setting gasLimit=${DEFAULT_GAS_LIMIT}`);
    }

    try {
      const res = await fetch(`${BASE_URL}/api/contracts/deploy`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-API-Key": IBN_API_KEY,
        },
        body: JSON.stringify(payload),
      });

      const body = (await res.json()) as DeployResponse;

      if (res.status === 202 || res.ok) {
        console.log(`   Deployed ${contractName}: ${body.contractAddress} (tx: ${body.hash})`);
        return body;
      }

      const errorMsg = body.error || body.message || JSON.stringify(body);
      lastError = new Error(`HTTP ${res.status} ${body.code || ""}: ${errorMsg}`);

      const isTransient =
        errorMsg.includes("timeout") ||
        res.status === 502 ||
        res.status === 429 ||
        body.code === "DEPLOY_BROADCAST_FAILED" ||
        body.code === "DEPLOY_SIMULATION_FAILED";

      if (isTransient && attempt < MAX_RETRIES) {
        await sleep(attempt * 4000);
        continue;
      }
      throw lastError;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < MAX_RETRIES) {
        await sleep(attempt * 4000);
      } else {
        throw lastError;
      }
    }
  }

  throw lastError || new Error(`Failed to deploy ${contractName}`);
}

async function sendGatewayTxWithRetry(label: string, to: string, data: string, gasLimit = 300000): Promise<string | null> {
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    console.log(`   [Attempt ${attempt}/${MAX_RETRIES}] ${label}...`);
    const payload: Record<string, unknown> = { to, data, gasLimit };
    if (CHAIN !== "production") payload.chain = CHAIN;

    try {
      const res = await fetch(`${BASE_URL}/api/accounts/${IBN_ACCOUNT_ID}/send-tx`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-API-Key": IBN_API_KEY,
        },
        body: JSON.stringify(payload),
      });
      const body = (await res.json()) as SendTxResponse;

      if (res.ok || res.status === 200 || res.status === 202) {
        const txHash = body.hash || body.txHash || body.transactionHash || null;
        console.log(`   Submitted ${label} (tx: ${txHash})`);
        return txHash;
      }

      lastError = new Error(`HTTP ${res.status} ${body.code || ""}: ${body.error || body.message || JSON.stringify(body)}`);
      if (attempt < MAX_RETRIES) await sleep(attempt * 4000);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < MAX_RETRIES) await sleep(attempt * 4000);
    }
  }

  throw lastError || new Error(`Failed ${label}`);
}

async function main() {
  console.log("==============================================================");
  console.log("DEPLOY DATN ICTU MARKETPLACE TO IBN PRODUCTION VIA GATEWAY");
  console.log("==============================================================");

  const missingVars: string[] = [];
  if (!IBN_ACCOUNT_ID) missingVars.push("IBN_ACCOUNT_ID");
  if (!IBN_API_KEY) missingVars.push("IBN_API_KEY");

  if (missingVars.length > 0) {
    throw new Error(`Missing required environment variables: ${missingVars.join(", ")}`);
  }

  // Load compiled artifacts (Solidity 0.8.28, evmVersion: london)
  const tokenPath = path.join(process.cwd(), "artifacts/contracts/RewardToken.sol/RewardToken.json");
  const managerPath = path.join(process.cwd(), "artifacts/contracts/RewardManager.sol/RewardManager.json");
  const marketplacePath = path.join(process.cwd(), "artifacts/contracts/ICTUMarketplace.sol/ICTUMarketplace.json");

  for (const p of [tokenPath, managerPath, marketplacePath]) {
    if (!fs.existsSync(p)) {
      throw new Error(`Missing compiled artifact: ${p}. Run 'npx hardhat compile' first.`);
    }
  }

  const tokenArtifact = JSON.parse(fs.readFileSync(tokenPath, "utf-8"));
  const managerArtifact = JSON.parse(fs.readFileSync(managerPath, "utf-8"));
  const marketplaceArtifact = JSON.parse(fs.readFileSync(marketplacePath, "utf-8"));

  console.log(`Gateway URL   : ${BASE_URL}`);
  console.log(`Target Chain  : ${CHAIN} (Chain ID: ${CHAIN_ID}, EVM London)`);
  console.log(`Account ID    : ${IBN_ACCOUNT_ID}`);
  console.log(`Artifacts OK  : RewardToken v2 (${tokenArtifact.bytecode.length} chars), RewardManager (${managerArtifact.bytecode.length} chars), ICTUMarketplace (${marketplaceArtifact.bytecode.length} chars)`);
  console.log(`Output Target : deployments/datn-production.json (NEVER modifies deployments/production.json)`);

  if (DRY_RUN) {
    console.log("\n[DRY-RUN] Validation succeeded. No transactions were broadcast to IBN Gateway.");
    return;
  }

  // Resolve custodial admin wallet address for ICTUMarketplace constructor
  const adminAddress = await resolveAdminWalletAddress();
  console.log(`Admin Address : ${adminAddress}`);

  // 1. Deploy RewardToken (v2)
  console.log("\n[1/6] Deploying RewardToken (v2)...");
  const tokenRes = await deployContractWithRetry({
    contractName: "RewardToken",
    bytecode: tokenArtifact.bytecode,
  });
  await sleep(BLOCK_WAIT_MS);

  // 2. Deploy RewardManager(tokenAddress)
  console.log("\n[2/6] Deploying RewardManager...");
  const managerRes = await deployContractWithRetry({
    contractName: "RewardManager",
    bytecode: managerArtifact.bytecode,
    abi: managerArtifact.abi,
    constructorArgs: [tokenRes.contractAddress],
  });
  await sleep(BLOCK_WAIT_MS);

  // 3. Deploy ICTUMarketplace(tokenAddress, adminAddress)
  console.log("\n[3/6] Deploying ICTUMarketplace...");
  const marketRes = await deployContractWithRetry({
    contractName: "ICTUMarketplace",
    bytecode: marketplaceArtifact.bytecode,
    abi: marketplaceArtifact.abi,
    constructorArgs: [tokenRes.contractAddress, adminAddress],
  });
  await sleep(BLOCK_WAIT_MS);

  // 4-6. Configure roles & whitelistedRouter on RewardToken v2
  const tokenIface = new ethers.Interface(tokenArtifact.abi);
  const MINTER_ROLE = ethers.keccak256(ethers.toUtf8Bytes("MINTER_ROLE"));
  const OPERATOR_ROLE = ethers.keccak256(ethers.toUtf8Bytes("OPERATOR_ROLE"));

  console.log("\n[4/6] Granting MINTER_ROLE to RewardManager...");
  const minterTx = await sendGatewayTxWithRetry(
    "grantRole(MINTER_ROLE, RewardManager)",
    tokenRes.contractAddress,
    tokenIface.encodeFunctionData("grantRole", [MINTER_ROLE, managerRes.contractAddress])
  );
  await sleep(BLOCK_WAIT_MS);

  console.log("\n[5/6] Granting OPERATOR_ROLE to ICTUMarketplace...");
  const operatorTx = await sendGatewayTxWithRetry(
    "grantRole(OPERATOR_ROLE, ICTUMarketplace)",
    tokenRes.contractAddress,
    tokenIface.encodeFunctionData("grantRole", [OPERATOR_ROLE, marketRes.contractAddress])
  );
  await sleep(BLOCK_WAIT_MS);

  console.log("\n[6/6] Calling setWhitelistedRouter(ICTUMarketplace, true)...");
  const whitelistTx = await sendGatewayTxWithRetry(
    "setWhitelistedRouter(ICTUMarketplace, true)",
    tokenRes.contractAddress,
    tokenIface.encodeFunctionData("setWhitelistedRouter", [marketRes.contractAddress, true])
  );

  // Save manifest to deployments/datn-production.json (NEVER overwrites NCKH deployments/production.json)
  const outDir = path.join(process.cwd(), "deployments");
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, "datn-production.json");

  const manifest = {
    project: "ICTU Marketplace (DATN)",
    chain: CHAIN,
    chainId: CHAIN_ID,
    gatewayUrl: BASE_URL,
    accountId: IBN_ACCOUNT_ID,
    adminAddress,
    deployedAt: new Date().toISOString(),
    contracts: {
      RewardTokenV2: {
        address: tokenRes.contractAddress,
        txHash: tokenRes.hash,
      },
      RewardManager: {
        address: managerRes.contractAddress,
        txHash: managerRes.hash,
        constructorArgs: [tokenRes.contractAddress],
      },
      ICTUMarketplace: {
        address: marketRes.contractAddress,
        txHash: marketRes.hash,
        constructorArgs: [tokenRes.contractAddress, adminAddress],
      },
    },
    roleSetup: {
      grantMinterTx: minterTx,
      grantOperatorTx: operatorTx,
      setWhitelistedRouterTx: whitelistTx,
    },
  };

  fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n", "utf-8");
  console.log(`\nSaved DATN deployment manifest to: ${outPath}`);
}

main().catch((err) => {
  console.error("\nDEPLOY FAILED:", err.message);
  process.exit(1);
});
