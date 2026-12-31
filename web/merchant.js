// ==========================================================
// Merchant Portal Logic (web/merchant.js)
// Roles: MERCHANT, ADMIN
// ==========================================================

const merchantUser = checkMerchantOrAdmin();
const UTILITIES_API = `${API_BASE}/utilities`;
const QR_VERIFY_API = `${API_BASE}/qr/verify`;

let utilitiesCache = [];
let html5QrScanner = null;
let scannerRunning = false;

document.addEventListener("DOMContentLoaded", () => {
    if (!merchantUser) return;

    const nameEl = document.getElementById("merchantHeaderName");
    const roleEl = document.getElementById("merchantHeaderRole");
    const avatarEl = document.getElementById("merchantAvatar");
    if (nameEl) nameEl.textContent = merchantUser.name || merchantUser.username;
    if (roleEl) roleEl.textContent = merchantUser.role;
    if (avatarEl) avatarEl.textContent = (merchantUser.name || "M").substring(0, 1).toUpperCase();

    if (merchantUser.role === "ADMIN") {
        const quick = document.getElementById("adminQuickLinks");
        if (quick) quick.style.display = "block";
    }

    const dateInput = document.getElementById("historyDateInput");
    if (dateInput) dateInput.value = new Date().toISOString().slice(0, 10);

    loadUtilities();
});

function switchMerchantTab(tabName) {
    ["utilities", "scanner", "history"].forEach((t) => {
        const sec = document.getElementById(`tab-${t}`);
        if (sec) sec.style.display = t === tabName ? "block" : "none";
    });
    document.querySelectorAll(".sidebar-nav-item[data-tab]").forEach((btn) => {
        btn.classList.toggle("active", btn.getAttribute("data-tab") === tabName);
    });

    closeMobileSidebar();
    window.scrollTo(0, 0);

    const titles = {
        utilities: "Quản lý Tiện ích & Tồn kho",
        scanner: "Quét / Đối soát Voucher QR",
        history: "Lịch sử Đối soát trong ngày"
    };
    const titleEl = document.getElementById("merchantSectionTitle");
    if (titleEl) titleEl.textContent = titles[tabName] || "Quầy Dịch Vụ";

    if (tabName !== "scanner" && scannerRunning) {
        stopQrScanner();
    }
    if (tabName === "utilities") loadUtilities();
    if (tabName === "history") loadRedemptionHistory();
}

function escapeHtml(str) {
    return String(str || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

// ==========================================================
// 1. UTILITIES CRUD
// ==========================================================
async function loadUtilities() {
    const tbody = document.getElementById("utilitiesTableBody");
    if (!tbody) return;

    const q = (document.getElementById("utilSearchInput")?.value || "").trim();
    const status = document.getElementById("utilStatusFilter")?.value || "";
    const params = new URLSearchParams({ limit: "100" });
    if (q) params.set("q", q);
    if (status) params.set("status", status);

    try {
        const res = await fetch(`${UTILITIES_API}?${params.toString()}`, { headers: authHeader() });
        const data = await res.json();
        if (!res.ok) {
            tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--danger);">${escapeHtml(data.error || "Lỗi tải tiện ích")}</td></tr>`;
            return;
        }

        utilitiesCache = data.items || [];
        if (utilitiesCache.length === 0) {
            tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:2rem;color:var(--text-secondary);">Chưa có tiện ích nào.</td></tr>`;
            return;
        }

        tbody.innerHTML = utilitiesCache
            .map((u) => {
                const isActive = u.status === "ACTIVE";
                const badge = isActive
                    ? `<span class="badge badge-success">ACTIVE</span>`
                    : `<span class="badge badge-danger">INACTIVE</span>`;
                const nextStatus = isActive ? "INACTIVE" : "ACTIVE";
                const toggleLabel = isActive ? "Tạm ngưng" : "Mở lại";
                return `
                    <tr>
                        <td class="mono cell-nowrap">#${u.id}</td>
                        <td style="min-width:220px;"><strong>${escapeHtml(u.title)}</strong>${u.description ? `<br><small style="color:var(--text-secondary);">${escapeHtml(u.description)}</small>` : ""}</td>
                        <td class="cell-nowrap"><span class="badge badge-neutral">${escapeHtml(u.category)}</span></td>
                        <td class="mono cell-nowrap"><strong>${Number(u.token_price).toLocaleString()} ICTU</strong></td>
                        <td class="mono cell-nowrap">${u.stock}</td>
                        <td class="cell-nowrap">${badge}</td>
                        <td class="cell-nowrap">
                            <div class="table-actions">
                                <button class="btn btn-secondary btn-sm" onclick="openUtilityModal(${u.id})">Sửa</button>
                                <button class="btn ${isActive ? "btn-danger" : "btn-primary"} btn-sm" onclick="toggleUtilityStatus(${u.id}, '${nextStatus}')">${toggleLabel}</button>
                            </div>
                        </td>
                    </tr>
                `;
            })
            .join("");
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--danger);">Lỗi kết nối máy chủ: ${escapeHtml(err.message)}</td></tr>`;
    }
}

