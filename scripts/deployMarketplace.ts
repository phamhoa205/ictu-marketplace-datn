import { network } from "hardhat";
import fs from "fs";
import path from "path";

async function main() {
  console.log("=========================================================");
  console.log("DEPLOYING ICTU MARKETPLACE (DATN) SMART CONTRACTS");
  console.log("=========================================================");

  const { ethers } = await network.create();
  const [deployer] = await ethers.getSigners();
  const net = await ethers.provider.getNetwork();

  console.log("Network chainId :", net.chainId.toString());
  console.log("Deployer address:", deployer.address);
  const balance = await ethers.provider.getBalance(deployer.address);
  console.log("Deployer balance:", ethers.formatEther(balance), "ETH");

  // 1. Deploy RewardToken (v2)
  console.log("\n[1/5] Deploying RewardToken (v2)...");
  const token = await ethers.deployContract("RewardToken");
  await token.waitForDeployment();
  const tokenAddress = await token.getAddress();
  console.log("RewardToken v2 deployed at:", tokenAddress);

  // 2. Deploy RewardManager (pointing to RewardToken v2)
  console.log("\n[2/5] Deploying RewardManager...");
  const manager = await ethers.deployContract("RewardManager", [tokenAddress]);
  await manager.waitForDeployment();
  const managerAddress = await manager.getAddress();
  console.log("RewardManager deployed at:", managerAddress);

  // 3. Deploy ICTUMarketplace (pointing to RewardToken v2)
  console.log("\n[3/5] Deploying ICTUMarketplace...");
  const marketplace = await ethers.deployContract("ICTUMarketplace", [
    tokenAddress,
    deployer.address,
  ]);
  await marketplace.waitForDeployment();
  const marketplaceAddress = await marketplace.getAddress();
  console.log("ICTUMarketplace deployed at:", marketplaceAddress);

  // 4. Configure roles & router whitelist on RewardToken v2
  console.log("\n[4/5] Configuring roles & whitelisted router...");
  const MINTER_ROLE = await token.MINTER_ROLE();
  const OPERATOR_ROLE = await token.OPERATOR_ROLE();

  const txMinter = await token.grantRole(MINTER_ROLE, managerAddress);
  await txMinter.wait();
  console.log("Granted MINTER_ROLE to RewardManager:", managerAddress);

  const txOperator = await token.grantRole(OPERATOR_ROLE, marketplaceAddress);
  await txOperator.wait();
  console.log("Granted OPERATOR_ROLE to ICTUMarketplace:", marketplaceAddress);

  const txWhitelist = await token.setWhitelistedRouter(marketplaceAddress, true);
  await txWhitelist.wait();
  console.log("Whitelisted router ICTUMarketplace:", marketplaceAddress);

  // 5. Save deployment manifest (NEVER overwrites NCKH deployments/production.json)
  const outPath = process.env.DEPLOY_OUTPUT_PATH
    ? path.resolve(process.cwd(), process.env.DEPLOY_OUTPUT_PATH)
    : path.join(process.cwd(), "deployments", "datn-production.json");
  console.log(`\n[5/5] Writing ${outPath}...`);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const deploymentData = {
    project: "ICTU Marketplace (DATN)",
    chainId: Number(net.chainId),
    deployedAt: new Date().toISOString(),
    deployer: deployer.address,
    contracts: {
      RewardTokenV2: tokenAddress,
      RewardManager: managerAddress,
      ICTUMarketplace: marketplaceAddress,
    },
    roles: {
      minter: managerAddress,
      operator: marketplaceAddress,
      whitelistedRouter: marketplaceAddress,
    },
  };

  fs.writeFileSync(outPath, JSON.stringify(deploymentData, null, 2) + "\n");
  console.log("Saved deployment manifest to:", outPath);
  console.log("\n=========================================================");
  console.log("ALL DATN CONTRACTS DEPLOYED & CONFIGURED SUCCESSFULLY");
  console.log("=========================================================");
}

main().catch((error) => {
  console.error("Deployment failed:", error);
  process.exitCode = 1;
});
