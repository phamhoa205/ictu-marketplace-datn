// ==========================================
// Student Portal Application Logic (student.js)
// ==========================================

const studentUser = checkStudent();

const REWARD_API = `${API_BASE}/reward`;
const STUDENT_API = `${API_BASE}/student`;

let currentStudentProfile = null;
let currentRewardsList = [];

// ==========================================
// Initialization
// ==========================================
async function initStudentApp() {
    await refreshStudentData();
}

async function refreshStudentData() {
    await loadStudentProfile();
    await loadStudentBalance();
    await loadStudentRewards();
    await loadStudentWalletSummary();
    await loadStudentMarketplace();
}

// ==========================================
// Load Student Profile
// ==========================================
async function loadStudentProfile() {
    try {
        const response = await fetch(`${STUDENT_API}/profile`, {
            headers: authHeader()
        });

        if (!response.ok) {
            const errData = await response.json();
            showToast(errData.error || "Không thể tải hồ sơ sinh viên", "error");
            return;
        }

        const student = await response.json();
        currentStudentProfile = student;

        // Header info
        const headerName = document.getElementById("studentHeaderName");
        const headerId = document.getElementById("studentHeaderId");
        const avatar = document.getElementById("studentAvatar");
        if (headerName) headerName.textContent = student.name;
        if (headerId) headerId.textContent = student.studentId;
        if (avatar) avatar.textContent = (student.name || "S").substring(0, 1).toUpperCase();

        // Profile Card
        const profileNameEl = document.getElementById("profileName");
        const profileSubEl = document.getElementById("profileIdAndEmail");
        const countEl = document.getElementById("profileRewardCount");
        const walletEl = document.getElementById("walletAddressFull");
        const walletRawInput = document.getElementById("walletRaw");

        if (profileNameEl) profileNameEl.textContent = student.name;
        if (profileSubEl) profileSubEl.textContent = `Mã SV: ${student.studentId} • ${student.email || "Chưa cập nhật email"}`;
        if (countEl) countEl.textContent = student.rewardCount || 0;
        if (walletEl) walletEl.textContent = student.wallet;
        if (walletRawInput) walletRawInput.value = student.wallet;

    } catch (error) {
        console.error("Load profile error:", error);
    }
}

// ==========================================
// Load Token Balance
// ==========================================
async function loadStudentBalance() {
    const balanceEl = document.getElementById("profileBalance");
    if (!balanceEl) return;

    balanceEl.textContent = "Đang tải...";

    try {
        const response = await fetch(`${REWARD_API}/my-balance`, {
            headers: authHeader()
        });

        const data = await response.json();

        if (response.ok && data.balance !== undefined) {
            balanceEl.textContent = `${Number(data.balance).toLocaleString()} ICTU`;
        } else {
            balanceEl.textContent = "0 ICTU";
        }
    } catch (error) {
        console.error("Load balance error:", error);
        balanceEl.textContent = "0 ICTU";
    }
}

