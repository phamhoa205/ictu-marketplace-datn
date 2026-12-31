/**
 * Idempotent Seed Script for DATN ICTU Marketplace (PI 4.2: >= 50 records/group)
 *
 * Safety guard: refuses to run unless DB_MODE=local (or explicit --allow-remote flag).
 * Run:
 *   $env:DB_MODE="local"; $env:QR_HMAC_SECRET="dev_qr_secret_min_32_chars_for_seed"; node backend/scripts/seed-marketplace.js
 */
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcrypt");
const { ethers } = require("ethers");

// Safety lock BEFORE loading database.js
const allowRemote = process.argv.includes("--allow-remote");
const dbMode = (process.env.DB_MODE || "").trim().toLowerCase();
if (dbMode !== "local" && !allowRemote) {
    console.error("SAFETY BLOCK: Refusing to seed when DB_MODE !== 'local'.");
    console.error("Set DB_MODE=local (or pass --allow-remote explicitly for a dedicated DATN cloud DB).");
    process.exit(1);
}

// Default to datn-local.db when running locally
if (dbMode === "local" && !process.env.LOCAL_DB_PATH) {
    process.env.LOCAL_DB_PATH = path.resolve(__dirname, "../database/datn-local.db");
}

const db = require("../database/database");
const { migrateMarketplace } = require("../database/migrate-marketplace");
const { QR_TYPES, signQrPayload, hashQrToken, generateEventSecret } = require("../utils/qrSecurity");

const SEED_STAFF_PWD = process.env.SEED_STAFF_PASSWORD || "123456";
const SEED_STUDENT_PWD = process.env.SEED_DEFAULT_PASSWORD || "ictu@123456";
const SEED_QR_SECRET = process.env.QR_HMAC_SECRET || "datn_local_dev_qr_hmac_secret_32chars_minimum";

function deterministicWallet(email) {
    const hash = ethers.keccak256(ethers.toUtf8Bytes(email.toLowerCase()));
    return ethers.getAddress("0x" + hash.slice(-40));
}

function deterministicTxHash(label) {
    return "0x" + crypto.createHash("sha256").update(`seed-tx:${label}`).digest("hex");
}

