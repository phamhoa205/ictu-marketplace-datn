import { expect } from "chai";
import { network } from "hardhat";

const { ethers, networkHelpers } = await network.create();

const LOCK_MSG = "ICTU_Token: Peer-to-peer transfer is locked";
const NOT_WHITELISTED_MSG = "Caller not whitelisted router";

describe("RewardToken", function () {

  // Fixture: triển khai token và cấp MINTER_ROLE cho admin
  async function deployTokenFixture() {
    const [admin, studentA, studentB, router, stranger] = await ethers.getSigners();

    const token = await ethers.deployContract("RewardToken");
    await token.waitForDeployment();

    const MINTER_ROLE = await token.MINTER_ROLE();
    const OPERATOR_ROLE = await token.OPERATOR_ROLE();
    await token.grantRole(MINTER_ROLE, admin.address);

    return { token, admin, studentA, studentB, router, stranger, MINTER_ROLE, OPERATOR_ROLE };
  }

  async function deployTokenWithBalanceFixture() {
    const ctx = await deployTokenFixture();
    await ctx.token.connect(ctx.admin).mint(ctx.studentA.address, 100n);
    return ctx;
  }

  // =========================================================
  // KỊCH BẢN GỐC (giữ nguyên hành vi)
  // =========================================================

  it("[TC-01] Should deploy token correctly", async function () {
    const token = await ethers.deployContract("RewardToken");
    await token.waitForDeployment();

    expect(await token.name()).to.equal("ICTU Reward Token");
    expect(await token.symbol()).to.equal("ICTU");
    expect(await token.transferLocked()).to.equal(true);
  });

  it("[TC-02] Minter can mint token", async function () {
    const { token, admin, studentA } =
      await networkHelpers.loadFixture(deployTokenFixture);

    await token.connect(admin).mint(studentA.address, 100n);

    expect(await token.balanceOf(studentA.address)).to.equal(100n);
  });

  it("[TC-03] Non owner cannot mint token", async function () {
    const { token, studentA, MINTER_ROLE } =
      await networkHelpers.loadFixture(deployTokenFixture);

    await expect(
      token.connect(studentA).mint(studentA.address, 100n)
    ).to.be.revert(ethers);

    await expect(
      token.connect(studentA).mint(studentA.address, 100n)
    )
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount")
      .withArgs(studentA.address, MINTER_ROLE);
  });

  // =========================================================
  // KỊCH BẢN SOULBOUND ERC-20 (NCKH)
  // =========================================================

  it("[TC-07] Blocks peer-to-peer transfer while transferLocked = true", async function () {
    const { token, studentA, studentB } =
      await networkHelpers.loadFixture(deployTokenWithBalanceFixture);

    // Đường 1: transfer trực tiếp
    await expect(
      token.connect(studentA).transfer(studentB.address, 10n)
    ).to.be.revertedWith(LOCK_MSG);

    // Đường 2: approve + transferFrom (thử né cơ chế khóa qua bên thứ ba)
    await token.connect(studentA).approve(studentB.address, 10n);
    await expect(
      token.connect(studentB).transferFrom(studentA.address, studentB.address, 10n)
    ).to.be.revertedWith(LOCK_MSG);

    expect(await token.balanceOf(studentA.address)).to.equal(100n);
    expect(await token.balanceOf(studentB.address)).to.equal(0n);
  });

  it("[TC-08] Allows student to burn (redeem) tokens even while transfer is locked", async function () {
    const { token, studentA } =
      await networkHelpers.loadFixture(deployTokenWithBalanceFixture);

    expect(await token.transferLocked()).to.equal(true);

    await expect(token.connect(studentA).burn(30n))
      .to.emit(token, "Transfer")
      .withArgs(studentA.address, ethers.ZeroAddress, 30n);

    expect(await token.balanceOf(studentA.address)).to.equal(70n);
    expect(await token.totalSupply()).to.equal(70n);
  });

  it("[TC-09] Admin unlocks transfers via setTransferLock(false) and P2P transfer works", async function () {
    const { token, admin, studentA, studentB } =
      await networkHelpers.loadFixture(deployTokenWithBalanceFixture);

    await expect(
      token.connect(studentA).setTransferLock(false)
    ).to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount");

    await expect(token.connect(admin).setTransferLock(false))
      .to.emit(token, "TransferLockUpdated")
      .withArgs(false, admin.address);

    expect(await token.transferLocked()).to.equal(false);

    await token.connect(studentA).transfer(studentB.address, 40n);

    expect(await token.balanceOf(studentA.address)).to.equal(60n);
    expect(await token.balanceOf(studentB.address)).to.equal(40n);
  });

  // =========================================================
  // KỊCH BẢN MỚI: REWARDTOKEN V2 (WHITELISTED ROUTERS & OPERATOR)
  // =========================================================

  it("[TC-15] Admin can whitelist/unwhitelist router and zero address is rejected", async function () {
    const { token, admin, router } =
      await networkHelpers.loadFixture(deployTokenFixture);

    await expect(
      token.connect(admin).setWhitelistedRouter(ethers.ZeroAddress, true)
    ).to.be.revertedWith("ICTU_Token: Invalid router address");

    await expect(token.connect(admin).setWhitelistedRouter(router.address, true))
      .to.emit(token, "RouterWhitelistUpdated")
      .withArgs(router.address, true);

    expect(await token.whitelistedRouters(router.address)).to.equal(true);

    await expect(token.connect(admin).setWhitelistedRouter(router.address, false))
      .to.emit(token, "RouterWhitelistUpdated")
      .withArgs(router.address, false);

    expect(await token.whitelistedRouters(router.address)).to.equal(false);
  });

  it("[TC-16] Non-admin cannot call setWhitelistedRouter", async function () {
    const { token, stranger, router } =
      await networkHelpers.loadFixture(deployTokenFixture);

    await expect(
      token.connect(stranger).setWhitelistedRouter(router.address, true)
    )
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount")
      .withArgs(stranger.address, ethers.ZeroHash);
  });

  it("[TC-17] Whitelisted OPERATOR_ROLE can execute marketplaceTransfer and marketplaceBurn while locked", async function () {
    const { token, admin, studentA, studentB, router, OPERATOR_ROLE } =
      await networkHelpers.loadFixture(deployTokenWithBalanceFixture);

    await token.connect(admin).grantRole(OPERATOR_ROLE, router.address);
    await token.connect(admin).setWhitelistedRouter(router.address, true);

    // Lock funds from studentA to whitelisted router
    await token.connect(router).marketplaceTransfer(studentA.address, router.address, 40n);
    expect(await token.balanceOf(studentA.address)).to.equal(60n);
    expect(await token.balanceOf(router.address)).to.equal(40n);

    // Burn funds from studentA for utility redemption
    await token.connect(router).marketplaceBurn(studentA.address, 25n);
    expect(await token.balanceOf(studentA.address)).to.equal(35n);
    expect(await token.totalSupply()).to.equal(75n);

    // Direct P2P between studentA and studentB is STILL blocked
    await expect(
      token.connect(studentA).transfer(studentB.address, 5n)
    ).to.be.revertedWith(LOCK_MSG);
  });

  it("[TC-18] OPERATOR_ROLE without whitelistedRouters reverts on marketplaceTransfer & marketplaceBurn", async function () {
    const { token, admin, studentA, router, OPERATOR_ROLE } =
      await networkHelpers.loadFixture(deployTokenWithBalanceFixture);

    // Grant OPERATOR_ROLE but DO NOT whitelist router
    await token.connect(admin).grantRole(OPERATOR_ROLE, router.address);

    await expect(
      token.connect(router).marketplaceTransfer(studentA.address, router.address, 10n)
    ).to.be.revertedWith(NOT_WHITELISTED_MSG);

    await expect(
      token.connect(router).marketplaceBurn(studentA.address, 10n)
    ).to.be.revertedWith(NOT_WHITELISTED_MSG);
  });

  it("[TC-19] Caller without OPERATOR_ROLE reverts on marketplaceTransfer & marketplaceBurn", async function () {
    const { token, admin, studentA, router, OPERATOR_ROLE } =
      await networkHelpers.loadFixture(deployTokenWithBalanceFixture);

    // Whitelist router but DO NOT grant OPERATOR_ROLE
    await token.connect(admin).setWhitelistedRouter(router.address, true);

    await expect(
      token.connect(router).marketplaceTransfer(studentA.address, router.address, 10n)
    )
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount")
      .withArgs(router.address, OPERATOR_ROLE);

    await expect(
      token.connect(router).marketplaceBurn(studentA.address, 10n)
    )
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount")
      .withArgs(router.address, OPERATOR_ROLE);
  });

  it("[TC-20] Whitelisted router can release escrowed tokens via standard transfer while transferLocked = true", async function () {
    const { token, admin, studentA, studentB, router, OPERATOR_ROLE } =
      await networkHelpers.loadFixture(deployTokenWithBalanceFixture);

    await token.connect(admin).grantRole(OPERATOR_ROLE, router.address);
    await token.connect(admin).setWhitelistedRouter(router.address, true);

    // Move tokens into router, then router releases them to studentB
    await token.connect(router).marketplaceTransfer(studentA.address, router.address, 50n);
    await token.connect(router).transfer(studentB.address, 50n);

    expect(await token.balanceOf(studentA.address)).to.equal(50n);
    expect(await token.balanceOf(studentB.address)).to.equal(50n);
    expect(await token.balanceOf(router.address)).to.equal(0n);
  });
});