// ==========================================
// Load Reward History
// ==========================================
async function loadStudentRewards() {
    const table = document.getElementById("studentRewardTable");
    if (!table) return;

    try {
        const response = await fetch(`${REWARD_API}/my-history`, {
            headers: authHeader()
        });

        if (!response.ok) {
            table.innerHTML = `
                <tr>
                    <td colspan="6" style="text-align: center; color: var(--danger); padding: 2rem;">
                        Lỗi khi tải lịch sử khen thưởng
                    </td>
                </tr>
            `;
            return;
        }

        const rewards = await response.json();
        currentRewardsList = Array.isArray(rewards) ? rewards : [];

        if (currentRewardsList.length === 0) {
            table.innerHTML = `
                <tr>
                    <td colspan="6" style="text-align: center; color: var(--text-muted); padding: 2.5rem;">
                        Chưa có phần thưởng nào. Hãy tích cực tham gia nghiên cứu khoa học & phong trào học tập nhé!
                    </td>
                </tr>
            `;
            return;
        }

        table.innerHTML = currentRewardsList.map(item => {
            let evidenceBtn = "";
            if (item.evidence_name || item.evidence_hash) {
                evidenceBtn = `
                    <div style="margin-top: 4px;">
                        <button class="btn btn-secondary btn-sm" onclick="viewEvidence(${JSON.stringify({
                            name: item.evidence_name,
                            hash: item.evidence_hash,
                            data: item.evidence_data,
                            studentName: currentStudentProfile ? currentStudentProfile.name : "Sinh viên",
                            studentId: currentStudentProfile ? currentStudentProfile.studentId : "--",
                            reason: item.reason
                        }).replace(/"/g, '&quot;')})" style="padding: 2px 8px; font-size: 0.74rem; border-color: var(--primary); color: var(--primary); display: inline-flex; align-items: center; gap: 4px;">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"></path>
                            </svg>
                            <span>Xem minh chứng</span>
                        </button>
                    </div>
                `;
            }

            return `
            <tr>
                <td>
                    <span class="badge badge-token" style="font-size: 0.88rem;">
                        +${item.amount} ICTU
                    </span>
                </td>
                <td>
                    <div><strong>${item.reason || "Khen thưởng học tập"}</strong></div>
                    ${evidenceBtn}
                </td>
                <td>
                    <div style="display: flex; align-items: center; gap: 6px;">
                        <a href="https://ibn.ictu.edu.vn/explorer" target="_blank" rel="noopener noreferrer" class="mono recent-tx-link" title="Xem trên IBN Explorer">${shortAddress(item.transactionHash)} ↗</a>
                        <button class="btn-copy-icon" onclick="copyToClipboard('${item.transactionHash}', 'Mã Tx Hash')" title="Sao chép Tx Hash">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                            </svg>
                        </button>
                    </div>
                </td>
                <td style="font-size: 0.85rem; color: var(--text-secondary);">${formatDate(item.createdAt)}</td>
                <td>
                    <span class="badge badge-success">
                        Đã xác nhận
                    </span>
                </td>
                <td>
                    <button class="btn btn-secondary btn-sm" onclick="viewReceipt(${JSON.stringify(item).replace(/"/g, '&quot;')})" style="display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px;">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                            <polyline points="14 2 14 8 20 8"></polyline>
                            <line x1="16" y1="13" x2="8" y2="13"></line>
                            <line x1="16" y1="17" x2="8" y2="17"></line>
                            <polyline points="10 9 9 9 8 9"></polyline>
                        </svg>
                        <span>Biên lai</span>
                    </button>
                </td>
            </tr>
            `;
        }).join("");

    } catch (error) {
        console.error("Load rewards error:", error);
    }
}

// ==========================================
// Copy Wallet
// ==========================================
function copyWallet() {
    const wallet = document.getElementById("walletRaw").value || 
                   (currentStudentProfile ? currentStudentProfile.wallet : "");
    if (!wallet) {
        showToast("Không tìm thấy địa chỉ ví", "warning");
        return;
    }
    copyToClipboard(wallet, "Địa chỉ ví cá nhân");
}

// ==========================================
// Navigation & Mobile Drawer Helpers
// ==========================================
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

function switchStudentTab(tabName) {
    const validTabs = ["overview", "history", "utilities", "password"];
    const targetTab = validTabs.includes(tabName) ? tabName : "overview";

    const titleEl = document.getElementById("currentSectionTitle");
    const titles = {
        overview: "Tổng quan & Ví Blockchain",
        history: "Lịch sử Ví & Giao dịch",
        utilities: "Đổi Tiện ích & Kho Voucher",
        password: "Đổi mật khẩu tài khoản"
    };
    if (titleEl) titleEl.textContent = titles[targetTab];

    document.querySelectorAll(".sidebar-nav-item[data-tab]").forEach((item) => {
        item.classList.toggle("active", item.dataset.tab === targetTab);
    });

    validTabs.forEach((t) => {
        const viewEl = document.getElementById(`student-view-${t}`);
        if (viewEl) viewEl.classList.toggle("active", t === targetTab);
    });

    closeMobileSidebar();
    window.scrollTo(0, 0);

    if (targetTab === "history") {
        refreshStudentHistory();
    } else if (targetTab === "utilities") {
        loadStudentMarketplace();
    } else if (targetTab === "overview") {
        loadStudentBalance();
    }
}

