// ==========================================
// Centralized API Configuration & Detection (via web/config.js)
// ==========================================

function resolveApiBaseUrl() {
    // 1. User override via window.API_BASE_URL or localStorage
    if (typeof window !== "undefined" && window.API_BASE_URL) {
        return window.API_BASE_URL;
    }
    const stored = typeof localStorage !== "undefined" ? localStorage.getItem("API_BASE_URL") : null;
    if (stored) {
        return stored;
    }

    const cfg = (typeof window !== "undefined" && window.ICTU_CONFIG) ? window.ICTU_CONFIG : {};

    // 2. Local development detection
    if (typeof window !== "undefined" && window.location) {
        const hostname = window.location.hostname;
        const isLocal = hostname === "localhost" ||
                        hostname === "127.0.0.1" ||
                        hostname === "" ||
                        hostname === "::1";
        if (isLocal) {
            return cfg.LOCAL_API_URL || "http://localhost:3000/api";
        }
    }

    // 3. Deployed domain: use configured PROD_API_URL or same-origin /api
    return cfg.PROD_API_URL || "/api";
}

function redirectByRole(role) {
    switch (role) {
        case "ADMIN":
            window.location.href = "index.html";
            break;
        case "TEACHER":
            window.location.href = "teacher.html";
            break;
        case "MERCHANT":
            window.location.href = "merchant.html";
            break;
        case "ORGANIZER":
            window.location.href = "organizer.html";
            break;
        default:
            window.location.href = "student.html";
            break;
    }
}

function checkMerchantOrAdmin() {
    const user = getUser();
    const token = getToken();
    if (!user || !token) {
        window.location.href = "login.html";
        return null;
    }
    if (user.role !== "MERCHANT" && user.role !== "ADMIN") {
        showToast("Quyền truy cập bị từ chối: Yêu cầu vai trò Quầy dịch vụ (MERCHANT) hoặc Admin", "error");
        setTimeout(() => redirectByRole(user.role), 1000);
        return null;
    }
    return user;
}

function checkOrganizerOrAdmin() {
    const user = getUser();
    const token = getToken();
    if (!user || !token) {
        window.location.href = "login.html";
        return null;
    }
    if (user.role !== "ORGANIZER" && user.role !== "ADMIN") {
        showToast("Quyền truy cập bị từ chối: Yêu cầu vai trò Ban tổ chức (ORGANIZER) hoặc Admin", "error");
        setTimeout(() => redirectByRole(user.role), 1000);
        return null;
    }
    return user;
}

const API_BASE = resolveApiBaseUrl();
if (typeof window !== "undefined") {
    window.API_BASE = API_BASE;
}

function getToken() {
    return localStorage.getItem("token");
}

function getUser() {
    const userStr = localStorage.getItem("user");
    if (!userStr) return null;
    try {
        return JSON.parse(userStr);
    } catch (e) {
        return null;
    }
}

function authHeader() {
    const token = getToken();
    return {
        "Content-Type": "application/json",
        "Authorization": token ? "Bearer " + token : ""
    };
}

function checkAdmin() {
    const user = getUser();
    const token = getToken();

    if (!user || !token) {
        window.location.href = "login.html";
        return null;
    }

    if (user.role !== "ADMIN") {
        showToast("Quyền truy cập bị từ chối: Yêu cầu vai trò Admin", "error");
        setTimeout(() => {
            if (user.role === "TEACHER") {
                window.location.href = "teacher.html";
            } else {
                window.location.href = "student.html";
            }
        }, 1200);
        return null;
    }

    return user;
}

function checkTeacher() {
    const user = getUser();
    const token = getToken();

    if (!user || !token) {
        window.location.href = "login.html";
        return null;
    }

    if (user.role !== "TEACHER" && user.role !== "ADMIN") {
        showToast("Quyền truy cập bị từ chối: Yêu cầu vai trò Giảng viên", "error");
        setTimeout(() => {
            window.location.href = "student.html";
        }, 1200);
        return null;
    }

    return user;
}

