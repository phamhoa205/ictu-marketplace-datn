// ==========================================================
// Organizer Portal Logic (web/organizer.js)
// Roles: ORGANIZER, ADMIN
// ==========================================================

const organizerUser = checkOrganizerOrAdmin();
const EVENTS_API = `${API_BASE}/events`;
const QR_EVENT_API = `${API_BASE}/qr/event`;
const QR_REFRESH_SECONDS = 18;

let eventsCache = [];
let qrPollTimer = null;
let countdownTimer = null;
let checkinPollTimer = null;
let countdownLeft = QR_REFRESH_SECONDS;
let lastQrPayloadStr = "";

document.addEventListener("DOMContentLoaded", () => {
    if (!organizerUser) return;

    const nameEl = document.getElementById("organizerHeaderName");
    const roleEl = document.getElementById("organizerHeaderRole");
    const avatarEl = document.getElementById("organizerAvatar");
    if (nameEl) nameEl.textContent = organizerUser.name || organizerUser.username;
    if (roleEl) roleEl.textContent = organizerUser.role;
    if (avatarEl) avatarEl.textContent = (organizerUser.name || "O").substring(0, 1).toUpperCase();

    if (organizerUser.role === "ADMIN") {
        const quick = document.getElementById("adminQuickLinks");
        if (quick) quick.style.display = "block";
    }

    loadEvents();
});

function escapeHtml(str) {
    return String(str || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function switchOrganizerTab(tabName) {
    ["events", "projector", "checkins"].forEach((t) => {
        const sec = document.getElementById(`tab-${t}`);
        if (sec) sec.style.display = t === tabName ? "block" : "none";
    });
    document.querySelectorAll(".sidebar-nav-item[data-tab]").forEach((btn) => {
        btn.classList.toggle("active", btn.getAttribute("data-tab") === tabName);
    });

    closeMobileSidebar();
    window.scrollTo(0, 0);

    const titles = {
        events: "Danh sách Sự kiện ICTU",
        projector: "Chiếu QR Điểm danh Động (18s)",
        checkins: "Danh sách Điểm danh Trực tiếp"
    };
    const titleEl = document.getElementById("organizerSectionTitle");
    if (titleEl) titleEl.textContent = titles[tabName] || "Sự kiện ICTU";

    stopProjectorTimers();
    stopCheckinPoll();

    if (tabName === "events") loadEvents();
    if (tabName === "projector") startProjectorForSelected();
    if (tabName === "checkins") {
        loadEventCheckins();
        checkinPollTimer = setInterval(loadEventCheckins, 8000);
    }
}

function stopProjectorTimers() {
    if (qrPollTimer) clearInterval(qrPollTimer);
    if (countdownTimer) clearInterval(countdownTimer);
    qrPollTimer = null;
    countdownTimer = null;
}

function stopCheckinPoll() {
    if (checkinPollTimer) clearInterval(checkinPollTimer);
    checkinPollTimer = null;
}

// ==========================================================
// 1. EVENTS CRUD
// ==========================================================
async function loadEvents() {
    const tbody = document.getElementById("eventsTableBody");
    if (!tbody) return;

    try {
        const res = await fetch(EVENTS_API, { headers: authHeader() });
        const data = await res.json();
        if (!res.ok) {
            tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--danger);">${escapeHtml(data.error || "Lỗi tải sự kiện")}</td></tr>`;
            return;
        }

        eventsCache = data.events || [];
        populateEventSelectors();

        if (eventsCache.length === 0) {
            tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:2rem;">Chưa có sự kiện nào.</td></tr>`;
            return;
        }

        tbody.innerHTML = eventsCache
            .map((ev) => {
                const isActive = ev.status === "ACTIVE";
                const badge = isActive
                    ? `<span class="badge badge-success">ACTIVE</span>`
                    : `<span class="badge badge-danger">CLOSED</span>`;
                return `
                    <tr>
                        <td class="mono cell-nowrap">#${ev.id}</td>
                        <td style="min-width:220px;"><strong>${escapeHtml(ev.title)}</strong></td>
                        <td>${escapeHtml(ev.organizer)}</td>
                        <td class="mono cell-nowrap"><strong>+${Number(ev.reward_amount).toLocaleString()} ICTU</strong></td>
                        <td class="cell-nowrap" style="font-size:0.82rem;">${escapeHtml(formatDateVN(ev.start_time))}<br>→ ${escapeHtml(formatDateVN(ev.end_time))}</td>
                        <td class="cell-nowrap">${badge}</td>
                        <td class="cell-nowrap">
                            <div class="table-actions">
                                <button class="btn btn-primary btn-sm" onclick="openProjector(${ev.id})" ${isActive ? "" : "disabled"}>Chiếu QR</button>
                                <button class="btn btn-secondary btn-sm" onclick="openEventModal(${ev.id})">Sửa</button>
                            </div>
                        </td>
                    </tr>
                `;
            })
            .join("");
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--danger);">Lỗi kết nối: ${escapeHtml(err.message)}</td></tr>`;
    }
}