function switchUtilitiesSubTab(subTab) {
    const target = subTab === "vouchers" ? "vouchers" : "catalog";
    document.querySelectorAll(".student-subtab-btn[data-subtab]").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.subtab === target);
    });
    const catPane = document.getElementById("student-subtab-catalog");
    const vouPane = document.getElementById("student-subtab-vouchers");
    if (catPane) catPane.classList.toggle("active", target === "catalog");
    if (vouPane) vouPane.classList.toggle("active", target === "vouchers");
}

async function refreshStudentHistory() {
    await Promise.all([loadStudentRewards(), loadStudentWalletSummary()]);
}

// ==========================================
// Transaction Receipt Modal (uses shared auth.js openModal/closeModal)
// ==========================================

function viewReceipt(item) {
    const content = document.getElementById("txReceiptContent");
    if (!content) return;

    content.innerHTML = `
        <div style="background: var(--bg-alt); padding: 1.25rem; border-radius: var(--radius-md); border: 1px solid var(--border); margin-bottom: 1rem;">
            <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px;">
                <span style="font-weight: 700; color: var(--primary); font-size: 1.05rem;">Khen thưởng Học thuật ICTU</span>
                <span class="badge badge-token">+${item.amount} ICTU</span>
            </div>
            
            <div style="display: grid; grid-template-columns: 140px 1fr; gap: 8px; font-size: 0.88rem;">
                <span style="color: var(--text-muted);">Sinh viên nhận:</span>
                <span><strong>${currentStudentProfile ? currentStudentProfile.name : "Sinh viên"}</strong></span>

                <span style="color: var(--text-muted);">Lý do khen thưởng:</span>
                <span>${item.reason || "Khen thưởng học thuật"}</span>

                <span style="color: var(--text-muted);">Địa chỉ ví nhận:</span>
                <span class="mono">${item.student || (currentStudentProfile ? currentStudentProfile.wallet : "--")}</span>

                <span style="color: var(--text-muted);">Mã giao dịch (Tx):</span>
                <div style="display: flex; align-items: center; gap: 6px;">
                    <a href="https://ibn.ictu.edu.vn/explorer" target="_blank" rel="noopener noreferrer" class="mono recent-tx-link" title="Xem trên IBN Explorer" style="word-break: break-all;">${item.transactionHash} ↗</a>
                    <button class="btn-copy-icon" onclick="copyToClipboard('${item.transactionHash}', 'Mã Tx')" title="Sao chép Tx">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                        </svg>
                    </button>
                </div>

                <span style="color: var(--text-muted);">Thời gian cấp:</span>
                <span>${formatDate(item.createdAt)}</span>

                <span style="color: var(--text-muted);">Trạng thái chuỗi:</span>
                <span style="color: var(--success); font-weight: 600;">Đã xác thực trên Mạng IBN (Besu QBFT)</span>
            </div>
        </div>
        <p style="font-size: 0.78rem; color: var(--text-muted); text-align: center;">
            Chứng chỉ token số này được phát hành qua Smart Contract RewardManager với quyền truy cập Role-Based Access Control.
        </p>
    `;

    openModal("txReceiptModal");
}

// ==========================================
// Change Password View Logic (View 4)
// ==========================================
function openChangePasswordModal() {
    switchStudentTab("password");
    const oldP = document.getElementById("oldPassword");
    if (oldP) oldP.focus();
}