function checkStudent() {
    const user = getUser();
    const token = getToken();

    if (!user || !token) {
        window.location.href = "login.html";
        return null;
    }

    if (user.role !== "STUDENT") {
        if (user.role === "TEACHER") {
            window.location.href = "teacher.html";
        } else {
            window.location.href = "index.html";
        }
        return null;
    }

    return user;
}

function logout() {
    localStorage.removeItem("user");
    localStorage.removeItem("token");
    localStorage.clear();
    showToast("Logged out successfully", "info");
    setTimeout(() => {
        window.location.href = "login.html";
    }, 400);
}

// ==========================================
// Lucide-style Monochrome SVG Icon Helper (Zero Emoji)
// ==========================================
function uiIcon(name, size = 16) {
    const common = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"`;
    const paths = {
        check: `<polyline points="20 6 9 17 4 12"></polyline>`,
        "check-circle": `<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline>`,
        "x-circle": `<circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line>`,
        "alert-triangle": `<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line>`,
        info: `<circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line>`,
        x: `<line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>`,
        download: `<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line>`,
        "external-link": `<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line>`,
        "file-text": `<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line>`,
        eye: `<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle>`,
        "eye-off": `<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line>`,
        copy: `<rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>`,
        lock: `<rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path>`,
        shield: `<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>`,
        paperclip: `<path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"></path>`,
        clock: `<circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline>`
    };
    return `<svg ${common}>${paths[name] || paths.info}</svg>`;
}

// ==========================================
// Unified Vietnam Date/Time Formatter (DD/MM/YYYY HH:mm:ss)
// ==========================================
function formatDateVN(value) {
    if (!value) return "--";
    let input = value;
    if (typeof input === "string") {
        const trimmed = input.trim();
        if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)) {
            input = trimmed.replace(" ", "T") + "Z";
        }
    }
    const d = new Date(input);
    if (Number.isNaN(d.getTime())) return String(value);

    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Ho_Chi_Minh",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false
    }).formatToParts(d);

    const get = (type) => (parts.find((p) => p.type === type) || {}).value || "00";
    return `${get("day")}/${get("month")}/${get("year")} ${get("hour")}:${get("minute")}:${get("second")}`;
}

function toggleMobileSidebar() {
    const sidebar = document.getElementById("adminSidebar");
    const overlay = document.getElementById("sidebarOverlay");
    if (sidebar) sidebar.classList.toggle("open");
    if (overlay) overlay.classList.toggle("active");
}

function closeMobileSidebar() {
    const sidebar = document.getElementById("adminSidebar");
    const overlay = document.getElementById("sidebarOverlay");
    if (sidebar) sidebar.classList.remove("open");
    if (overlay) overlay.classList.remove("active");
}

// ==========================================
// Toast Notification System (Monochrome SVG)
// ==========================================
function showToast(message, type = "info") {
    let container = document.getElementById("toast-container");
    if (!container) {
        container = document.createElement("div");
        container.id = "toast-container";
        container.className = "toast-container";
        document.body.appendChild(container);
    }

    const toast = document.createElement("div");
    toast.className = `toast toast-${type}`;

    let iconName = "info";
    if (type === "success") iconName = "check-circle";
    if (type === "error") iconName = "x-circle";
    if (type === "warning") iconName = "alert-triangle";

    toast.innerHTML = `
        <span class="toast-icon">${uiIcon(iconName, 16)}</span>
        <span class="toast-message">${message}</span>
        <button class="toast-close" onclick="this.parentElement.remove()" aria-label="Đóng thông báo">${uiIcon("x", 14)}</button>
    `;

    container.appendChild(toast);

    setTimeout(() => {
        toast.classList.add("toast-fade-out");
        setTimeout(() => toast.remove(), 400);
    }, 4000);
}

