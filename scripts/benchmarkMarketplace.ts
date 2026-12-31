import { network } from "hardhat";
import fs from "node:fs";
import path from "node:path";

interface BenchmarkRow {
  contract: string;
  operation: string;
  status: string;
  gasUsed: string;
  latencyMs: number;
}

async function measureTx(
  contract: string,
  operation: string,
  txPromiseFn: () => Promise<{ wait: () => Promise<{ gasUsed: bigint } | null> }>
): Promise<BenchmarkRow> {
  const start = performance.now();
  const tx = await txPromiseFn();
  const receipt = await tx.wait();
  const latencyMs = Math.round((performance.now() - start) * 100) / 100;
  const gasUsed = receipt ? receipt.gasUsed.toString() : "0";
  return { contract, operation, status: "SUCCESS", gasUsed, latencyMs };
}

async function main() {
  const { ethers } = await network.create();
  const [admin, buyer, seller, dummyRouter] = await ethers.getSigners();
  const useDeployed = process.env.BENCHMARK_USE_DEPLOYED === "true";

  let token: any;
  let manager: any;
  let marketplace: any;

  if (useDeployed) {
    const manifestPath = path.join(process.cwd(), "deployments", "datn-production.json");
    if (!fs.existsSync(manifestPath)) {
      throw new Error(`Missing ${manifestPath}. Deploy contracts first or run without BENCHMARK_USE_DEPLOYED=true.`);
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
    const tokenAddr = manifest.contracts.RewardTokenV2?.address || manifest.contracts.RewardTokenV2;
    const managerAddr = manifest.contracts.RewardManager?.address || manifest.contracts.RewardManager;
    const marketAddr = manifest.contracts.ICTUMarketplace?.address || manifest.contracts.ICTUMarketplace;

    token = await ethers.getContractAt("RewardToken", tokenAddr, admin);
    manager = await ethers.getContractAt("RewardManager", managerAddr, admin);
    marketplace = await ethers.getContractAt("ICTUMarketplace", marketAddr, admin);
  } else {
    token = await ethers.deployContract("RewardToken");
    await token.waitForDeployment();
    const tokenAddr = await token.getAddress();

    manager = await ethers.deployContract("RewardManager", [tokenAddr]);
    await manager.waitForDeployment();
    const managerAddr = await manager.getAddress();

    marketplace = await ethers.deployContract("ICTUMarketplace", [tokenAddr, admin.address]);
    await marketplace.waitForDeployment();
    const marketAddr = await marketplace.getAddress();

    await (await token.grantRole(await token.MINTER_ROLE(), admin.address)).wait();
    await (await token.grantRole(await token.MINTER_ROLE(), managerAddr)).wait();
    await (await token.grantRole(await token.OPERATOR_ROLE(), marketAddr)).wait();
    await (await token.setWhitelistedRouter(marketAddr, true)).wait();
  }

  const rows: BenchmarkRow[] = [];

  // 1. RewardToken v2: mint
  rows.push(
    await measureTx("RewardToken v2", "mint(buyer, 1000)", () =>
      token.connect(admin).mint(buyer.address, 1000n)
    )
  );

  // 2. RewardToken v2: setWhitelistedRouter
  rows.push(
    await measureTx("RewardToken v2", "setWhitelistedRouter(router, true)", () =>
      token.connect(admin).setWhitelistedRouter(dummyRouter.address, true)
    )
  );

  // 3. RewardToken v2: P2P transfer revert check
  {
    const start = performance.now();
    let reverted = false;
    try {
      const tx = await token.connect(buyer).transfer(seller.address, 10n);
      await tx.wait();
    } catch {
      reverted = true;
    }
    const latencyMs = Math.round((performance.now() - start) * 100) / 100;
    rows.push({
      contract: "RewardToken v2",
      operation: "transfer(buyer -> seller) [P2P]",
      status: reverted ? "REVERTED (BLOCKED)" : "UNEXPECTED_SUCCESS",
      gasUsed: "N/A (reverted)",
      latencyMs,
    });
  }

  // 4. RewardManager: issueRewardWithHash
  const eventHash = ethers.keccak256(ethers.toUtf8Bytes("BENCHMARK_EVENT_CHECKIN_001"));
  rows.push(
    await measureTx("RewardManager", "issueRewardWithHash(buyer, 30, hash)", () =>
      manager.connect(admin).issueRewardWithHash(buyer.address, 30n, eventHash)
    )
  );

  // 5. ICTUMarketplace: redeemUtility
  const voucherHash = ethers.keccak256(ethers.toUtf8Bytes("BENCHMARK_VOUCHER_001"));
  rows.push(
    await measureTx("ICTUMarketplace", "redeemUtility(buyer, 1, 50, hash)", () =>
      marketplace.connect(admin).redeemUtility(buyer.address, 1n, 50n, voucherHash)
    )
  );

  // 6. ICTUMarketplace: createEscrowOrder (Order #1 -> confirmDelivery)
  rows.push(
    await measureTx("ICTUMarketplace", "createEscrowOrder(buyer, seller, 101, 100)", () =>
      marketplace.connect(admin).createEscrowOrder(buyer.address, seller.address, 101n, 100n)
    )
  );

  // 7. ICTUMarketplace: confirmDelivery (Order #1)
  rows.push(
    await measureTx("ICTUMarketplace", "confirmDelivery(orderId=1)", () =>
      marketplace.connect(admin).confirmDelivery(1n)
    )
  );

  // Create Order #2 for cancelOrder
  await (await marketplace.connect(admin).createEscrowOrder(buyer.address, seller.address, 102n, 80n)).wait();

  // 8. ICTUMarketplace: cancelOrder (Order #2)
  rows.push(
    await measureTx("ICTUMarketplace", "cancelOrder(orderId=2)", () =>
      marketplace.connect(admin).cancelOrder(2n)
    )
  );

  // Create Order #3 for raiseDispute + resolveDispute
  await (await marketplace.connect(admin).createEscrowOrder(buyer.address, seller.address, 103n, 90n)).wait();

  // 9. ICTUMarketplace: raiseDispute (Order #3)
  rows.push(
    await measureTx("ICTUMarketplace", "raiseDispute(orderId=3)", () =>
      marketplace.connect(admin).raiseDispute(3n)
    )
  );

  // 10. ICTUMarketplace: resolveDispute (Order #3 -> releaseToSeller=true)
  rows.push(
    await measureTx("ICTUMarketplace", "resolveDispute(orderId=3, true)", () =>
      marketplace.connect(admin).resolveDispute(3n, true)
    )
  );

  console.log("\n### Bảng đo Gas & Độ trễ Xác nhận (ICTU Marketplace - EVM London)\n");
  console.log("| Hợp đồng | Hàm nghiệp vụ | Trạng thái | Gas tiêu thụ | Độ trễ (ms) |");
  console.log("| :--- | :--- | :---: | :---: | :---: |");
  for (const r of rows) {
    console.log(`| ${r.contract} | \`${r.operation}\` | ${r.status} | ${r.gasUsed} | ${r.latencyMs} |`);
  }

  console.log("\n### JSON Summary");
  console.log(JSON.stringify({ mode: useDeployed ? "deployed" : "hardhat-local", measuredAt: new Date().toISOString(), results: rows }, null, 2));
}

main().catch((err) => {
  console.error("Benchmark failed:", err);
  process.exitCode = 1;
});
