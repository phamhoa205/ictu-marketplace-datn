// ==========================================================
// Shared Searchable Student Picker Combobox (web/student-picker.js)
// Wraps any <select> of students with Vietnamese-insensitive search
// by Student ID, Full Name, or EVM wallet prefix.
// ==========================================================
(function (global) {
    const instances = new Map();

    function normalizeVi(str) {
        return String(str || "")
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .replace(/đ/g, "d")
            .replace(/Đ/g, "D")
            .toLowerCase()
            .trim();
    }

    function escapeHtml(str) {
        return String(str || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    function formatShortWallet(wallet) {
        if (!wallet) return "";
        const w = String(wallet).trim();
        if (w.length <= 14) return w;
        return `${w.slice(0, 6)}...${w.slice(-4)}`;
    }

    function parseOptionsFromSelect(select) {
        const items = [];
        Array.from(select.options || []).forEach((opt) => {
            const val = (opt.value || "").trim();
            if (!val) return;
            const rawText = (opt.textContent || "").trim();
            const wallet = (opt.getAttribute("data-wallet") || "").trim();

            // Strip trailing "(0x1234...abcd)" from raw label if already appended so we render wallet badge cleanly
            const cleanLabel = rawText.replace(/\s*\(0x[a-fA-F0-9]{4,}\.\.\.[a-fA-F0-9]{4,}\)\s*$/, "").trim();

            items.push({
                value: val,
                label: cleanLabel || rawText,
                wallet,
                searchKey: normalizeVi(`${val} ${cleanLabel} ${wallet}`)
            });
        });
        return items;
    }

    function attach(selectId, opts = {}) {
        const select = typeof selectId === "string" ? document.getElementById(selectId) : selectId;
        if (!select || !select.parentNode) return null;

        const key = select.id || `sp_${Math.random().toString(36).slice(2, 8)}`;
        if (instances.has(key)) {
            instances.get(key).refresh();
            return instances.get(key);
        }

        const placeholder =
            opts.placeholder || "Tìm nhanh theo Mã SV (VD: 0001), Họ tên hoặc ví 0x...";

        // Preserve required behavior on visible input instead of hidden select
        const isRequired = select.hasAttribute("required");
        if (isRequired) {
            select.removeAttribute("required");
        }

        // Build wrapper
        const wrapper = document.createElement("div");
        wrapper.className = "sp-combobox";
        wrapper.setAttribute("data-for", key);

        const inputWrap = document.createElement("div");
        inputWrap.className = "sp-input-wrap";

        const input = document.createElement("input");
        input.type = "text";
        input.className = "form-control sp-input";
        input.placeholder = placeholder;
        input.autocomplete = "off";
        input.setAttribute("role", "combobox");
        input.setAttribute("aria-expanded", "false");
        input.setAttribute("aria-autocomplete", "list");
        if (isRequired) input.required = true;

        const clearBtn = document.createElement("button");
        clearBtn.type = "button";
        clearBtn.className = "sp-clear-btn";
        clearBtn.title = "Xóa lựa chọn";
        clearBtn.innerHTML = "&times;";
        clearBtn.style.display = "none";

        const chevron = document.createElement("span");
        chevron.className = "sp-chevron";
        chevron.innerHTML = "&#9662;";

        inputWrap.appendChild(input);
        inputWrap.appendChild(clearBtn);
        inputWrap.appendChild(chevron);

        const dropdown = document.createElement("div");
        dropdown.className = "sp-dropdown";
        dropdown.style.display = "none";

        const statusBar = document.createElement("div");
        statusBar.className = "sp-status-bar";

        const listEl = document.createElement("div");
        listEl.className = "sp-list";
        listEl.setAttribute("role", "listbox");

        dropdown.appendChild(statusBar);
        dropdown.appendChild(listEl);

        wrapper.appendChild(inputWrap);
        wrapper.appendChild(dropdown);

        // Visually hide native select while keeping it in DOM for form/JS compatibility
        select.classList.add("sp-native-hidden");
        select.tabIndex = -1;
        select.parentNode.insertBefore(wrapper, select.nextSibling);

        let allItems = [];
        let filteredItems = [];
        let activeIndex = -1;
        let isOpen = false;

        function updateValidation() {
            if (!isRequired) return;
            if (!select.value) {
                input.setCustomValidity("Vui lòng chọn sinh viên từ danh sách gợi ý.");
            } else {
                input.setCustomValidity("");
            }
        }

        function renderList() {
            const query = normalizeVi(input.value);
            filteredItems = query
                ? allItems.filter((it) => it.searchKey.includes(query))
                : allItems.slice();

            const total = allItems.length;
            const shown = filteredItems.length;

            if (total === 0) {
                statusBar.textContent = "Đang tải danh sách sinh viên...";
                listEl.innerHTML = `<div class="sp-empty">Chưa có dữ liệu sinh viên</div>`;
                activeIndex = -1;
                return;
            }

            statusBar.textContent = query
                ? `Tìm thấy ${shown} / ${total} sinh viên`
                : `Tổng cộng ${total} sinh viên — nhập để lọc nhanh`;

            if (shown === 0) {
                listEl.innerHTML = `<div class="sp-empty">Không tìm thấy sinh viên phù hợp</div>`;
                activeIndex = -1;
                return;
            }

            if (activeIndex >= shown) activeIndex = 0;

            listEl.innerHTML = filteredItems
                .map((it, idx) => {
                    const selectedCls = it.value === select.value ? " sp-item-selected" : "";
                    const activeCls = idx === activeIndex ? " sp-item-active" : "";
                    const walletHtml = it.wallet
                        ? `<span class="sp-item-wallet mono">${escapeHtml(formatShortWallet(it.wallet))}</span>`
                        : "";
                    return `
                        <div class="sp-item${selectedCls}${activeCls}" data-idx="${idx}" role="option">
                            <span class="sp-item-label">${escapeHtml(it.label)}</span>
                            ${walletHtml}
                        </div>
                    `;
                })
                .join("");

            listEl.querySelectorAll(".sp-item").forEach((el) => {
                el.addEventListener("mousedown", (e) => {
                    e.preventDefault();
                    const idx = parseInt(el.getAttribute("data-idx"), 10);
                    if (!Number.isNaN(idx) && filteredItems[idx]) {
                        selectItem(filteredItems[idx]);
                    }
                });
            });
        }

        function openDropdown() {
            if (isOpen) return;
            isOpen = true;
            dropdown.style.display = "block";
            input.setAttribute("aria-expanded", "true");
            renderList();
        }

        function closeDropdown() {
            if (!isOpen) return;
            isOpen = false;
            dropdown.style.display = "none";
            input.setAttribute("aria-expanded", "false");
            activeIndex = -1;

            // Restore selected label if user typed partial text without picking
            if (select.value) {
                const found = allItems.find((x) => x.value === select.value);
                input.value = found ? found.label : select.value;
                clearBtn.style.display = "inline-flex";
            } else {
                input.value = "";
                clearBtn.style.display = "none";
            }
            updateValidation();
        }

        function selectItem(item) {
            select.value = item.value;
            input.value = item.label;
            clearBtn.style.display = "inline-flex";
            updateValidation();
            closeDropdown();
            select.dispatchEvent(new Event("change", { bubbles: true }));
        }

        function clearSelection(focusAfter = true) {
            select.value = "";
            input.value = "";
            clearBtn.style.display = "none";
            updateValidation();
            select.dispatchEvent(new Event("change", { bubbles: true }));
            if (focusAfter) {
                input.focus();
                openDropdown();
            } else {
                closeDropdown();
            }
        }

        function syncFromSelect() {
            if (select.value) {
                const found = allItems.find((x) => x.value === select.value);
                input.value = found ? found.label : select.value;
                clearBtn.style.display = "inline-flex";
            } else {
                input.value = "";
                clearBtn.style.display = "none";
            }
            updateValidation();
        }

        function refresh() {
            allItems = parseOptionsFromSelect(select);
            syncFromSelect();
            if (isOpen) renderList();
        }

        // Input events
        input.addEventListener("focus", () => {
            // If a student is already selected, select all text so typing immediately filters
            if (select.value) {
                input.select();
            }
            openDropdown();
        });

        input.addEventListener("click", () => {
            openDropdown();
        });

        input.addEventListener("input", () => {
            if (select.value) {
                // User started typing a new query -> clear previous value until they pick
                const found = allItems.find((x) => x.value === select.value);
                if (!found || input.value !== found.label) {
                    select.value = "";
                    updateValidation();
                }
            }
            clearBtn.style.display = input.value ? "inline-flex" : "none";
            activeIndex = 0;
            if (!isOpen) openDropdown();
            else renderList();
        });

        input.addEventListener("keydown", (e) => {
            if (e.key === "ArrowDown") {
                e.preventDefault();
                if (!isOpen) openDropdown();
                if (filteredItems.length > 0) {
                    activeIndex = (activeIndex + 1) % filteredItems.length;
                    renderList();
                    scrollActiveIntoView();
                }
            } else if (e.key === "ArrowUp") {
                e.preventDefault();
                if (!isOpen) openDropdown();
                if (filteredItems.length > 0) {
                    activeIndex = (activeIndex - 1 + filteredItems.length) % filteredItems.length;
                    renderList();
                    scrollActiveIntoView();
                }
            } else if (e.key === "Enter") {
                if (isOpen && filteredItems.length > 0) {
                    e.preventDefault();
                    const pickIdx = activeIndex >= 0 ? activeIndex : 0;
                    selectItem(filteredItems[pickIdx]);
                }
            } else if (e.key === "Escape") {
                e.preventDefault();
                closeDropdown();
            }
        });

        function scrollActiveIntoView() {
            const activeEl = listEl.querySelector(".sp-item-active");
            if (activeEl && typeof activeEl.scrollIntoView === "function") {
                activeEl.scrollIntoView({ block: "nearest" });
            }
        }

        clearBtn.addEventListener("click", () => clearSelection(true));

        document.addEventListener("click", (e) => {
            if (!wrapper.contains(e.target)) {
                closeDropdown();
            }
        });

        // Auto-sync when options are loaded asynchronously via innerHTML
        const observer = new MutationObserver(() => {
            refresh();
        });
        observer.observe(select, { childList: true, subtree: true });

        // Auto-clear when parent form is reset
        const parentForm = select.closest("form");
        if (parentForm) {
            parentForm.addEventListener("reset", () => {
                setTimeout(() => {
                    select.value = "";
                    syncFromSelect();
                    closeDropdown();
                }, 0);
            });
        }

        // Initial load
        refresh();

        const api = { refresh, syncFromSelect, clear: () => clearSelection(false) };
        instances.set(key, api);
        return api;
    }

    global.StudentPicker = {
        attach,
        refresh(selectId) {
            const inst = instances.get(selectId);
            if (inst) inst.refresh();
        },
        sync(selectId) {
            const inst = instances.get(selectId);
            if (inst) inst.syncFromSelect();
        },
        clear(selectId) {
            const inst = instances.get(selectId);
            if (inst) inst.clear();
        }
    };
})(typeof window !== "undefined" ? window : globalThis);