function openUtilityModal(id = null) {
    const titleEl = document.getElementById("utilityModalTitle");
    document.getElementById("utilEditId").value = id || "";

    if (id) {
        const u = utilitiesCache.find((x) => x.id === id);
        if (!u) return;
        titleEl.textContent = `Cập nhật Tiện ích #${id}`;
        document.getElementById("utilTitle").value = u.title || "";
        document.getElementById("utilCategory").value = u.category || "Gửi xe";
        document.getElementById("utilPrice").value = u.token_price;
        document.getElementById("utilStock").value = u.stock;
        document.getElementById("utilDescription").value = u.description || "";
        document.getElementById("utilImageUrl").value = u.image_url || "";
    } else {
        titleEl.textContent = "Thêm Tiện ích Mới";
        document.getElementById("utilTitle").value = "";
        document.getElementById("utilCategory").value = "Gửi xe";
        document.getElementById("utilPrice").value = "";
        document.getElementById("utilStock").value = "50";
        document.getElementById("utilDescription").value = "";
        document.getElementById("utilImageUrl").value = "";
    }

    openModal("utilityModal");
}

function closeUtilityModal() {
    closeModal("utilityModal");
}

async function handleUtilitySubmit(event) {
    event.preventDefault();
    const id = document.getElementById("utilEditId").value;
    const payload = {
        title: document.getElementById("utilTitle").value.trim(),
        category: document.getElementById("utilCategory").value,
        token_price: parseInt(document.getElementById("utilPrice").value, 10),
        stock: parseInt(document.getElementById("utilStock").value, 10),
        description: document.getElementById("utilDescription").value.trim(),
        image_url: document.getElementById("utilImageUrl").value.trim() || null
    };

    try {
        const url = id ? `${UTILITIES_API}/${id}` : UTILITIES_API;
        const method = id ? "PUT" : "POST";
        const res = await fetch(url, {
            method,
            headers: authHeader(),
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) {
            showToast(data.error || "Lưu tiện ích thất bại", "error");
            return;
        }
        showToast(id ? "Đã cập nhật tiện ích" : "Đã thêm tiện ích mới", "success");
        closeUtilityModal();
        loadUtilities();
    } catch (err) {
        showToast("Lỗi kết nối: " + err.message, "error");
    }
}

async function toggleUtilityStatus(id, nextStatus) {
    try {
        const res = await fetch(`${UTILITIES_API}/${id}/status`, {
            method: "PATCH",
            headers: authHeader(),
            body: JSON.stringify({ status: nextStatus })
        });
        const data = await res.json();
        if (!res.ok) {
            showToast(data.error || "Cập nhật trạng thái thất bại", "error");
            return;
        }
        showToast(`Đã chuyển trạng thái tiện ích #${id} sang ${nextStatus}`, "success");
        loadUtilities();
    } catch (err) {
        showToast("Lỗi kết nối: " + err.message, "error");
    }
}

// ==========================================================
// 2. VOUCHER QR SCANNER & MANUAL VERIFY
// ==========================================================
async function startQrScanner() {
    const statusEl = document.getElementById("camStatusText");
    if (typeof Html5Qrcode === "undefined") {
        if (statusEl) statusEl.textContent = "Thư viện camera chưa tải xong. Vui lòng dùng ô dán JSON bên phải.";
        return;
    }

    try {
        if (!html5QrScanner) {
            html5QrScanner = new Html5Qrcode("qrReaderBox");
        }
        await html5QrScanner.start(
            { facingMode: "environment" },
            { fps: 10, qrbox: { width: 220, height: 220 } },
            async (decodedText) => {
                document.getElementById("manualQrInput").value = decodedText;
                await stopQrScanner();
                await submitQrVerification(decodedText);
            },
            () => {}
        );
        scannerRunning = true;
        document.getElementById("btnStartCam").disabled = true;
        document.getElementById("btnStopCam").disabled = false;
        if (statusEl) statusEl.textContent = "Camera đang hoạt động — đưa mã QR voucher vào khung hình.";
    } catch (err) {
        if (statusEl) statusEl.textContent = "Không thể mở camera (" + err.message + "). Hãy dùng ô dán JSON thủ công.";
    }
}

async function stopQrScanner() {
    if (html5QrScanner && scannerRunning) {
        try {
            await html5QrScanner.stop();
        } catch (_) {}
    }
    scannerRunning = false;
    const startBtn = document.getElementById("btnStartCam");
    const stopBtn = document.getElementById("btnStopCam");
    if (startBtn) startBtn.disabled = false;
    if (stopBtn) stopBtn.disabled = true;
}

function verifyManualQr() {
    const raw = (document.getElementById("manualQrInput")?.value || "").trim();
    if (!raw) {
        showToast("Vui lòng dán chuỗi JSON mã QR voucher", "warning");
        return;
    }
    submitQrVerification(raw);
}

function clearVerifyResult() {
    document.getElementById("manualQrInput").value = "";
    const box = document.getElementById("verifyResultBox");
    if (box) box.style.display = "none";
}

async function submitQrVerification(rawText) {
    const box = document.getElementById("verifyResultBox");
    let parsedPayload;
    try {
        parsedPayload = JSON.parse(rawText);
    } catch (_) {
        renderVerifyBox("error", "Định dạng QR không hợp lệ", "Chuỗi đầu vào không phải JSON hợp lệ.");
        return;
    }

    try {
        const res = await fetch(QR_VERIFY_API, {
            method: "POST",
            headers: authHeader(),
            body: JSON.stringify({ qrPayload: parsedPayload })
        });
        const data = await res.json();

        if (res.status === 200 && data.success) {
            const v = data.voucher || {};
            renderVerifyBox(
                "success",
                "ĐỐI SOÁT THÀNH CÔNG (200 OK)",
                `<strong>Tiện ích:</strong> ${escapeHtml(v.utility_title || "")}<br>
                 <strong>Sinh viên:</strong> ${escapeHtml(v.student_id || "")}<br>
                 <strong>Giá trị:</strong> ${Number(v.token_spent || 0).toLocaleString()} ICTU<br>
                 <strong>Thời điểm quét:</strong> ${escapeHtml(formatDateVN(v.used_at || new Date().toISOString()))}`
            );
            showToast("Đối soát voucher thành công!", "success");
        } else if (res.status === 409) {
            renderVerifyBox(
                "warning",
                "VOUCHER ĐÃ ĐƯỢC SỬ DỤNG (409 Conflict)",
                `${escapeHtml(data.error || "Voucher đã được đối soát trước đó.")}<br>
                 <strong>Trạng thái hiện tại:</strong> ${escapeHtml(data.status || "USED")}<br>
                 <strong>Thời điểm sử dụng cũ:</strong> ${escapeHtml(data.used_at ? formatDateVN(data.used_at) : "Không rõ")}`
            );
            showToast("Cảnh báo: Voucher đã được quét trước đó!", "warning");
        } else {
            renderVerifyBox(
                "error",
                `TỪ CHỐI ĐỐI SOÁT (HTTP ${res.status})`,
                escapeHtml(data.error || "Mã QR không hợp lệ hoặc không đủ quyền.")
            );
            showToast(data.error || "Đối soát thất bại", "error");
        }
    } catch (err) {
        renderVerifyBox("error", "LỖI KẾT NỐI", escapeHtml(err.message));
    }

    if (box) box.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function renderVerifyBox(kind, title, htmlBody) {
    const box = document.getElementById("verifyResultBox");
    if (!box) return;
    const palette = {
        success: { bg: "#DCFCE7", border: "#86EFAC", color: "#166534", icon: "check-circle" },
        warning: { bg: "#FEF3C7", border: "#FCD34D", color: "#92400E", icon: "alert-triangle" },
        error: { bg: "#FEE2E2", border: "#FCA5A5", color: "#991B1B", icon: "x-circle" }
    }[kind];

    box.style.display = "block";
    box.style.background = palette.bg;
    box.style.borderColor = palette.border;
    box.style.color = palette.color;
    box.innerHTML = `<div style="font-weight:700;margin-bottom:6px;display:flex;align-items:center;gap:6px;">${uiIcon(palette.icon, 16)}<span>${title}</span></div><div style="font-size:0.9rem;line-height:1.6;">${htmlBody}</div>`;
}

// ==========================================================
// 3. REDEMPTION HISTORY
// ==========================================================
async function loadRedemptionHistory() {
    const tbody = document.getElementById("redemptionHistoryBody");
    if (!tbody) return;

    const date = document.getElementById("historyDateInput")?.value || "";
    const status = document.getElementById("historyStatusFilter")?.value || "";
    const params = new URLSearchParams();
    if (date) params.set("date", date);
    if (status) params.set("status", status);

    try {
        const res = await fetch(`${UTILITIES_API}/redemptions/history?${params.toString()}`, {
            headers: authHeader()
        });
        const data = await res.json();
        const rows = data.history || [];

        if (rows.length === 0) {
            tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:2rem;color:var(--text-secondary);">Không có lượt đối soát nào trong ngày chọn.</td></tr>`;
            return;
        }

        tbody.innerHTML = rows
            .map((r) => {
                const badge =
                    r.status === "USED"
                        ? `<span class="badge badge-success">USED</span>`
                        : `<span class="badge badge-warning">${escapeHtml(r.status)}</span>`;
                return `
                    <tr>
                        <td class="mono cell-nowrap">#${r.id}</td>
                        <td style="min-width:200px;">${escapeHtml(r.utility_title)}</td>
                        <td class="mono cell-nowrap">${escapeHtml(r.student_id)}</td>
                        <td class="mono cell-nowrap">${Number(r.token_spent).toLocaleString()} ICTU</td>
                        <td class="cell-nowrap">${badge}</td>
                        <td class="cell-nowrap">${escapeHtml(formatDateVN(r.redeemed_at))}</td>
                        <td class="cell-nowrap">${r.used_at ? escapeHtml(formatDateVN(r.used_at)) : "--"}</td>
                    </tr>
                `;
            })
            .join("");
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--danger);">Lỗi tải lịch sử: ${escapeHtml(err.message)}</td></tr>`;
    }
}