async function handleChangePasswordSubmit(event) {
    event.preventDefault();
    const oldPassword = document.getElementById("oldPassword").value;
    const newPassword = document.getElementById("newPassword").value;
    const confirmPassword = document.getElementById("confirmPassword").value;
    const saveBtn = document.getElementById("savePasswordBtn");

    if (newPassword !== confirmPassword) {
        showToast("Mật khẩu mới và xác nhận mật khẩu không trùng khớp!", "warning");
        return;
    }

    if (newPassword.length < 6) {
        showToast("Mật khẩu mới phải có tối thiểu 6 ký tự!", "warning");
        return;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = "Đang cập nhật...";

    try {
        const response = await fetch(`${API_BASE}/auth/change-password`, {
            method: "POST",
            headers: authHeader(),
            body: JSON.stringify({ oldPassword, newPassword })
        });

        const data = await response.json();

        if (!response.ok) {
            showToast(data.error || "Đổi mật khẩu thất bại", "error");
            saveBtn.disabled = false;
            saveBtn.textContent = "Lưu mật khẩu";
            return;
        }

        showToast("Đổi mật khẩu thành công! Vui lòng ghi nhớ mật khẩu mới.", "success");
        const form = document.getElementById("studentChangePasswordForm");
        if (form) form.reset();
        saveBtn.disabled = false;
        saveBtn.textContent = "Lưu mật khẩu";
    } catch (err) {
        console.error("Change password error:", err);
        showToast("Lỗi kết nối máy chủ", "error");
        saveBtn.disabled = false;
        saveBtn.textContent = "Lưu mật khẩu";
    }
}

// Start student app
window.addEventListener("DOMContentLoaded", initStudentApp);


// ==========================================================
// STUDENT MARKETPLACE & UNIFIED WALLET SUMMARY (IOS / WEB FALLBACK)
// ==========================================================
let activeVoucherQrText = "";
let studentVouchersCache = [];

function stuEsc(str) {
    return String(str || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

async function loadStudentWalletSummary() {
    const tbody = document.getElementById("studentWalletTxBody");
    if (!tbody) return;

    try {
        const res = await fetch(`${API_BASE}/wallet/summary`, { headers: authHeader() });
        const data = await res.json();
        if (!res.ok) {
            tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--danger);">${stuEsc(data.error || "Không thể tải lịch sử ví")}</td></tr>`;
            return;
        }

        const balanceEl = document.getElementById("profileBalance");
        if (balanceEl && data.balance !== undefined) {
            balanceEl.textContent = `${Number(data.balance).toLocaleString()} ICTU`;
        }

        const txs = data.transactions || [];
        if (txs.length === 0) {
            tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;padding:1.5rem;color:var(--text-muted);">Chưa có giao dịch nào.</td></tr>`;
            return;
        }

        tbody.innerHTML = txs
            .map((tx) => {
                const isOut = tx.direction === "OUT";
                const sign = isOut ? "-" : "+";
                const color = isOut ? "#dc2626" : "#059669";
                return `
                    <tr>
                        <td><span class="badge ${isOut ? "badge-warning" : "badge-success"}">${stuEsc(tx.type)}</span></td>
                        <td>${stuEsc(tx.description)}</td>
                        <td class="mono" style="color:${color};font-weight:700;">${sign}${Number(tx.amount).toLocaleString()} ICTU</td>
                        <td class="mono">${tx.txHash ? shortAddress(tx.txHash) : "—"}</td>
                        <td class="cell-nowrap" style="font-size:0.82rem;">${stuEsc(formatDateVN(tx.timestamp))}</td>
                    </tr>
                `;
            })
            .join("");
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--danger);">Lỗi tải ví: ${stuEsc(err.message)}</td></tr>`;
    }
}

async function loadStudentMarketplace() {
    const grid = document.getElementById("studentUtilitiesGrid");
    const vBody = document.getElementById("studentVouchersTableBody");

    if (grid) {
        try {
            const res = await fetch(`${API_BASE}/utilities?limit=30`, { headers: authHeader() });
            const data = await res.json();
            const items = data.items || [];
            if (items.length === 0) {
                grid.innerHTML = `<div style="color:var(--text-muted);">Hiện chưa có tiện ích nào đang mở.</div>`;
            } else {
                grid.innerHTML = items
                    .map(
                        (u) => `
                        <div style="border:1px solid var(--border);border-radius:12px;padding:14px;background:#fff;display:flex;flex-direction:column;justify-content:space-between;gap:10px;">
                            <div>
                                <div style="font-size:0.75rem;color:#0F2A4A;font-weight:600;text-transform:uppercase;">${stuEsc(u.category)}</div>
                                <div style="font-weight:700;margin:4px 0;">${stuEsc(u.title)}</div>
                                <div style="font-size:0.82rem;color:var(--text-muted);">${stuEsc(u.description || "")}</div>
                            </div>
                            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;">
                                <div>
                                    <div class="mono" style="font-weight:700;color:#0F2A4A;">${Number(u.token_price).toLocaleString()} ICTU</div>
                                    <div style="font-size:0.78rem;color:var(--text-muted);">Còn lại: ${u.stock}</div>
                                </div>
                                <button class="btn btn-primary" style="padding:6px 12px;font-size:0.82rem;" onclick="redeemUtilityFromWeb(${u.id}, '${stuEsc(u.title)}', ${u.token_price})" ${u.stock <= 0 ? "disabled" : ""}>
                                    ${u.stock > 0 ? "Đổi ngay" : "Hết suất"}
                                </button>
                            </div>
                        </div>
                    `
                    )
                    .join("");
            }
        } catch (err) {
            grid.innerHTML = `<div style="color:var(--danger);">Lỗi tải tiện ích: ${stuEsc(err.message)}</div>`;
        }
    }

    if (vBody) {
        try {
            const res = await fetch(`${API_BASE}/utilities/my-vouchers`, { headers: authHeader() });
            const data = await res.json();
            studentVouchersCache = data.vouchers || [];
            const countBadge = document.getElementById("studentVoucherCountBadge");
            if (countBadge) countBadge.textContent = String(studentVouchersCache.length);
            if (studentVouchersCache.length === 0) {
                vBody.innerHTML = `<tr><td colspan="5" style="text-align:center;padding:1.5rem;color:var(--text-muted);">Bạn chưa đổi voucher nào.</td></tr>`;
            } else {
                vBody.innerHTML = studentVouchersCache
                    .map((v, idx) => {
                        const cls = v.status === "ISSUED" ? "badge-success" : "badge-secondary";
                        return `
                            <tr>
                                <td><strong>${stuEsc(v.utility_title)}</strong></td>
                                <td class="mono">${Number(v.token_spent).toLocaleString()} ICTU</td>
                                <td><span class="badge ${cls}">${stuEsc(v.status)}</span></td>
                                <td class="mono">${v.tx_hash ? shortAddress(v.tx_hash) : "—"}</td>
                                <td>
                                    <button class="btn btn-primary" style="padding:4px 10px;font-size:0.8rem;" onclick="openStudentVoucherQr(${idx})">Mở mã QR</button>
                                </td>
                            </tr>
                        `;
                    })
                    .join("");
            }
        } catch (err) {
            vBody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--danger);">Lỗi tải voucher: ${stuEsc(err.message)}</td></tr>`;
        }
    }
}

