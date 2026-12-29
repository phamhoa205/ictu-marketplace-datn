// SPDX-License-Identifier: MIT

pragma solidity ^0.8.28;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "./RewardToken.sol";

/**
 * @title  ICTUMarketplace - Sàn Tiện ích & Ký quỹ Escrow (ĐATN ICTU)
 * @notice Hỗ trợ:
 *         1. Đổi tiện ích/voucher nội bộ (`redeemUtility`) đốt token qua `RewardToken v2`
 *            và chống phát lại theo `redemptionHash`.
 *         2. Chợ trao đổi sinh viên có ký quỹ Escrow 5 trạng thái (`NONE`, `LOCKED`,
 *            `COMPLETED`, `REFUNDED`, `DISPUTED`) kèm mốc rà soát quá hạn 72 giờ.
 * @dev    Áp dụng chặt chẽ mẫu Checks-Effects-Interactions (CEI) kết hợp `ReentrancyGuard`.
 */
contract ICTUMarketplace is AccessControl, ReentrancyGuard {

    // =========================================================
    // ROLES & CONSTANTS
    // =========================================================

    bytes32 public constant OPERATOR_ROLE = keccak256("OPERATOR_ROLE");

    uint256 public constant ESCROW_TIMEOUT = 72 hours;

    // =========================================================
    // TYPES & STORAGE
    // =========================================================

    enum OrderStatus {
        NONE,
        LOCKED,
        COMPLETED,
        REFUNDED,
        DISPUTED
    }

    struct EscrowOrder {
        address buyer;
        address seller;
        uint256 itemId;
        uint256 amount;
        uint256 createdAt;
        OrderStatus status;
    }

    RewardToken public immutable rewardToken;

    /// @notice Chống đổi trùng lặp cùng một mã băm voucher/redemption.
    mapping(bytes32 => bool) public usedRedemptions;

    /// @notice ID đơn hàng Escrow kế tiếp (bắt đầu từ 1).
    uint256 public nextOrderId = 1;

    /// @notice Lưu trữ đơn hàng Escrow theo orderId.
    mapping(uint256 => EscrowOrder) public orders;

    // =========================================================
    // EVENTS
    // =========================================================

    event UtilityRedeemed(
        address indexed student,
        uint256 indexed utilityId,
        uint256 amount,
        bytes32 indexed redemptionHash
    );

    event OrderCreated(
        uint256 indexed orderId,
        address indexed buyer,
        address indexed seller,
        uint256 itemId,
        uint256 amount
    );

    event OrderCompleted(
        uint256 indexed orderId,
        address indexed seller,
        uint256 amount
    );

    event OrderRefunded(
        uint256 indexed orderId,
        address indexed buyer,
        uint256 amount,
        string reason
    );

    event OrderDisputed(
        uint256 indexed orderId,
        bool isTimedOut
    );

    // =========================================================
    // CONSTRUCTOR
    // =========================================================

    constructor(address rewardTokenAddress, address adminAddress) {
        require(rewardTokenAddress != address(0), "ICTU_Marketplace: Invalid token address");
        require(adminAddress != address(0), "ICTU_Marketplace: Invalid admin address");

        rewardToken = RewardToken(rewardTokenAddress);

        _grantRole(DEFAULT_ADMIN_ROLE, adminAddress);
        _grantRole(OPERATOR_ROLE, adminAddress);
    }

    // =========================================================
    // 1. ĐỔI TIỆN ÍCH / VOUCHER NỘI BỘ
    // =========================================================

    function redeemUtility(
        address student,
        uint256 utilityId,
        uint256 amount,
        bytes32 redemptionHash
    )
        external
        onlyRole(OPERATOR_ROLE)
        nonReentrant
    {
        require(student != address(0), "ICTU_Marketplace: Invalid student");
        require(amount > 0, "ICTU_Marketplace: Invalid amount");
        require(redemptionHash != bytes32(0), "ICTU_Marketplace: Invalid redemption hash");
        require(!usedRedemptions[redemptionHash], "ICTU_Marketplace: Redemption already used");

        // Effects (CEI)
        usedRedemptions[redemptionHash] = true;

        // Interactions
        rewardToken.marketplaceBurn(student, amount);

        emit UtilityRedeemed(student, utilityId, amount, redemptionHash);
    }

    // =========================================================
    // 2. KÝ QUỸ ESCROW CHỢ SINH VIÊN
    // =========================================================

    function createEscrowOrder(
        address buyer,
        address seller,
        uint256 itemId,
        uint256 amount
    )
        external
        onlyRole(OPERATOR_ROLE)
        nonReentrant
        returns (uint256 orderId)
    {
        require(buyer != address(0), "ICTU_Marketplace: Invalid buyer");
        require(seller != address(0), "ICTU_Marketplace: Invalid seller");
        require(buyer != seller, "ICTU_Marketplace: Buyer cannot be seller");
        require(amount > 0, "ICTU_Marketplace: Invalid amount");

        // Effects (CEI)
        orderId = nextOrderId++;
        orders[orderId] = EscrowOrder({
            buyer: buyer,
            seller: seller,
            itemId: itemId,
            amount: amount,
            createdAt: block.timestamp,
            status: OrderStatus.LOCKED
        });

        // Interactions: khóa token từ ví buyer vào hợp đồng Marketplace
        rewardToken.marketplaceTransfer(buyer, address(this), amount);

        emit OrderCreated(orderId, buyer, seller, itemId, amount);
    }

    function confirmDelivery(uint256 orderId)
        external
        onlyRole(OPERATOR_ROLE)
        nonReentrant
    {
        EscrowOrder storage order = orders[orderId];
        require(order.status == OrderStatus.LOCKED, "ICTU_Marketplace: Order not locked");

        // Effects (CEI)
        order.status = OrderStatus.COMPLETED;

        // Interactions
        require(rewardToken.transfer(order.seller, order.amount), "ICTU_Marketplace: Transfer failed");

        emit OrderCompleted(orderId, order.seller, order.amount);
    }

    function cancelOrder(uint256 orderId)
        external
        onlyRole(OPERATOR_ROLE)
        nonReentrant
    {
        EscrowOrder storage order = orders[orderId];
        require(order.status == OrderStatus.LOCKED, "ICTU_Marketplace: Order not locked");

        // Effects (CEI)
        order.status = OrderStatus.REFUNDED;

        // Interactions
        require(rewardToken.transfer(order.buyer, order.amount), "ICTU_Marketplace: Transfer failed");

        emit OrderRefunded(orderId, order.buyer, order.amount, "CANCELLED");
    }

    function raiseDispute(uint256 orderId)
        external
        onlyRole(OPERATOR_ROLE)
    {
        EscrowOrder storage order = orders[orderId];
        require(order.status == OrderStatus.LOCKED, "ICTU_Marketplace: Order not locked");

        order.status = OrderStatus.DISPUTED;
        bool timedOut = block.timestamp >= order.createdAt + ESCROW_TIMEOUT;

        emit OrderDisputed(orderId, timedOut);
    }

    function resolveDispute(uint256 orderId, bool releaseToSeller)
        external
        onlyRole(DEFAULT_ADMIN_ROLE)
        nonReentrant
    {
        EscrowOrder storage order = orders[orderId];
        require(order.status == OrderStatus.DISPUTED, "ICTU_Marketplace: Order not disputed");

        if (releaseToSeller) {
            // Effects (CEI)
            order.status = OrderStatus.COMPLETED;

            // Interactions
            require(rewardToken.transfer(order.seller, order.amount), "ICTU_Marketplace: Transfer failed");
            emit OrderCompleted(orderId, order.seller, order.amount);
        } else {
            // Effects (CEI)
            order.status = OrderStatus.REFUNDED;

            // Interactions
            require(rewardToken.transfer(order.buyer, order.amount), "ICTU_Marketplace: Transfer failed");
            emit OrderRefunded(orderId, order.buyer, order.amount, "DISPUTE_REFUNDED");
        }
    }

    function refundOrder(uint256 orderId)
        external
        onlyRole(DEFAULT_ADMIN_ROLE)
        nonReentrant
    {
        EscrowOrder storage order = orders[orderId];
        require(
            order.status == OrderStatus.LOCKED || order.status == OrderStatus.DISPUTED,
            "ICTU_Marketplace: Order cannot be refunded"
        );

        // Effects (CEI)
        order.status = OrderStatus.REFUNDED;

        // Interactions
        require(rewardToken.transfer(order.buyer, order.amount), "ICTU_Marketplace: Transfer failed");

        emit OrderRefunded(orderId, order.buyer, order.amount, "ADMIN_REFUND");
    }

    // =========================================================
    // VIEW HELPERS
    // =========================================================

    function isOrderTimedOut(uint256 orderId) external view returns (bool) {
        EscrowOrder storage order = orders[orderId];
        return order.status == OrderStatus.LOCKED &&
            block.timestamp >= order.createdAt + ESCROW_TIMEOUT;
    }

    function getOrder(uint256 orderId) external view returns (EscrowOrder memory) {
        return orders[orderId];
    }
}