// ==========================================
// Formatting & Helpers
// ==========================================
function shortAddress(address) {
    if (!address) return "--";
    if (address.length <= 14) return address;
    return `${address.substring(0, 6)}...${address.substring(address.length - 4)}`;
}

function copyToClipboard(text, label = "Item") {
    if (!text) return;
    navigator.clipboard.writeText(text).then(() => {
        showToast(`Copied ${label} to clipboard!`, "success");
    }).catch(() => {
        showToast("Failed to copy", "error");
    });
}

function formatDate(dateStr) {
    return formatDateVN(dateStr);
}

// ==========================================
// API Server Configuration Helper (for Online / Vercel demo)
// ==========================================
function promptConfigApiUrl() {
    const current = localStorage.getItem("API_BASE_URL") || API_BASE;
    const input = prompt(
        `Cấu hình địa chỉ Backend API (Render):\n\nĐịa chỉ hiện tại: ${current}\n\nNhập URL Backend mới (ví dụ: https://your-backend.onrender.com/api):\n(Để trống và bấm OK để khôi phục mặc định tự động theo môi trường localhost/Render):`,
        current
    );
    if (input !== null) {
        const trimmed = input.trim();
        const defaultProd = (window.ICTU_CONFIG && window.ICTU_CONFIG.PROD_API_URL) || "";
        if (!trimmed || trimmed === "http://localhost:3000/api" || (defaultProd && trimmed === defaultProd)) {
            localStorage.removeItem("API_BASE_URL");
            alert("Đã đặt lại máy chủ API về chế độ tự động nhận diện (localhost / Render)!");
        } else {
            const cleanUrl = trimmed.replace(/\/+$/, "");
            localStorage.setItem("API_BASE_URL", cleanUrl);
            alert("Đã lưu máy chủ API mới: " + cleanUrl);
        }
        location.reload();
    }
}

// ==========================================
// Evidence File & Cryptographic Hash Utilities
// ==========================================
window.currentEvidence = {
    issue: null,
    proposal: null
};

async function computeSha256(file) {
    const arrayBuffer = await file.arrayBuffer();
    const hashBuffer = await crypto.subtle.digest("SHA-256", arrayBuffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return "0x" + hashArray.map(b => b.toString(16).padStart(2, "0")).join("");
}

function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

async function handleEvidenceFileSelect(event, type) {
    const file = event.target.files ? event.target.files[0] : null;
    if (!file) {
        clearEvidenceFile(type);
        return;
    }

    // Giới hạn dung lượng tối đa 2MB
    const MAX_SIZE = 2 * 1024 * 1024;
    if (file.size > MAX_SIZE) {
        showToast("Dung lượng tệp minh chứng vượt quá 2MB. Vui lòng chọn tệp nhỏ hơn.", "error");
        event.target.value = "";
        clearEvidenceFile(type);
        return;
    }

    try {
        const hash = await computeSha256(file);
        const dataUrl = await readFileAsDataUrl(file);

        window.currentEvidence[type] = {
            fileName: file.name,
            fileSize: file.size,
            fileData: dataUrl,
            fileHash: hash
        };

        const previewBox = document.getElementById(`${type}EvidencePreview`);
        const nameEl = document.getElementById(`${type}EvidenceFileName`);
        const sizeEl = document.getElementById(`${type}EvidenceFileSize`);
        const hashEl = document.getElementById(`${type}EvidenceFileHash`);

        if (previewBox) previewBox.style.display = "block";
        if (nameEl) nameEl.textContent = file.name;
        if (sizeEl) sizeEl.textContent = `(${Math.round(file.size / 1024)} KB)`;
        if (hashEl) hashEl.textContent = hash;

        showToast("Đã tính mã băm SHA-256 cho tệp minh chứng!", "info");
    } catch (err) {
        console.error("Error processing evidence file:", err);
        showToast("Lỗi khi xử lý tệp minh chứng", "error");
        clearEvidenceFile(type);
    }
}

function clearEvidenceFile(type) {
    if (window.currentEvidence) {
        window.currentEvidence[type] = null;
    }
    const input = document.getElementById(`${type}EvidenceFile`);
    if (input) input.value = "";
    const previewBox = document.getElementById(`${type}EvidencePreview`);
    if (previewBox) previewBox.style.display = "none";
}

function syncBodyModalLock() {
    const anyOpen = document.querySelector(".modal-overlay.active");
    document.body.classList.toggle("modal-open", Boolean(anyOpen));
}

function openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
        modal.classList.add("active");
        syncBodyModalLock();
    }
}