async function redeemUtilityFromWeb(utilityId, title, price) {
    if (!confirm(`Xác nhận đổi "${title}" với giá ${price} ICTU?`)) return;
    try {
        const res = await fetch(`${API_BASE}/utilities/${utilityId}/redeem`, {
            method: "POST",
            headers: authHeader(),
            body: JSON.stringify({})
        });
        const data = await res.json();
        if (!res.ok) {
            showToast(data.error || "Đổi tiện ích thất bại", "error");
            return;
        }
        showToast(`Đổi thành công "${title}"! Mã QR đã vào Kho Voucher của bạn.`, "success");
        await loadStudentMarketplace();
        await loadStudentWalletSummary();
        switchUtilitiesSubTab("vouchers");
    } catch (err) {
        showToast("Lỗi kết nối: " + err.message, "error");
    }
}

function openStudentVoucherQr(index) {
    const v = studentVouchersCache[index];
    if (!v) return;
    activeVoucherQrText = v.qr_payload || "";
    const titleEl = document.getElementById("voucherQrTitle");
    const canvas = document.getElementById("studentVoucherQrCanvas");
    if (titleEl) titleEl.textContent = v.utility_title || "Mã QR Voucher";
    if (canvas) {
        canvas.innerHTML = "";
        if (typeof QRCode !== "undefined" && activeVoucherQrText) {
            new QRCode(canvas, {
                text: activeVoucherQrText,
                width: 220,
                height: 220,
                colorDark: "#0F2A4A",
                colorLight: "#ffffff"
            });
        } else {
            canvas.innerHTML = `<pre class="mono" style="font-size:0.72rem;max-width:260px;overflow:auto;">${stuEsc(activeVoucherQrText)}</pre>`;
        }
    }
    openModal("voucherQrModal");
}

function copyActiveVoucherQr() {
    if (!activeVoucherQrText) return;
    copyToClipboard(activeVoucherQrText, "JSON QR Voucher");
}