function populateEventSelectors() {
    const projSel = document.getElementById("projectorEventSelect");
    const chkSel = document.getElementById("checkinEventSelect");

    const activeOpts = eventsCache
        .filter((e) => e.status === "ACTIVE")
        .map((e) => `<option value="${e.id}">#${e.id} — ${escapeHtml(e.title)} (+${e.reward_amount} ICTU)</option>`)
        .join("");

    const allOpts = eventsCache
        .map((e) => `<option value="${e.id}">#${e.id} — ${escapeHtml(e.title)} (${e.status})</option>`)
        .join("");

    if (projSel) projSel.innerHTML = activeOpts || `<option value="">Không có sự kiện ACTIVE</option>`;
    if (chkSel) chkSel.innerHTML = allOpts || `<option value="">Chưa có sự kiện</option>`;
}

function toDatetimeLocal(isoStr) {
    if (!isoStr) return "";
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return "";
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function openEventModal(id = null) {
    const modal = document.getElementById("eventModal");
    document.getElementById("evEditId").value = id || "";
    const titleEl = document.getElementById("eventModalTitle");

    if (id) {
        const ev = eventsCache.find((x) => x.id === id);
        if (!ev) return;
        titleEl.textContent = `Cập nhật Sự kiện #${id}`;
        document.getElementById("evTitle").value = ev.title || "";
        document.getElementById("evOrganizer").value = ev.organizer || "";
        document.getElementById("evReward").value = ev.reward_amount;
        document.getElementById("evStatus").value = ev.status || "ACTIVE";
        document.getElementById("evStart").value = toDatetimeLocal(ev.start_time);
        document.getElementById("evEnd").value = toDatetimeLocal(ev.end_time);
    } else {
        titleEl.textContent = "Tạo Sự kiện Mới";
        const now = new Date();
        const later = new Date(now.getTime() + 4 * 3600 * 1000);
        document.getElementById("evTitle").value = "";
        document.getElementById("evOrganizer").value = organizerUser.name || "Đoàn Thanh niên ICTU";
        document.getElementById("evReward").value = "25";
        document.getElementById("evStatus").value = "ACTIVE";
        document.getElementById("evStart").value = toDatetimeLocal(now.toISOString());
        document.getElementById("evEnd").value = toDatetimeLocal(later.toISOString());
    }

    openModal("eventModal");
}

function closeEventModal() {
    closeModal("eventModal");
}

async function handleEventSubmit(event) {
    event.preventDefault();
    const id = document.getElementById("evEditId").value;
    const payload = {
        title: document.getElementById("evTitle").value.trim(),
        organizer: document.getElementById("evOrganizer").value.trim(),
        reward_amount: parseInt(document.getElementById("evReward").value, 10),
        status: document.getElementById("evStatus").value,
        start_time: new Date(document.getElementById("evStart").value).toISOString(),
        end_time: new Date(document.getElementById("evEnd").value).toISOString()
    };

    try {
        const res = await fetch(id ? `${EVENTS_API}/${id}` : EVENTS_API, {
            method: id ? "PUT" : "POST",
            headers: authHeader(),
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) {
            showToast(data.error || "Lưu sự kiện thất bại", "error");
            return;
        }
        showToast(id ? "Đã cập nhật sự kiện" : "Đã tạo sự kiện mới", "success");
        closeEventModal();
        loadEvents();
    } catch (err) {
        showToast("Lỗi kết nối: " + err.message, "error");
    }
}

// ==========================================================
// 2. DYNAMIC QR PROJECTOR (18s ROTATION)
// ==========================================================
function openProjector(eventId) {
    const sel = document.getElementById("projectorEventSelect");
    if (sel) sel.value = String(eventId);
    switchOrganizerTab("projector");
}

async function startProjectorForSelected() {
    stopProjectorTimers();
    const eventId = document.getElementById("projectorEventSelect")?.value;
    const canvas = document.getElementById("dynamicQrCanvas");
    if (!eventId) {
        if (canvas) canvas.innerHTML = `<span style="color:var(--text-muted);">Chưa chọn sự kiện ACTIVE</span>`;
        return;
    }

    await fetchAndRenderEventQr(eventId);
    qrPollTimer = setInterval(() => fetchAndRenderEventQr(eventId), QR_REFRESH_SECONDS * 1000);
    countdownTimer = setInterval(() => {
        countdownLeft = Math.max(0, countdownLeft - 1);
        updateCountdownUi();
    }, 1000);
}

async function fetchAndRenderEventQr(eventId) {
    try {
        const res = await fetch(`${QR_EVENT_API}/${eventId}/current`, { headers: authHeader() });
        const data = await res.json();
        if (!res.ok) {
            showToast(data.error || "Không thể phát mã QR sự kiện", "error");
            return;
        }

        document.getElementById("projectorEventTitle").textContent = data.title || `Sự kiện #${eventId}`;
        document.getElementById("projectorRewardBadge").textContent = `+${Number(data.rewardAmount || 0).toLocaleString()} ICTU`;

        lastQrPayloadStr = JSON.stringify(data.qrPayload);
        const canvas = document.getElementById("dynamicQrCanvas");
        canvas.innerHTML = "";

        if (typeof QRCode !== "undefined") {
            new QRCode(canvas, {
                text: lastQrPayloadStr,
                width: 260,
                height: 260,
                colorDark: "#0F2A4A",
                colorLight: "#ffffff",
                correctLevel: QRCode.CorrectLevel.M
            });
        } else {
            canvas.innerHTML = `<pre class="mono" style="font-size:0.75rem;max-width:260px;overflow:auto;">${escapeHtml(lastQrPayloadStr)}</pre>`;
        }

        countdownLeft = QR_REFRESH_SECONDS;
        updateCountdownUi();
    } catch (err) {
        showToast("Lỗi tải mã QR động: " + err.message, "error");
    }
}

function updateCountdownUi() {
    const lbl = document.getElementById("qrCountdownLabel");
    const bar = document.getElementById("qrCountdownBar");
    if (lbl) lbl.textContent = `${countdownLeft}s`;
    if (bar) bar.style.width = `${Math.round((countdownLeft / QR_REFRESH_SECONDS) * 100)}%`;
}

function copyCurrentEventQr() {
    if (!lastQrPayloadStr) {
        showToast("Chưa có mã QR để sao chép", "warning");
        return;
    }
    copyToClipboard(lastQrPayloadStr, "JSON QR Điểm danh");
}

function toggleProjectorFullscreen() {
    const card = document.getElementById("projectorCard");
    if (!card) return;
    if (!document.fullscreenElement) {
        card.requestFullscreen?.().catch(() => {});
    } else {
        document.exitFullscreen?.().catch(() => {});
    }
}

// ==========================================================
// 3. LIVE CHECK-INS LIST
// ==========================================================
async function loadEventCheckins() {
    const tbody = document.getElementById("checkinsTableBody");
    const eventId = document.getElementById("checkinEventSelect")?.value;
    if (!tbody || !eventId) return;

    try {
        const res = await fetch(`${EVENTS_API}/${eventId}/checkins`, { headers: authHeader() });
        const data = await res.json();
        const list = data.checkins || [];

        if (list.length === 0) {
            tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:2rem;color:var(--text-muted);">Chưa có sinh viên nào điểm danh sự kiện này.</td></tr>`;
            return;
        }

        tbody.innerHTML = list
            .map((c) => {
                let badge = `<span class="badge badge-warning">${escapeHtml(c.tx_status)}</span>`;
                if (c.tx_status === "CONFIRMED") badge = `<span class="badge badge-success">CONFIRMED</span>`;
                if (c.tx_status === "FAILED") badge = `<span class="badge badge-danger">FAILED</span>`;
                return `
                    <tr>
                        <td class="mono cell-nowrap">#${c.id}</td>
                        <td class="mono cell-nowrap"><strong>${escapeHtml(c.student_id)}</strong></td>
                        <td>${escapeHtml(c.student_name || "--")}</td>
                        <td class="cell-nowrap">${escapeHtml(formatDateVN(c.checked_in_at))}</td>
                        <td class="cell-nowrap">${badge}</td>
                        <td class="mono cell-nowrap">${c.tx_hash ? shortAddress(c.tx_hash) : "--"}</td>
                    </tr>
                `;
            })
            .join("");
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--danger);">Lỗi tải điểm danh: ${escapeHtml(err.message)}</td></tr>`;
    }
}