async function seed() {
    await db.ready;
    await migrateMarketplace(db);

    const staffHash = bcrypt.hashSync(SEED_STAFF_PWD, 10);
    const studentHash = bcrypt.hashSync(SEED_STUDENT_PWD, 10);

    // 1. Staff accounts (ADMIN, MERCHANT, ORGANIZER, TEACHER)
    const staffAccounts = [
        ["admin", "ADMIN", "Ban Quản trị Trường ICTU"],
        ["admin@ictu.edu.vn", "ADMIN", "Ban Quản trị Trường ICTU"],
        ["merchant@ictu.edu.vn", "MERCHANT", "Quầy Tiện ích Sinh viên ICTU"],
        ["organizer@ictu.edu.vn", "ORGANIZER", "Ban Tổ chức Sự kiện Đoàn TN ICTU"],
        ["nvthanh@ictu.edu.vn", "TEACHER", "TS. Nguyễn Văn Thành - Khoa CNTT"]
    ];
    for (const [username, role, name] of staffAccounts) {
        await db.runAsync(
            `INSERT OR IGNORE INTO users (username, password, role, studentId, name) VALUES (?, ?, ?, NULL, ?)`,
            [username, staffHash, role, name]
        );
    }

    // 2. 55 Students (DTC235180001 .. DTC235180055)
    const hoList = ["Nguyễn", "Trần", "Lê", "Phạm", "Hoàng", "Vũ", "Đặng", "Bùi", "Đỗ", "Hồ"];
    const demList = ["Minh", "Văn", "Thị", "Quang", "Ngọc", "Hoàng", "Anh", "Đức", "Thanh", "Gia"];
    const tenList = ["Hòa", "Nam", "Lan", "Hùng", "Linh", "Tuấn", "Trang", "Khang", "Dương", "Thảo", "Việt"];

    const studentIds = [];
    for (let i = 1; i <= 55; i++) {
        const num = String(i).padStart(4, "0");
        const studentId = `DTC23518${num}`;
        const email = `${studentId.toLowerCase()}@ictu.edu.vn`;
        const name = `${hoList[i % hoList.length]} ${demList[(i * 3) % demList.length]} ${tenList[(i * 7) % tenList.length]}`;
        const wallet = deterministicWallet(email);
        studentIds.push({ studentId, email, name, wallet });

        await db.runAsync(
            `INSERT OR IGNORE INTO students (studentId, name, wallet, email) VALUES (?, ?, ?, ?)`,
            [studentId, name, wallet, email]
        );
        await db.runAsync(
            `INSERT OR IGNORE INTO users (username, password, role, studentId, name) VALUES (?, ?, 'STUDENT', ?, ?)`,
            [studentId.toLowerCase(), studentHash, studentId, name]
        );

        // Seed initial reward record (idempotent by deterministic tx hash)
        const txHash = deterministicTxHash(`init-reward-${studentId}`);
        const existsRew = await db.getAsync(`SELECT id FROM rewards WHERE transactionHash = ?`, [txHash]);
        if (!existsRew) {
            await db.runAsync(
                `INSERT INTO rewards (student, amount, reason, transactionHash) VALUES (?, ?, ?, ?)`,
                [wallet, 200 + (i % 6) * 50, "Thưởng học tập & rèn luyện HK1 2026-2027", txHash]
            );
        }
    }

    // 3. 16 Utilities (ordered so "Gửi xe" has highest IDs and appears FIRST in ORDER BY id DESC)
    const utilitySeeds = [
        // Quà sự kiện (2)
        ["Sổ tay & Bút ký kỷ niệm ICTU", "Quà sự kiện", "Bộ sổ tay bìa da + bút bi khắc logo ICTU", 45, 40],
        ["Áo thun câu lạc bộ IT ICTU", "Quà sự kiện", "Áo cotton 100% phiên bản Ngày hội CNTT", 120, 25],
        // Phòng tự học / Lab (3)
        ["Đặt phòng tự học nhóm 2 giờ (Thư viện)", "Phòng tự học / Lab", "Phòng điều hòa, bảng trắng, tối đa 6 SV", 25, 60],
        ["Mượn tủ đồ cá nhân thư viện 1 tuần", "Phòng tự học / Lab", "Tủ locker khu tự học tầng 2 nhà C5", 15, 80],
        ["Slot thực hành Lab AI/IoT ngoài giờ (2h)", "Phòng tự học / Lab", "Sử dụng máy trạm GPU & thiết bị IoT", 35, 30],
        // Căng-tin ICTU (4)
        ["Voucher Cà phê sữa đá Căng-tin C1", "Căng-tin ICTU", "Áp dụng tại quầy giải khát Căng-tin C1", 15, 100],
        ["Voucher Trà đào cam sả Căng-tin ICTU", "Căng-tin ICTU", "Đổi trực tiếp tại quầy đồ uống sinh viên", 20, 90],
        ["Suất cơm trưa sinh viên tiêu chuẩn", "Căng-tin ICTU", "1 suất cơm đầy đủ tại Căng-tin nhà A", 30, 75],
        ["Combo Bánh mì + Sữa đậu nành buổi sáng", "Căng-tin ICTU", "Áp dụng khung giờ 06:30 - 09:30", 18, 85],
        // In ấn / Photo (3)
        ["Phiếu in đen trắng 20 trang A4", "In ấn / Photo", "Áp dụng tại quầy Photo Trung tâm Dịch vụ SV", 10, 150],
        ["Phiếu in màu bìa đồ án / báo cáo (5 trang)", "In ấn / Photo", "Giấy định lượng cao, in màu laser sắc nét", 25, 80],
        ["Đóng quyển bìa kính + gáy xoắn báo cáo", "In ấn / Photo", "Hoàn thiện quyển báo cáo thực tập / ĐATN", 20, 70],
        // Gửi xe (4 - inserted last so they surface FIRST on top of catalog)
        ["Vé gửi xe máy tháng (Khu nhà xe C5)", "Gửi xe", "Gửi xe máy không giới hạn lượt trong 30 ngày", 80, 40],
        ["Vé gửi xe máy theo tuần (7 ngày)", "Gửi xe", "Tiết kiệm cho sinh viên học cả tuần tại trường", 25, 90],
        ["Vé gửi xe máy cả ngày (sáng + chiều)", "Gửi xe", "Gửi xe ra vào tự do trong ngày tại cổng chính", 8, 200],
        ["Vé gửi xe máy 1 lượt (Bãi xe ICTU)", "Gửi xe", "Đổi nhanh bằng 5 ICTU Token tại cổng nhà xe", 5, 300]
    ];

    const utilityIds = [];
    for (const [title, category, description, token_price, stock] of utilitySeeds) {
        let row = await db.getAsync(`SELECT id FROM utilities WHERE title = ?`, [title]);
        if (!row) {
            const ins = await db.runAsync(
                `INSERT INTO utilities (title, category, description, token_price, stock, status, created_by)
                 VALUES (?, ?, ?, ?, ?, 'ACTIVE', 'merchant@ictu.edu.vn')`,
                [title, category, description, token_price, stock]
            );
            row = { id: ins.lastID };
        }
        utilityIds.push({ id: row.id, title, token_price });
    }

    // 4. 42 Marketplace Items (tagged with course/faculty names for keyword search)
    const itemSeeds = [
        ["Giáo trình Mạng máy tính - CNTT", "Giáo trình", "Sách in rõ đẹp, ghi chú highlight sạch sẽ", 35],
        ["Giáo trình Cấu trúc dữ liệu và Giải thuật - KHMT", "Giáo trình", "Mới 95%, đầy đủ phụ lục bài tập C++", 40],
        ["Giáo trình Hệ quản trị CSDL SQL Server - HTTT", "Giáo trình", "Bản mới nhất, không rách trang", 30],
        ["Giáo trình An toàn bảo mật thông tin - ATTT", "Giáo trình", "Kèm đề cương ôn thi cuối kỳ", 45],
        ["Giáo trình Lập trình hướng đối tượng Java - CNPM", "Giáo trình", "Sách giữ gìn cẩn thận, mới 90%", 35],
        ["Giáo trình Nguyên lý Hệ điều hành - CNTT", "Giáo trình", "Đã bọc nilon, có note phần lập lịch CPU", 32],
        ["Giáo trình Trí tuệ nhân tạo cơ bản - KHMT", "Giáo trình", "Bản xuất bản 2025, gần như mới", 50],
        ["Giáo trình Kỹ thuật lập trình C - CNTT", "Giáo trình", "Phù hợp sinh viên năm nhất", 25],
        ["Giáo trình Toán rời rạc ứng dụng - KHMT", "Giáo trình", "Kèm tập bài giải chi tiết", 28],
        ["Giáo trình Thiết kế Web HTML5/CSS3/JS - CNPM", "Giáo trình", "Đầy đủ ví dụ thực hành", 30],
        ["Tài liệu ôn thi Công nghệ Blockchain - CNTT", "Tài liệu ôn thi", "Tổng hợp slide + câu hỏi trắc nghiệm", 20],
        ["Tài liệu ôn thi Mạng máy tính CCNA - CNTT", "Tài liệu ôn thi", "Bộ lab Packet Tracer + câu hỏi phỏng vấn", 25],
        ["Tài liệu ôn thi Cơ sở dữ liệu nâng cao - HTTT", "Tài liệu ôn thi", "Có đáp án đề thi các năm 2023-2025", 18],
        ["Tài liệu ôn thi Xác suất thống kê - KHTN", "Tài liệu ôn thi", "Tóm tắt công thức + 50 bài tập mẫu", 15],
        ["Tài liệu ôn thi Giải tích 1 & 2 - KHTN", "Tài liệu ôn thi", "In đóng gáy xoắn rõ nét", 18],
        ["Tài liệu ôn thi Tiếng Anh B1 VSTEP - Ngoại ngữ", "Tài liệu ôn thi", "Full 4 kỹ năng nghe nói đọc viết", 30],
        ["Tài liệu ôn thi Kiến trúc máy tính - KTMT", "Tài liệu ôn thi", "Sơ đồ mạch + bài tập Assembly", 22],
        ["Tài liệu ôn thi Thương mại điện tử - Kinh tế số", "Tài liệu ôn thi", "Slide + case study thực tế", 20],
        ["Kit Arduino Uno R3 + Cáp USB - KTĐK", "Kit điện tử / IoT", "Hoạt động tốt, đã test nạp code", 65],
        ["Board ESP32 WiFi Bluetooth 38 chân - IoT CNTT", "Kit điện tử / IoT", "Mới 98%, tặng kèm dây jumper", 55],
        ["Combo 10 cảm biến Arduino (DHT11, siêu âm, hồng ngoại) - KTĐK", "Kit điện tử / IoT", "Đủ hộp đựng nhựa gọn gàng", 60],
        ["Mạch STM32F103C8T6 + ST-Link V2 - Nhúng KTMT", "Kit điện tử / IoT", "Phục vụ môn Hệ thống nhúng", 75],
        ["Breadboard 830 lỗ + Nguồn MB102 - Điện tử", "Kit điện tử / IoT", "Chân cắm chắc chắn, dùng 1 học kỳ", 28],
        ["Module RFID RC522 + 3 thẻ từ - IoT CNTT", "Kit điện tử / IoT", "Dùng làm đồ án điểm danh/giữ xe", 35],
        ["Màn hình OLED 0.96 inch I2C - KTĐK", "Kit điện tử / IoT", "Hiển thị sắc nét, không điểm chết", 30],
        ["Raspberry Pi Pico W - Nhúng CNTT", "Kit điện tử / IoT", "Đã hàn chân header, chạy MicroPython tốt", 85],
        ["Máy tính bỏ túi Casio FX-580VN X - Dùng chung", "Đồ học tập", "Chính hãng, còn nguyên tem, pin khỏe", 110],
        ["Chuột không dây Logitech M331 Silent - CNTT", "Đồ học tập", "Êm tay, tặng kèm pin AA mới", 90],
        ["Bàn phím cơ mini 68 phím Red Switch - CNPM", "Đồ học tập", "Gõ nhẹ, đèn LED trắng, đủ cáp Type-C", 160],
        ["Giá đỡ Laptop nhôm tản nhiệt gấp gọn - CNTT", "Đồ học tập", "Chắc chắn, vừa máy 13-16 inch", 45],
        ["Hub chuyển đổi USB-C sang HDMI + 3 USB - CNTT", "Đồ học tập", "Dùng tốt cho thuyết trình máy chiếu", 70],
        ["Tai nghe chụp tai học ngoại ngữ có mic - Ngoại ngữ", "Đồ học tập", "Đệm tai êm, lọc ồn ổn định", 65],
        ["Balo Laptop 15.6 inch chống sốc ICTU - Dùng chung", "Đồ học tập", "Mới 90%, khóa kéo mượt", 75],
        ["Đèn bàn LED chống cận 3 chế độ sáng - KTX", "Đồ học tập", "Sạc USB tiện lợi cho phòng KTX", 40],
        ["Giáo trình Đồ họa máy tính & OpenGL - ĐPT", "Giáo trình", "Dành cho sinh viên Truyền thông đa phương tiện", 38],
        ["Giáo trình Thiết kế UI/UX Figma - ĐPT", "Giáo trình", "In màu minh họa đẹp mắt", 42],
        ["Bảng vẽ điện tử Wacom One S (cũ 90%) - ĐPT", "Đồ học tập", "Đủ bút + ngòi dự phòng, vẽ mượt", 190],
        ["Giáo trình Marketing số căn bản - Kinh tế số", "Giáo trình", "Mới 95%, không viết vẽ bậy", 30],
        ["Giáo trình Kế toán doanh nghiệp số - Kinh tế số", "Giáo trình", "Kèm bộ bài tập thực hành", 32],
        ["Sách Clean Code bản tiếng Việt - CNPM", "Giáo trình", "Bìa mềm còn rất mới", 65],
        ["Sách Thiết kế hệ thống (System Design) - CNPM", "Giáo trình", "Rất hữu ích cho sinh viên năm 3-4", 75],
        ["USB 64GB Kingston 3.2 - CNTT", "Đồ học tập", "Tốc độ cao, đã format sạch sẽ", 45]
    ];

    const itemIds = [];
    for (let i = 0; i < itemSeeds.length; i++) {
        const [title, category, condition_note, price_token] = itemSeeds[i];
        const seller = studentIds[i % 30]; // first 30 students act as sellers
        let row = await db.getAsync(`SELECT id, status FROM marketplace_items WHERE title = ?`, [title]);
        if (!row) {
            const ins = await db.runAsync(
                `INSERT INTO marketplace_items (seller_student_id, title, category, condition_note, price_token, status)
                 VALUES (?, ?, ?, ?, ?, 'AVAILABLE')`,
                [seller.studentId, title, category, condition_note, price_token]
            );
            row = { id: ins.lastID, status: "AVAILABLE" };
        }
        itemIds.push({ id: row.id, title, price_token, sellerStudentId: seller.studentId });
    }

    // 5. 6 Events (4 ACTIVE, 2 CLOSED)
    const now = Date.now();
    const eventSeeds = [
        ["Hội thảo Ứng dụng Blockchain trong Giáo dục Đại học", "Khoa Công nghệ Thông tin", 30, -3600000, 14 * 86400000, "ACTIVE"],
        ["Ngày hội Việc làm ICTU Job Fair 2026", "Trung tâm Hợp tác Doanh nghiệp", 40, -3600000, 14 * 86400000, "ACTIVE"],
        ["Workshop Bảo mật Web3 & Smart Contract Audit", "CLB An toàn Thông tin ICTU", 25, -3600000, 14 * 86400000, "ACTIVE"],
        ["Chiến dịch Hiến máu Tình nguyện ICTU", "Đoàn Thanh niên - Hội Sinh viên", 50, -3600000, 14 * 86400000, "ACTIVE"],
        ["Lễ Khai giảng Năm học 2026-2027", "Phòng Công tác Học sinh Sinh viên", 20, -30 * 86400000, -29 * 86400000, "CLOSED"],
        ["Hội nghị Nghiên cứu Khoa học Sinh viên 2026", "Phòng Quản lý Khoa học", 35, -15 * 86400000, -14 * 86400000, "CLOSED"]
    ];

    const eventIds = [];
    for (const [title, organizer, reward_amount, startOffset, endOffset, status] of eventSeeds) {
        let row = await db.getAsync(`SELECT id FROM events WHERE title = ?`, [title]);
        if (!row) {
            const ins = await db.runAsync(
                `INSERT INTO events (title, organizer, reward_amount, start_time, end_time, qr_secret, status)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [
                    title,
                    organizer,
                    reward_amount,
                    new Date(now + startOffset).toISOString(),
                    new Date(now + endOffset).toISOString(),
                    generateEventSecret(),
                    status
                ]
            );
            row = { id: ins.lastID };
        }
        eventIds.push({ id: row.id, title, reward_amount });
    }

    // 6. 24 Voucher Redemptions (idempotent via deterministic tx_hash)
    for (let i = 0; i < 24; i++) {
        const txHash = deterministicTxHash(`voucher-${i}`);
        const existsVoucher = await db.getAsync(`SELECT id FROM voucher_redemptions WHERE tx_hash = ?`, [txHash]);
        if (existsVoucher) continue;

        const util = utilityIds[utilityIds.length - 1 - (i % utilityIds.length)];
        const stu = studentIds[i % studentIds.length];
        const nonce = crypto.createHash("sha256").update(`seed-voucher-nonce-${i}`).digest("hex").slice(0, 24);
        const expSec = Math.floor(Date.now() / 1000) + 30 * 86400;
        const qrObj = signQrPayload(
            { type: QR_TYPES.VOUCHER_REDEEM, refId: String(util.id), nonce, exp: expSec },
            SEED_QR_SECRET
        );
        const qrStr = JSON.stringify(qrObj);
        const qrHash = hashQrToken(qrObj);
        const status = i % 2 === 0 ? "USED" : "ISSUED";
        const usedAt = status === "USED" ? new Date(now - (i + 1) * 3600000).toISOString() : null;

        await db.runAsync(
            `INSERT OR IGNORE INTO voucher_redemptions
                (utility_id, student_id, token_spent, qr_code_hash, qr_payload, expires_at, status, tx_hash, used_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                util.id,
                stu.studentId,
                util.token_price,
                qrHash,
                qrStr,
                new Date(expSec * 1000).toISOString(),
                status,
                txHash,
                usedAt
            ]
        );
    }

    // 7. 20 Escrow Orders covering LOCKED (including 3 overdue > 72h), DISPUTED, COMPLETED, REFUNDED
    const escrowSpecs = [
        // 3 LOCKED overdue (> 80h old) for Admin 72h timeout badge testing
        { idx: 0, status: "LOCKED", ageHours: 96, itemStatus: "IN_ESCROW" },
        { idx: 1, status: "LOCKED", ageHours: 84, itemStatus: "IN_ESCROW" },
        { idx: 2, status: "LOCKED", ageHours: 76, itemStatus: "IN_ESCROW" },
        // 3 LOCKED fresh
        { idx: 3, status: "LOCKED", ageHours: 6, itemStatus: "IN_ESCROW" },
        { idx: 4, status: "LOCKED", ageHours: 12, itemStatus: "IN_ESCROW" },
        { idx: 5, status: "LOCKED", ageHours: 24, itemStatus: "IN_ESCROW" },
        // 4 DISPUTED with realistic dispute reasons
        { idx: 6, status: "DISPUTED", ageHours: 80, itemStatus: "IN_ESCROW", dispute: "Người bán giao thiếu cáp USB nạp code kèm Kit Arduino." },
        { idx: 7, status: "DISPUTED", ageHours: 48, itemStatus: "IN_ESCROW", dispute: "Sách bị rách 5 trang cuối không đúng mô tả mới 95%." },
        { idx: 8, status: "DISPUTED", ageHours: 90, itemStatus: "IN_ESCROW", dispute: "Đã quá 72 giờ nhưng người mua chưa ra điểm hẹn nhận hàng." },
        { idx: 9, status: "DISPUTED", ageHours: 36, itemStatus: "IN_ESCROW", dispute: "Cảm biến DHT11 không phản hồi khi kiểm tra tại phòng Lab." },
        // 6 COMPLETED
        { idx: 10, status: "COMPLETED", ageHours: 120, itemStatus: "SOLD" },
        { idx: 11, status: "COMPLETED", ageHours: 110, itemStatus: "SOLD" },
        { idx: 12, status: "COMPLETED", ageHours: 100, itemStatus: "SOLD" },
        { idx: 13, status: "COMPLETED", ageHours: 95, itemStatus: "SOLD" },
        { idx: 14, status: "COMPLETED", ageHours: 85, itemStatus: "SOLD" },
        { idx: 15, status: "COMPLETED", ageHours: 70, itemStatus: "SOLD" },
        // 4 REFUNDED
        { idx: 16, status: "REFUNDED", ageHours: 130, itemStatus: "AVAILABLE" },
        { idx: 17, status: "REFUNDED", ageHours: 115, itemStatus: "AVAILABLE" },
        { idx: 18, status: "REFUNDED", ageHours: 90, itemStatus: "AVAILABLE" },
        { idx: 19, status: "REFUNDED", ageHours: 60, itemStatus: "AVAILABLE" }
    ];

    for (const spec of escrowSpecs) {
        const onchainOrderId = 1000 + spec.idx;
        const item = itemIds[spec.idx];
        const buyer = studentIds[30 + (spec.idx % 20)];
        const nonce = crypto.createHash("sha256").update(`seed-escrow-nonce-${spec.idx}`).digest("hex").slice(0, 24);
        const expSec = Math.floor(Date.now() / 1000) + 14 * 86400;
        const qrObj = signQrPayload(
            { type: QR_TYPES.ESCROW_DELIVERY, refId: String(onchainOrderId), nonce, exp: expSec },
            SEED_QR_SECRET
        );
        const qrStr = JSON.stringify(qrObj);
        const qrHash = hashQrToken(qrObj);
        const createdAt = new Date(now - spec.ageHours * 3600000).toISOString();
        const settleTx = spec.status === "COMPLETED" || spec.status === "REFUNDED"
            ? deterministicTxHash(`escrow-settle-${spec.idx}`)
            : null;

        const ins = await db.runAsync(
            `INSERT OR IGNORE INTO escrow_orders
                (onchain_order_id, item_id, buyer_student_id, seller_student_id, amount,
                 delivery_qr_hash, delivery_qr_payload, dispute_reason, status, lock_tx_hash, settle_tx_hash, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                onchainOrderId,
                item.id,
                buyer.studentId,
                item.sellerStudentId,
                item.price_token,
                qrHash,
                qrStr,
                spec.dispute || null,
                spec.status,
                deterministicTxHash(`escrow-lock-${spec.idx}`),
                settleTx,
                createdAt
            ]
        );
        if (ins.changes > 0) {
            await db.runAsync(`UPDATE marketplace_items SET status = ? WHERE id = ?`, [
                spec.itemStatus,
                item.id
            ]);
        }
    }

    // 8. 25 Event Check-ins (22 CONFIRMED, 3 FAILED for retry testing)
    for (let i = 0; i < 25; i++) {
        const ev = eventIds[i % eventIds.length];
        const stu = studentIds[i % studentIds.length];
        const txStatus = i >= 22 ? "FAILED" : "CONFIRMED";
        const txHash = txStatus === "CONFIRMED" ? deterministicTxHash(`checkin-${ev.id}-${stu.studentId}`) : null;
        await db.runAsync(
            `INSERT OR IGNORE INTO event_checkins (event_id, student_id, nonce_used, tx_hash, tx_status)
             VALUES (?, ?, ?, ?, ?)`,
            [ev.id, stu.studentId, `seednonce${i}`, txHash, txStatus]
        );
    }

    // Print summary counts
    const tables = [
        "users",
        "students",
        "rewards",
        "utilities",
        "marketplace_items",
        "voucher_redemptions",
        "escrow_orders",
        "events",
        "event_checkins"
    ];

    const targetLabel = db.isTurso ? "Turso Cloud" : path.basename(db.dbPath || "datn-local.db");
    console.log(`\n=== SEED COMPLETE (${targetLabel}) ===`);
    for (const t of tables) {
        const r = await db.getAsync(`SELECT COUNT(*) AS total FROM ${t}`);
        console.log(`  ${t.padEnd(22)}: ${r.total}`);
    }
    console.log("\n=== DEMO ACCOUNTS (bcrypt hashed) ===");
    console.log(`  ADMIN     : admin / ${SEED_STAFF_PWD}`);
    console.log(`  MERCHANT  : merchant@ictu.edu.vn / ${SEED_STAFF_PWD}`);
    console.log(`  ORGANIZER : organizer@ictu.edu.vn / ${SEED_STAFF_PWD}`);
    console.log(`  TEACHER   : nvthanh@ictu.edu.vn / ${SEED_STAFF_PWD}`);
    console.log(`  STUDENTS  : dtc235180001 .. dtc235180055 / ${SEED_STUDENT_PWD}`);

    db.close();
}

seed().catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
});
