// SPDX-License-Identifier: MIT

pragma solidity ^0.8.28;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import "@openzeppelin/contracts/access/AccessControl.sol";

/**
 * @title  RewardToken (v2) - ICTU Reward Token (Soulbound ERC-20 + Whitelisted Router)
 * @notice Kế thừa cơ chế Soulbound ERC-20 từ đề tài NCKH S2026-07-64 và mở rộng
 *         cho ĐATN ICTU Marketplace:
 *         - Giữ mặc định `transferLocked = true` chặn chuyển nhượng P2P tự do giữa 2 ví SV.
 *         - Bổ sung `whitelistedRouters` + `OPERATOR_ROLE` cùng các hàm `marketplaceTransfer`
 *           và `marketplaceBurn` để hợp đồng `ICTUMarketplace` thực hiện đốt voucher và
 *           ký quỹ Escrow (phục vụ ví sinh viên ánh xạ Keccak-256 qua IBN Gateway).
 */
contract RewardToken is ERC20, ERC20Burnable, AccessControl {

    /// @notice Vai trò được phép phát hành token (cấp cho hợp đồng RewardManager).
    bytes32 public constant MINTER_ROLE = keccak256("MINTER_ROLE");

    /// @notice Vai trò vận hành Marketplace (cấp cho hợp đồng ICTUMarketplace).
    bytes32 public constant OPERATOR_ROLE = keccak256("OPERATOR_ROLE");

    /// @notice Cờ khóa chuyển nhượng ngang hàng (P2P). Mặc định: khóa.
    bool public transferLocked = true;

    /// @notice Danh sách các hợp đồng router được phép luân chuyển token khi P2P bị khóa.
    mapping(address => bool) public whitelistedRouters;

    /// @notice Phát ra khi trạng thái khóa chuyển nhượng thay đổi.
    event TransferLockUpdated(bool locked, address indexed updatedBy);

    /// @notice Phát ra khi trạng thái whitelist của một router thay đổi.
    event RouterWhitelistUpdated(address indexed router, bool allowed);

    /// @notice Lỗi khi độ dài 2 mảng đầu vào của `batchMint` không khớp.
    error RewardTokenArrayLengthMismatch(uint256 recipients, uint256 amounts);

    constructor()
        ERC20("ICTU Reward Token", "ICTU")
    {
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
    }

    // =========================================================
    // MINTING (tương thích ngược 100% với RewardManager)
    // =========================================================

    function mint(
        address student,
        uint256 amount
    )
        public
        onlyRole(MINTER_ROLE)
    {
        _mint(student, amount);
    }

    function batchMint(
        address[] calldata recipients,
        uint256[] calldata amounts
    )
        external
        onlyRole(MINTER_ROLE)
    {
        uint256 length = recipients.length;
        if (length != amounts.length) {
            revert RewardTokenArrayLengthMismatch(length, amounts.length);
        }

        for (uint256 i = 0; i < length; ) {
            _mint(recipients[i], amounts[i]);
            unchecked { ++i; }
        }
    }

    // =========================================================
    // MARKETPLACE ROUTER & OPERATOR OPERATIONS (v2)
    // =========================================================

    /**
     * @notice Bật/tắt quyền router trong danh sách trắng.
     */
    function setWhitelistedRouter(address router, bool allowed)
        external
        onlyRole(DEFAULT_ADMIN_ROLE)
    {
        require(router != address(0), "ICTU_Token: Invalid router address");
        whitelistedRouters[router] = allowed;
        emit RouterWhitelistUpdated(router, allowed);
    }

    /**
     * @notice Chuyển token phục vụ ký quỹ Escrow do hợp đồng Marketplace gọi.
     * @dev    Yêu cầu caller vừa có `OPERATOR_ROLE` vừa nằm trong `whitelistedRouters`.
     */
    function marketplaceTransfer(
        address from,
        address to,
        uint256 amount
    )
        external
        onlyRole(OPERATOR_ROLE)
    {
        require(whitelistedRouters[msg.sender], "Caller not whitelisted router");
        _transfer(from, to, amount);
    }

    /**
     * @notice Đốt token của sinh viên khi đổi tiện ích/voucher qua hợp đồng Marketplace.
     * @dev    Yêu cầu caller vừa có `OPERATOR_ROLE` vừa nằm trong `whitelistedRouters`.
     */
    function marketplaceBurn(
        address from,
        uint256 amount
    )
        external
        onlyRole(OPERATOR_ROLE)
    {
        require(whitelistedRouters[msg.sender], "Caller not whitelisted router");
        _burn(from, amount);
    }

    // =========================================================
    // SOULBOUND CONTROL
    // =========================================================

    function setTransferLock(bool _locked)
        external
        onlyRole(DEFAULT_ADMIN_ROLE)
    {
        transferLocked = _locked;
        emit TransferLockUpdated(_locked, msg.sender);
    }

    /**
     * @dev Hook trung tâm của OpenZeppelin v5:
     *      Khi `transferLocked == true`, chỉ cho phép:
     *        - Mint (from == address(0))
     *        - Burn (to == address(0))
     *        - Chuyển khoản đi qua hợp đồng nằm trong `whitelistedRouters`
     *      Chặn tuyệt đối chuyển P2P trực tiếp giữa 2 ví thường.
     */
    function _update(
        address from,
        address to,
        uint256 value
    )
        internal
        override
    {
        if (
            transferLocked &&
            from != address(0) &&
            to != address(0) &&
            !whitelistedRouters[from] &&
            !whitelistedRouters[to]
        ) {
            revert("ICTU_Token: Peer-to-peer transfer is locked");
        }
        super._update(from, to, value);
    }
}
