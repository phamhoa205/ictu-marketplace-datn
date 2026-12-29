# ICTU Marketplace trên nền tảng Blockchain

**Đồ án Tốt nghiệp (ĐATN) — Định hướng H01**  
Trường Đại học Công nghệ Thông tin và Truyền thông (ICTU)

---

## 1. Tổng quan & Kế thừa

**ICTU Marketplace** là hệ thống sàn tiện ích học đường, chợ trao đổi sinh viên có ký quỹ (Escrow) và điểm danh sự kiện nhận thưởng token trên nền tảng Blockchain EVM (**IBN — Chain ID 2025, EVM London**).

Dự án kế thừa lõi phát hành token khen thưởng từ đề tài NCKH Sinh viên **S2026-07-64** (`RewardToken` Soulbound ERC-20, `RewardManager` đa vai trò & Batch Minting, xác thực Google OAuth `@ictu.edu.vn`, ví sinh viên ánh xạ tất định `keccak256(email)` qua IBN Gateway) và mở rộng hoàn chỉnh sang hệ sinh thái tiêu dùng & giao dịch:

- **RewardToken v2**: Duy trì khóa chuyển nhượng P2P (`transferLocked = true`), bổ sung `whitelistedRouters` và `OPERATOR_ROLE` cho phép hợp đồng `ICTUMarketplace` thực hiện chuyển/đốt token hợp lệ mà không mở cửa P2P tự do.
- **ICTUMarketplace**: Đổi tiện ích/voucher on-chain (`redeemUtility` chống trùng lặp) và giao dịch ký quỹ Escrow 5 trạng thái (`NONE`, `LOCKED`, `COMPLETED`, `REFUNDED`, `DISPUTED`) kèm mốc xử lý tranh chấp 72 giờ.
- **Cổng xác thực QR hợp nhất**: Mã QR ký HMAC-SHA256 (so sánh timing-safe), xoay động 15–20 giây cho điểm danh sự kiện, đối soát voucher và xác nhận bàn giao Escrow chống Race Condition.

---

## 2. Kiến trúc 4 tầng

```text
ictu-marketplace-datn/
├── contracts/          # Smart Contracts (Hardhat 3, Solidity 0.8.28, EVM London, OpenZeppelin v5)
├── backend/            # REST API (Node.js/Express, ethers.js v6, @libsql/client Turso SQLite)
├── web/                # Cổng Web quản trị, giảng viên, merchant/tổ chức sự kiện & sinh viên
└── mobile/             # Ứng dụng di động sinh viên (React Native / Expo TypeScript - khởi tạo ở chặng sau)
```

---

## 3. Hướng dẫn Cài đặt Local An toàn

### Yêu cầu môi trường
- Node.js >= 20 LTS (đang chạy tốt trên Node v24)
- npm >= 10

### Bước 1: Cài đặt thư viện
```bash
# Tại thư mục gốc (Smart Contracts & Hardhat)
npm install

# Tại thư mục Backend
cd backend
npm install
```

### Bước 2: Cấu hình biến môi trường (KHÔNG commit `.env`)
Sao chép `.env.example` sang `.env` tại thư mục gốc và `backend/.env`, sau đó điền thông tin tương ứng:
- **Chế độ Local Development:** Để trống `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `IBN_ACCOUNT_ID`, `IBN_API_KEY` để tự động dùng SQLite cục bộ và Hardhat Node (`http://127.0.0.1:8545`).
- **Chế độ Cloud / IBN:** Sử dụng **DB Turso riêng cho ĐATN** và API Key IBN do quản trị viên cấp. Tuyệt đối không dùng chung DB production của dự án khác.

### Bước 3: Biên dịch & Kiểm thử Smart Contracts
```bash
npx hardhat compile
npx hardhat test
```

### Bước 4: Khởi chạy cục bộ
```bash
# Terminal 1: Hardhat local node
npx hardhat node

# Terminal 2: Backend API (http://localhost:3000)
cd backend
npm start

# Terminal 3: Web Portal (http://localhost:5500)
cd web
python -m http.server 5500
```

---

## 4. Lưu ý Bảo mật
- Không bao giờ commit `.env`, private key, `IBN_API_KEY`, `TURSO_AUTH_TOKEN`, `QR_HMAC_SECRET` hay bất kỳ khóa bí mật nào lên GitHub.
- Mọi secret được chặn tự động qua `.gitignore` ở thư mục gốc và từng phân hệ.
