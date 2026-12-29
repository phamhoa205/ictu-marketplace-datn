import { expect } from "chai";
import { network } from "hardhat";

const { ethers, networkHelpers } = await network.create();

const HOURS_72 = 72 * 60 * 60;

// Enum OrderStatus { NONE=0, LOCKED=1, COMPLETED=2, REFUNDED=3, DISPUTED=4 }
const OrderStatus = {
  NONE: 0n,
  LOCKED: 1n,
  COMPLETED: 2n,
  REFUNDED: 3n,
  DISPUTED: 4n,
};

describe("ICTUMarketplace", function () {

  async function deployMarketplaceFixture() {
    const [admin, operator, buyer, seller, stranger] = await ethers.getSigners();

    const token = await ethers.deployContract("RewardToken");
    await token.waitForDeployment();

    const marketplace = await ethers.deployContract("ICTUMarketplace", [
      await token.getAddress(),
      admin.address,
    ]);
    await marketplace.waitForDeployment();

    const MINTER_ROLE = await token.MINTER_ROLE();
    const TOKEN_OPERATOR_ROLE = await token.OPERATOR_ROLE();
    const MP_OPERATOR_ROLE = await marketplace.OPERATOR_ROLE();

    // Wire roles & router whitelist
    await token.connect(admin).grantRole(MINTER_ROLE, admin.address);
    await token.connect(admin).grantRole(TOKEN_OPERATOR_ROLE, await marketplace.getAddress());
    await token.connect(admin).setWhitelistedRouter(await marketplace.getAddress(), true);

    // Grant separate operator account on marketplace for RBAC testing
    await marketplace.connect(admin).grantRole(MP_OPERATOR_ROLE, operator.address);

    // Fund buyer with 500 ICTU tokens
    await token.connect(admin).mint(buyer.address, 500n);

    return {
      token,
      marketplace,
      admin,
      operator,
      buyer,
      seller,
      stranger,
      MP_OPERATOR_ROLE,
    };
  }

  // =========================================================
  // DEPLOYMENT
  // =========================================================

  it("[MP-01] Deploys with correct roles, token address, timeout, and rejects zero addresses", async function () {
    const { token, marketplace, admin } =
      await networkHelpers.loadFixture(deployMarketplaceFixture);

    expect(await marketplace.rewardToken()).to.equal(await token.getAddress());
    expect(await marketplace.ESCROW_TIMEOUT()).to.equal(BigInt(HOURS_72));
    expect(await marketplace.nextOrderId()).to.equal(1n);
    expect(await marketplace.hasRole(ethers.ZeroHash, admin.address)).to.equal(true);
    expect(await marketplace.hasRole(await marketplace.OPERATOR_ROLE(), admin.address)).to.equal(true);

    await expect(
      ethers.deployContract("ICTUMarketplace", [ethers.ZeroAddress, admin.address])
    ).to.be.revertedWith("ICTU_Marketplace: Invalid token address");

    await expect(
      ethers.deployContract("ICTUMarketplace", [await token.getAddress(), ethers.ZeroAddress])
    ).to.be.revertedWith("ICTU_Marketplace: Invalid admin address");
  });

  // =========================================================
  // UTILITY REDEMPTION
  // =========================================================

  it("[MP-02] redeemUtility burns student tokens, marks usedRedemptions, and emits UtilityRedeemed", async function () {
    const { token, marketplace, operator, buyer } =
      await networkHelpers.loadFixture(deployMarketplaceFixture);

    const redemptionHash = ethers.keccak256(ethers.toUtf8Bytes("VOUCHER-2026-001"));

    await expect(
      marketplace.connect(operator).redeemUtility(buyer.address, 10n, 120n, redemptionHash)
    )
      .to.emit(marketplace, "UtilityRedeemed")
      .withArgs(buyer.address, 10n, 120n, redemptionHash);

    expect(await token.balanceOf(buyer.address)).to.equal(380n);
    expect(await token.totalSupply()).to.equal(380n);
    expect(await marketplace.usedRedemptions(redemptionHash)).to.equal(true);
  });

  it("[MP-03] redeemUtility reverts on duplicate redemptionHash and invalid inputs", async function () {
    const { marketplace, operator, buyer } =
      await networkHelpers.loadFixture(deployMarketplaceFixture);

    const redemptionHash = ethers.keccak256(ethers.toUtf8Bytes("VOUCHER-DUP-001"));

    await marketplace.connect(operator).redeemUtility(buyer.address, 1n, 50n, redemptionHash);

    await expect(
      marketplace.connect(operator).redeemUtility(buyer.address, 1n, 50n, redemptionHash)
    ).to.be.revertedWith("ICTU_Marketplace: Redemption already used");

    await expect(
      marketplace.connect(operator).redeemUtility(ethers.ZeroAddress, 1n, 50n, ethers.keccak256(ethers.toUtf8Bytes("V2")))
    ).to.be.revertedWith("ICTU_Marketplace: Invalid student");

    await expect(
      marketplace.connect(operator).redeemUtility(buyer.address, 1n, 0n, ethers.keccak256(ethers.toUtf8Bytes("V3")))
    ).to.be.revertedWith("ICTU_Marketplace: Invalid amount");

    await expect(
      marketplace.connect(operator).redeemUtility(buyer.address, 1n, 50n, ethers.ZeroHash)
    ).to.be.revertedWith("ICTU_Marketplace: Invalid redemption hash");
  });

  it("[MP-04] redeemUtility reverts when student has insufficient balance", async function () {
    const { token, marketplace, operator, buyer } =
      await networkHelpers.loadFixture(deployMarketplaceFixture);

    const redemptionHash = ethers.keccak256(ethers.toUtf8Bytes("VOUCHER-OVERFLOW"));

    await expect(
      marketplace.connect(operator).redeemUtility(buyer.address, 2n, 600n, redemptionHash)
    ).to.be.revertedWithCustomError(token, "ERC20InsufficientBalance");

    // Atomic revert: redemptionHash must remain unused
    expect(await marketplace.usedRedemptions(redemptionHash)).to.equal(false);
  });

  it("[MP-05] redeemUtility reverts when called by account without OPERATOR_ROLE", async function () {
    const { marketplace, buyer, stranger, MP_OPERATOR_ROLE } =
      await networkHelpers.loadFixture(deployMarketplaceFixture);

    const redemptionHash = ethers.keccak256(ethers.toUtf8Bytes("VOUCHER-UNAUTH"));

    await expect(
      marketplace.connect(stranger).redeemUtility(buyer.address, 1n, 20n, redemptionHash)
    )
      .to.be.revertedWithCustomError(marketplace, "AccessControlUnauthorizedAccount")
      .withArgs(stranger.address, MP_OPERATOR_ROLE);
  });

  // =========================================================
  // ESCROW CREATION
  // =========================================================

  it("[MP-06] createEscrowOrder locks buyer tokens into marketplace and records LOCKED state", async function () {
    const { token, marketplace, operator, buyer, seller } =
      await networkHelpers.loadFixture(deployMarketplaceFixture);

    await expect(
      marketplace.connect(operator).createEscrowOrder(buyer.address, seller.address, 101n, 200n)
    )
      .to.emit(marketplace, "OrderCreated")
      .withArgs(1n, buyer.address, seller.address, 101n, 200n);

    expect(await token.balanceOf(buyer.address)).to.equal(300n);
    expect(await token.balanceOf(await marketplace.getAddress())).to.equal(200n);
    expect(await token.balanceOf(seller.address)).to.equal(0n);

    const order = await marketplace.getOrder(1n);
    expect(order.buyer).to.equal(buyer.address);
    expect(order.seller).to.equal(seller.address);
    expect(order.itemId).to.equal(101n);
    expect(order.amount).to.equal(200n);
    expect(order.status).to.equal(OrderStatus.LOCKED);
    expect(order.createdAt).to.be.greaterThan(0n);
    expect(await marketplace.nextOrderId()).to.equal(2n);
  });

  it("[MP-07] createEscrowOrder reverts when buyer == seller, amount == 0, zero addresses, or insufficient balance", async function () {
    const { token, marketplace, operator, buyer, seller } =
      await networkHelpers.loadFixture(deployMarketplaceFixture);

    await expect(
      marketplace.connect(operator).createEscrowOrder(buyer.address, buyer.address, 1n, 50n)
    ).to.be.revertedWith("ICTU_Marketplace: Buyer cannot be seller");

    await expect(
      marketplace.connect(operator).createEscrowOrder(buyer.address, seller.address, 1n, 0n)
    ).to.be.revertedWith("ICTU_Marketplace: Invalid amount");

    await expect(
      marketplace.connect(operator).createEscrowOrder(ethers.ZeroAddress, seller.address, 1n, 50n)
    ).to.be.revertedWith("ICTU_Marketplace: Invalid buyer");

    await expect(
      marketplace.connect(operator).createEscrowOrder(buyer.address, ethers.ZeroAddress, 1n, 50n)
    ).to.be.revertedWith("ICTU_Marketplace: Invalid seller");

    await expect(
      marketplace.connect(operator).createEscrowOrder(buyer.address, seller.address, 1n, 999n)
    ).to.be.revertedWithCustomError(token, "ERC20InsufficientBalance");
  });

  it("[MP-08] createEscrowOrder reverts when called by non-operator", async function () {
    const { marketplace, buyer, seller, stranger, MP_OPERATOR_ROLE } =
      await networkHelpers.loadFixture(deployMarketplaceFixture);

    await expect(
      marketplace.connect(stranger).createEscrowOrder(buyer.address, seller.address, 1n, 50n)
    )
      .to.be.revertedWithCustomError(marketplace, "AccessControlUnauthorizedAccount")
      .withArgs(stranger.address, MP_OPERATOR_ROLE);
  });

  // =========================================================
  // CONFIRM DELIVERY & CANCEL ORDER
  // =========================================================

  it("[MP-09] confirmDelivery settles escrowed funds to seller and sets status COMPLETED", async function () {
    const { token, marketplace, operator, buyer, seller } =
      await networkHelpers.loadFixture(deployMarketplaceFixture);

    await marketplace.connect(operator).createEscrowOrder(buyer.address, seller.address, 102n, 150n);

    await expect(marketplace.connect(operator).confirmDelivery(1n))
      .to.emit(marketplace, "OrderCompleted")
      .withArgs(1n, seller.address, 150n);

    expect(await token.balanceOf(seller.address)).to.equal(150n);
    expect(await token.balanceOf(await marketplace.getAddress())).to.equal(0n);
    expect((await marketplace.getOrder(1n)).status).to.equal(OrderStatus.COMPLETED);
  });

  it("[MP-10] confirmDelivery reverts on duplicate call and on non-LOCKED orders", async function () {
    const { marketplace, operator, buyer, seller } =
      await networkHelpers.loadFixture(deployMarketplaceFixture);

    // Non-existent order (NONE)
    await expect(
      marketplace.connect(operator).confirmDelivery(999n)
    ).to.be.revertedWith("ICTU_Marketplace: Order not locked");

    await marketplace.connect(operator).createEscrowOrder(buyer.address, seller.address, 103n, 100n);
    await marketplace.connect(operator).confirmDelivery(1n);

    // Duplicate confirmDelivery
    await expect(
      marketplace.connect(operator).confirmDelivery(1n)
    ).to.be.revertedWith("ICTU_Marketplace: Order not locked");

    // Disputed order cannot be confirmed via confirmDelivery
    await marketplace.connect(operator).createEscrowOrder(buyer.address, seller.address, 104n, 100n);
    await marketplace.connect(operator).raiseDispute(2n);
    await expect(
      marketplace.connect(operator).confirmDelivery(2n)
    ).to.be.revertedWith("ICTU_Marketplace: Order not locked");
  });

  it("[MP-11] cancelOrder refunds buyer from LOCKED state and emits OrderRefunded", async function () {
    const { token, marketplace, operator, buyer, seller } =
      await networkHelpers.loadFixture(deployMarketplaceFixture);

    await marketplace.connect(operator).createEscrowOrder(buyer.address, seller.address, 105n, 250n);
    expect(await token.balanceOf(buyer.address)).to.equal(250n);

    await expect(marketplace.connect(operator).cancelOrder(1n))
      .to.emit(marketplace, "OrderRefunded")
      .withArgs(1n, buyer.address, 250n, "CANCELLED");

    expect(await token.balanceOf(buyer.address)).to.equal(500n);
    expect(await token.balanceOf(await marketplace.getAddress())).to.equal(0n);
    expect((await marketplace.getOrder(1n)).status).to.equal(OrderStatus.REFUNDED);
  });

  it("[MP-12] cancelOrder reverts when order is already COMPLETED or REFUNDED", async function () {
    const { marketplace, operator, buyer, seller } =
      await networkHelpers.loadFixture(deployMarketplaceFixture);

    await marketplace.connect(operator).createEscrowOrder(buyer.address, seller.address, 106n, 100n);
    await marketplace.connect(operator).confirmDelivery(1n);

    await expect(
      marketplace.connect(operator).cancelOrder(1n)
    ).to.be.revertedWith("ICTU_Marketplace: Order not locked");

    await marketplace.connect(operator).createEscrowOrder(buyer.address, seller.address, 107n, 100n);
    await marketplace.connect(operator).cancelOrder(2n);

    await expect(
      marketplace.connect(operator).cancelOrder(2n)
    ).to.be.revertedWith("ICTU_Marketplace: Order not locked");
  });

  // =========================================================
  // DISPUTE & 72-HOUR TIMEOUT
  // =========================================================

  it("[MP-13] raiseDispute and isOrderTimedOut accurately track the 72-hour escrow timeout", async function () {
    const { marketplace, operator, buyer, seller } =
      await networkHelpers.loadFixture(deployMarketplaceFixture);

    // Order 1: dispute raised BEFORE 72h
    await marketplace.connect(operator).createEscrowOrder(buyer.address, seller.address, 201n, 100n);
    expect(await marketplace.isOrderTimedOut(1n)).to.equal(false);

    await expect(marketplace.connect(operator).raiseDispute(1n))
      .to.emit(marketplace, "OrderDisputed")
      .withArgs(1n, false);

    expect((await marketplace.getOrder(1n)).status).to.equal(OrderStatus.DISPUTED);

    // Order 2: time travel >= 72 hours
    await marketplace.connect(operator).createEscrowOrder(buyer.address, seller.address, 202n, 100n);

    await networkHelpers.time.increase(HOURS_72 - 60);
    expect(await marketplace.isOrderTimedOut(2n)).to.equal(false);

    await networkHelpers.time.increase(60);
    expect(await marketplace.isOrderTimedOut(2n)).to.equal(true);

    await expect(marketplace.connect(operator).raiseDispute(2n))
      .to.emit(marketplace, "OrderDisputed")
      .withArgs(2n, true);

    // Once DISPUTED, isOrderTimedOut returns false (only true for LOCKED)
    expect(await marketplace.isOrderTimedOut(2n)).to.equal(false);
  });

  it("[MP-14] resolveDispute(true) releases funds to seller; blocks non-admin and double-resolve", async function () {
    const { token, marketplace, admin, operator, buyer, seller } =
      await networkHelpers.loadFixture(deployMarketplaceFixture);

    await marketplace.connect(operator).createEscrowOrder(buyer.address, seller.address, 203n, 180n);
    await marketplace.connect(operator).raiseDispute(1n);

    // Operator without DEFAULT_ADMIN_ROLE cannot resolve dispute
    await expect(
      marketplace.connect(operator).resolveDispute(1n, true)
    )
      .to.be.revertedWithCustomError(marketplace, "AccessControlUnauthorizedAccount")
      .withArgs(operator.address, ethers.ZeroHash);

    await expect(marketplace.connect(admin).resolveDispute(1n, true))
      .to.emit(marketplace, "OrderCompleted")
      .withArgs(1n, seller.address, 180n);

    expect(await token.balanceOf(seller.address)).to.equal(180n);
    expect((await marketplace.getOrder(1n)).status).to.equal(OrderStatus.COMPLETED);

    // Double resolve blocked
    await expect(
      marketplace.connect(admin).resolveDispute(1n, false)
    ).to.be.revertedWith("ICTU_Marketplace: Order not disputed");
  });

  it("[MP-15] resolveDispute(false) refunds funds to buyer and emits OrderRefunded", async function () {
    const { token, marketplace, admin, operator, buyer, seller } =
      await networkHelpers.loadFixture(deployMarketplaceFixture);

    await marketplace.connect(operator).createEscrowOrder(buyer.address, seller.address, 204n, 180n);
    await marketplace.connect(operator).raiseDispute(1n);

    await expect(marketplace.connect(admin).resolveDispute(1n, false))
      .to.emit(marketplace, "OrderRefunded")
      .withArgs(1n, buyer.address, 180n, "DISPUTE_REFUNDED");

    expect(await token.balanceOf(buyer.address)).to.equal(500n);
    expect(await token.balanceOf(seller.address)).to.equal(0n);
    expect((await marketplace.getOrder(1n)).status).to.equal(OrderStatus.REFUNDED);
  });

  // =========================================================
  // ADMIN DIRECT REFUND
  // =========================================================

  it("[MP-16] refundOrder allows Admin to refund LOCKED or DISPUTED orders and blocks unauthorized/repeat calls", async function () {
    const { token, marketplace, admin, operator, buyer, seller } =
      await networkHelpers.loadFixture(deployMarketplaceFixture);

    // Order 1: refund directly from LOCKED
    await marketplace.connect(operator).createEscrowOrder(buyer.address, seller.address, 301n, 100n);

    await expect(
      marketplace.connect(operator).refundOrder(1n)
    )
      .to.be.revertedWithCustomError(marketplace, "AccessControlUnauthorizedAccount")
      .withArgs(operator.address, ethers.ZeroHash);

    await expect(marketplace.connect(admin).refundOrder(1n))
      .to.emit(marketplace, "OrderRefunded")
      .withArgs(1n, buyer.address, 100n, "ADMIN_REFUND");

    expect(await token.balanceOf(buyer.address)).to.equal(500n);
    expect((await marketplace.getOrder(1n)).status).to.equal(OrderStatus.REFUNDED);

    // Repeat refund reverts
    await expect(
      marketplace.connect(admin).refundOrder(1n)
    ).to.be.revertedWith("ICTU_Marketplace: Order cannot be refunded");

    // Order 2: refund directly from DISPUTED
    await marketplace.connect(operator).createEscrowOrder(buyer.address, seller.address, 302n, 150n);
    await marketplace.connect(operator).raiseDispute(2n);

    await expect(marketplace.connect(admin).refundOrder(2n))
      .to.emit(marketplace, "OrderRefunded")
      .withArgs(2n, buyer.address, 150n, "ADMIN_REFUND");

    expect(await token.balanceOf(buyer.address)).to.equal(500n);
    expect((await marketplace.getOrder(2n)).status).to.equal(OrderStatus.REFUNDED);

    // Order 3: COMPLETED order cannot be refunded
    await marketplace.connect(operator).createEscrowOrder(buyer.address, seller.address, 303n, 100n);
    await marketplace.connect(operator).confirmDelivery(3n);

    await expect(
      marketplace.connect(admin).refundOrder(3n)
    ).to.be.revertedWith("ICTU_Marketplace: Order cannot be refunded");
  });
});