function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
        modal.classList.remove("active");
        syncBodyModalLock();
    }
}

function closeAllModals() {
    document.querySelectorAll(".modal-overlay.active").forEach((m) => m.classList.remove("active"));
    syncBodyModalLock();
}

function openImageInNewTab(dataUrl) {
    try {
        const arr = dataUrl.split(",");
        const mime = (arr[0].match(/:(.*?);/) || [])[1] || "image/png";
        const bstr = atob(arr[1]);
        let n = bstr.length;
        const u8arr = new Uint8Array(n);
        while (n--) u8arr[n] = bstr.charCodeAt(n);
        const blobUrl = URL.createObjectURL(new Blob([u8arr], { type: mime }));
        window.open(blobUrl, "_blank", "noopener,noreferrer");
    } catch (_) {
        window.open(dataUrl, "_blank", "noopener,noreferrer");
    }
}

function viewEvidence(item) {
    const modalBody = document.getElementById("evidenceModalBody");
    if (!modalBody) return;

    const fileName = item.name || "Tệp minh chứng đính kèm";
    const fileHash = item.hash || "Chưa có mã băm SHA-256";
    const fileData = item.data;
    const isImage = fileData && typeof fileData === "string" && fileData.startsWith("data:image/");
    const isPdf = fileData && typeof fileData === "string" && (fileData.startsWith("data:application/pdf") || (item.name && item.name.toLowerCase().endsWith(".pdf")));

    let filePreviewHtml = "";
    if (isImage) {
        filePreviewHtml = `
            <div style="margin-top: 12px; text-align: center; background: #F8FAFC; padding: 14px; border-radius: 10px; border: 1px solid #E2E8F0;">
                <img src="${fileData}" alt="Minh chứng" class="evidence-preview-img">
                <div style="margin-top: 12px; display: inline-flex; flex-wrap: wrap; justify-content: center; gap: 8px;">
                    <button type="button" class="btn btn-secondary btn-sm" onclick="openImageInNewTab('${fileData}')">${uiIcon("external-link", 15)} Mở ảnh kích thước gốc</button>
                    <a href="${fileData}" download="${fileName}" class="btn btn-primary btn-sm">${uiIcon("download", 15)} Tải ảnh minh chứng</a>
                </div>
            </div>
        `;
    } else if (fileData) {
        filePreviewHtml = `
            <div style="margin-top: 12px; background: #F8FAFC; padding: 14px; border-radius: 10px; border: 1px solid #E2E8F0; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px;">
                <div style="display: flex; align-items: center; gap: 10px;">
                    <span style="color: #1E40AF;">${uiIcon("file-text", 24)}</span>
                    <div>
                        <div style="font-weight: 600; color: #0F172A;">${fileName}</div>
                        <div style="font-size: 0.8rem; color: #475569;">${isPdf ? "Tài liệu văn bản PDF" : "Tệp minh chứng đính kèm"}</div>
                    </div>
                </div>
                <div style="display: flex; gap: 8px;">
                    ${isPdf ? `<button type="button" class="btn btn-primary btn-sm" onclick="openPdfInNewTab('${fileData}')">${uiIcon("eye", 15)} Mở xem trực tiếp</button>` : ""}
                    <a href="${fileData}" download="${fileName}" class="btn btn-secondary btn-sm">${uiIcon("download", 15)} Tải tệp về</a>
                </div>
            </div>
        `;
    } else {
        filePreviewHtml = `
            <div style="margin-top: 12px; padding: 12px; background: #F8FAFC; border-radius: 8px; border: 1px dashed #CBD5E1; font-size: 0.84rem; color: #475569; text-align: center; display: flex; align-items: center; justify-content: center; gap: 8px;">
                ${uiIcon("info", 16)}
                <span>Bản ghi lưu mã băm mật mã SHA-256 trực tiếp trên Blockchain phục vụ đối soát.</span>
            </div>
        `;
    }

    modalBody.innerHTML = `
        <div style="display: flex; flex-direction: column; gap: 14px;">
            <div style="background: #F8FAFC; padding: 12px 16px; border-radius: 8px; border: 1px solid #E2E8F0; font-size: 0.88rem;">
                <div style="margin-bottom: 6px;"><b>Sinh viên:</b> ${item.studentName ? `${item.studentName} (${item.studentId || ""})` : "--"}</div>
                <div><b>Lý do khen thưởng:</b> ${item.reason || "--"}</div>
            </div>

            <div>
                <div style="font-size: 0.78rem; font-weight: 600; color: #475569; text-transform: uppercase; margin-bottom: 6px; display: flex; align-items: center; gap: 6px;">
                    ${uiIcon("lock", 14)}
                    <span>Mã băm toàn vẹn (Cryptographic SHA-256 Hash)</span>
                </div>
                <div style="display: flex; align-items: center; gap: 8px; background: #FFFFFF; padding: 8px 12px; border-radius: 8px; border: 1px solid #E2E8F0;">
                    <code class="mono" style="word-break: break-all; font-size: 0.8rem; color: #1E40AF; font-weight: 600; flex: 1;">${fileHash}</code>
                    <button type="button" class="btn-icon" onclick="copyToClipboard('${fileHash}', 'Mã băm SHA-256')" title="Sao chép SHA-256">${uiIcon("copy", 15)}</button>
                </div>
                <small style="color: #475569; font-size: 0.76rem; margin-top: 6px; display: flex; align-items: center; gap: 5px;">
                    ${uiIcon("shield", 13)}
                    <span>Mã băm SHA-256 đảm bảo tệp minh chứng gốc không thể bị chỉnh sửa hay làm giả sau khi nộp.</span>
                </small>
            </div>

            ${filePreviewHtml}
        </div>
    `;

    openModal("evidenceModal");
}

function openPdfInNewTab(dataUrl) {
    try {
        const arr = dataUrl.split(",");
        const mime = (arr[0].match(/:(.*?);/) || [])[1] || "application/pdf";
        const bstr = atob(arr[1]);
        let n = bstr.length;
        const u8arr = new Uint8Array(n);
        while (n--) {
            u8arr[n] = bstr.charCodeAt(n);
        }
        const blob = new Blob([u8arr], { type: mime });
        const blobUrl = URL.createObjectURL(blob);
        window.open(blobUrl, "_blank");
    } catch (e) {
        window.open(dataUrl, "_blank");
    }
}

// Tự động hiển thị API Base trên badge và gắn sự kiện Escape / click backdrop đóng modal
document.addEventListener("DOMContentLoaded", () => {
    const el = document.getElementById("displayApiBase");
    if (el) {
        el.textContent = API_BASE;
        el.title = API_BASE;
        if (el.parentElement) el.parentElement.title = API_BASE;
    }

    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
            closeAllModals();
        }
    });

    document.addEventListener("click", (e) => {
        if (e.target && e.target.classList && e.target.classList.contains("modal-overlay") && e.target.classList.contains("active")) {
            e.target.classList.remove("active");
            syncBodyModalLock();
        }
    });
});