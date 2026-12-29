const fs = require("fs");
const path = require("path");

/**
 * Đồng bộ ABI từ thư mục artifacts/contracts/ (Hardhat 3 compile output)
 * sang backend/contracts/ để Backend luôn khớp tuyệt đối với Smart Contracts mới nhất.
 *
 * Chạy từ thư mục gốc: node backend/scripts/sync-abis.js
 * Hoặc từ backend/:     node scripts/sync-abis.js
 */
const rootDir = path.resolve(__dirname, "../..");
const artifactsDir = path.join(rootDir, "artifacts", "contracts");
const targetDir = path.join(rootDir, "backend", "contracts");

const CONTRACTS = [
  { sol: "RewardToken.sol", name: "RewardToken" },
  { sol: "RewardManager.sol", name: "RewardManager" },
  { sol: "ICTUMarketplace.sol", name: "ICTUMarketplace" },
];

fs.mkdirSync(targetDir, { recursive: true });

for (const item of CONTRACTS) {
  const srcPath = path.join(artifactsDir, item.sol, `${item.name}.json`);
  const destPath = path.join(targetDir, `${item.name}.json`);

  if (!fs.existsSync(srcPath)) {
    console.error(`Missing artifact: ${srcPath}. Run 'npx hardhat compile' first.`);
    process.exit(1);
  }

  const artifact = JSON.parse(fs.readFileSync(srcPath, "utf8"));
  const minimal = {
    contractName: artifact.contractName,
    sourceName: artifact.sourceName,
    syncedAt: new Date().toISOString(),
    abi: artifact.abi,
  };

  fs.writeFileSync(destPath, JSON.stringify(minimal, null, 2) + "\n");
  console.log(`Synced ABI: ${srcPath} -> ${destPath}`);
}
