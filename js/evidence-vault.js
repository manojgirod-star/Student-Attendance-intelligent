/* ==========================================================================
   Attendance Intelligence Engine — Stage 4: Attendance Evidence Vault
   Secure local evidence management (IndexedDB blob storage + metadata).
   Strict extension, MIME, size (5 MB), and magic-byte validation.
   ========================================================================== */

(function () {
    "use strict";

    const AIE = window.AIE;
    const Storage = window.AIEStorage;
    if (!AIE || !Storage) return;

    const MAX_FILE_BYTES = 5 * 1024 * 1024;
    const ALLOWED_TYPES = {
        "image/png": { ext: [".png"], magic: [0x89, 0x50, 0x4e, 0x47] },
        "image/jpeg": { ext: [".jpg", ".jpeg"], magic: [0xff, 0xd8, 0xff] },
        "image/webp": { ext: [".webp"], magic: [0x52, 0x49, 0x46, 0x46] }, // RIFF
        "application/pdf": { ext: [".pdf"], magic: [0x25, 0x50, 0x44, 0x46] } // %PDF
    };

    let activeObjectUrl = null;
    let searchFilter = "";
    let statusFilter = "all";
    let dateFilter = "";

    function getMetadata() {
        const list = AIE.readJSON(AIE.KEYS.evidenceMeta, []);
        return Array.isArray(list) ? list : [];
    }

    function saveMetadata(list) {
        return AIE.writeJSON(AIE.KEYS.evidenceMeta, list);
    }

    function formatBytes(bytes) {
        if (!Number.isFinite(bytes) || bytes < 1024) return `${bytes || 0} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
        return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    }

    function formatStatusLabel(status) {
        const map = {
            no_evidence: "No evidence",
            attached: "Evidence attached",
            under_review: "Under review",
            resolved: "Resolved"
        };
        return map[status] || status;
    }

    async function validateFile(file) {
        if (!file) return { ok: false, error: "Please choose a screenshot (PNG/JPG/WEBP) or PDF file." };
        if (file.size === 0) return { ok: false, error: "Selected file is empty." };
        if (file.size > MAX_FILE_BYTES) {
            return { ok: false, error: `File is ${formatBytes(file.size)}. Maximum allowed size is 5 MB.` };
        }
        const spec = ALLOWED_TYPES[file.type];
        if (!spec) {
            return { ok: false, error: "Unsupported file type. Upload PNG, JPG, WEBP, or PDF only." };
        }
        const lowerName = file.name.toLowerCase();
        if (!spec.ext.some((e) => lowerName.endsWith(e))) {
            return { ok: false, error: "File extension does not match its content type." };
        }
        // Magic-byte signature check
        const headBuffer = await file.slice(0, 12).arrayBuffer();
        const bytes = new Uint8Array(headBuffer);
        const matchesMagic = spec.magic.every((val, idx) => bytes[idx] === val);
        if (!matchesMagic) {
            return { ok: false, error: "File content failed signature verification." };
        }
        if (file.type === "image/webp") {
            const webpTag = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
            if (webpTag !== "WEBP") return { ok: false, error: "Invalid WEBP image header." };
        }
        return { ok: true };
    }

    function setFeedback(msg, isError = false) {
        const el = document.getElementById("ev-feedback");
        if (!el) return;
        el.textContent = msg;
        el.dataset.tone = isError ? "error" : "info";
    }

    function closePreview() {
        const modal = document.getElementById("ev-preview-panel");
        const body = document.getElementById("ev-preview-body");
        if (body) body.replaceChildren();
        if (modal) modal.hidden = true;
        if (activeObjectUrl) {
            URL.revokeObjectURL(activeObjectUrl);
            activeObjectUrl = null;
        }
    }

    async function previewEvidence(item) {
        if (!item.hasFile) {
            setFeedback("This entry has no attached file yet.", true);
            return;
        }
        try {
            const blob = await Storage.getBlob(item.id);
            if (!blob) {
                setFeedback("Evidence file could not be located in local browser storage.", true);
                return;
            }
            closePreview();
            activeObjectUrl = URL.createObjectURL(blob);
            const modal = document.getElementById("ev-preview-panel");
            const title = document.getElementById("ev-preview-title");
            const body = document.getElementById("ev-preview-body");
            if (title) title.textContent = `${item.subject} — ${item.date} (${item.fileName})`;

            if (item.mimeType.startsWith("image/")) {
                const img = document.createElement("img");
                img.src = activeObjectUrl;
                img.alt = `Evidence for ${item.subject} on ${item.date}`;
                img.className = "ev-preview-image";
                body.append(img);
            } else if (item.mimeType === "application/pdf") {
                const frame = document.createElement("iframe");
                frame.src = activeObjectUrl;
                frame.title = item.fileName;
                frame.className = "ev-preview-pdf";
                body.append(frame);
            }

            const dl = document.createElement("a");
            dl.href = activeObjectUrl;
            dl.download = item.fileName;
            dl.className = "secondary-button ev-preview-download";
            dl.textContent = "Download original file";
            body.append(dl);

            modal.hidden = false;
            modal.scrollIntoView({ behavior: "smooth", block: "nearest" });
        } catch (err) {
            setFeedback(err.message || "Unable to open evidence preview.", true);
        }
    }

    function renderVault() {
        const listEl = document.getElementById("ev-list");
        const countEl = document.getElementById("ev-count");
        if (!listEl) return;

        const all = getMetadata().sort((a, b) => (b.date || "").localeCompare(a.date || "") || (b.createdAt || "").localeCompare(a.createdAt || ""));
        if (countEl) countEl.textContent = `${all.length} ${all.length === 1 ? "item" : "items"}`;

        const q = searchFilter.trim().toLowerCase();
        const filtered = all.filter((item) => {
            if (statusFilter !== "all" && item.status !== statusFilter) return false;
            if (dateFilter && item.date !== dateFilter) return false;
            if (q && !`${item.subject} ${item.date} ${item.fileName || ""} ${item.notes || ""}`.toLowerCase().includes(q)) return false;
            return true;
        });

        listEl.replaceChildren();
        if (all.length === 0) {
            const empty = document.createElement("p");
            empty.className = "empty-state";
            empty.textContent = "No evidence entries stored yet. Attach a screenshot, PDF, or note for any class session above.";
            listEl.append(empty);
            return;
        }
        if (filtered.length === 0) {
            const empty = document.createElement("p");
            empty.className = "empty-state";
            empty.textContent = "No evidence items match your current search or filter.";
            listEl.append(empty);
            return;
        }

        filtered.forEach((item) => {
            const card = document.createElement("article");
            card.className = `ev-card is-ev-${item.status}`;

            const top = document.createElement("div");
            top.className = "ev-card-top";
            const meta = document.createElement("div");
            const title = document.createElement("h4");
            title.textContent = item.subject;
            const sub = document.createElement("span");
            sub.className = "ev-card-date";
            sub.textContent = `${item.date}${item.hasFile ? ` · ${item.fileName} (${formatBytes(item.fileSize)})` : " · Note only"}`;
            meta.append(title, sub);

            const badge = document.createElement("span");
            badge.className = `aie-pill is-ev-${item.status}`;
            badge.textContent = formatStatusLabel(item.status);
            top.append(meta, badge);

            card.append(top);

            if (item.notes) {
                const notes = document.createElement("p");
                notes.className = "ev-notes";
                notes.textContent = item.notes;
                card.append(notes);
            }

            const controls = document.createElement("div");
            controls.className = "ev-controls";

            const sel = document.createElement("select");
            sel.className = "rc-status-select";
            sel.setAttribute("aria-label", `Evidence status for ${item.subject} on ${item.date}`);
            [
                ["no_evidence", "No evidence"],
                ["attached", "Evidence attached"],
                ["under_review", "Under review"],
                ["resolved", "Resolved"]
            ].forEach(([val, lbl]) => {
                const opt = document.createElement("option");
                opt.value = val;
                opt.textContent = lbl;
                if (item.status === val) opt.selected = true;
                sel.append(opt);
            });
            sel.addEventListener("change", () => {
                const list = getMetadata();
                const target = list.find((e) => e.id === item.id);
                if (!target) return;
                const prev = target.status;
                target.status = sel.value;
                target.updatedAt = new Date().toISOString();
                saveMetadata(list);
                AIE.logActivity({
                    type: "evidence_status_changed",
                    entityType: "evidence",
                    entityId: item.id,
                    summary: `Evidence status updated for ${item.subject} (${item.date})`,
                    previousValue: formatStatusLabel(prev),
                    newValue: formatStatusLabel(sel.value)
                });
                renderVault();
                AIE.renderExecutiveSummary();
                AIE.emit("data:changed", { kind: "evidence" });
            });

            controls.append(sel);

            if (item.hasFile) {
                const viewBtn = document.createElement("button");
                viewBtn.type = "button";
                viewBtn.className = "secondary-button";
                viewBtn.textContent = "Preview";
                viewBtn.addEventListener("click", () => previewEvidence(item));
                controls.append(viewBtn);
            }

            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "text-button delete-button";
            delBtn.textContent = "Delete";
            delBtn.addEventListener("click", async () => {
                if (!window.confirm(`Delete evidence record for ${item.subject} on ${item.date}?`)) return;
                if (item.hasFile) {
                    try { await Storage.deleteBlob(item.id); } catch { /* ignore */ }
                }
                const remaining = getMetadata().filter((e) => e.id !== item.id);
                saveMetadata(remaining);
                closePreview();
                AIE.logActivity({
                    type: "evidence_deleted",
                    entityType: "evidence",
                    entityId: item.id,
                    summary: `Deleted evidence entry for ${item.subject} (${item.date})`,
                    previousValue: item.fileName || formatStatusLabel(item.status),
                    newValue: null
                });
                setFeedback("Evidence entry deleted.");
                renderVault();
                AIE.renderExecutiveSummary();
                AIE.emit("data:changed", { kind: "evidence" });
            });

            controls.append(delBtn);
            card.append(controls);
            listEl.append(card);
        });
    }

    function init() {
        const form = document.getElementById("ev-form");
        if (!form) return;

        const dateInput = document.getElementById("ev-date");
        if (dateInput && !dateInput.value) dateInput.value = AIE.todayISO();

        form.addEventListener("submit", async (event) => {
            event.preventDefault();
            setFeedback("");
            const subject = document.getElementById("ev-subject").value.trim();
            const date = document.getElementById("ev-date").value.trim();
            const status = document.getElementById("ev-status").value;
            const notes = document.getElementById("ev-notes").value.trim();
            const fileInput = document.getElementById("ev-file");
            const file = fileInput.files?.[0] || null;
            const discrepancyKey = document.getElementById("ev-discrepancy-key")?.value || "";

            if (!subject || !AIE.isValidDateStr(date)) {
                setFeedback("Enter a valid subject name and class date.", true);
                return;
            }

            if (file) {
                const check = await validateFile(file);
                if (!check.ok) {
                    setFeedback(check.error, true);
                    return;
                }
            }

            const id = AIE.makeId("ev");
            if (file) {
                try {
                    await Storage.saveBlob(id, file, { name: file.name, type: file.type, size: file.size });
                } catch (err) {
                    setFeedback(`Could not save file locally: ${err.message}`, true);
                    return;
                }
            }

            const finalStatus = file && status === "no_evidence" ? "attached" : status;
            const entry = {
                id,
                subject,
                date,
                discrepancyKey,
                status: finalStatus,
                notes,
                hasFile: Boolean(file),
                fileName: file ? file.name : "",
                mimeType: file ? file.type : "",
                fileSize: file ? file.size : 0,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            };

            const list = getMetadata();
            list.unshift(entry);
            saveMetadata(list);

            AIE.logActivity({
                type: file ? "evidence_uploaded" : "evidence_note_added",
                entityType: "evidence",
                entityId: id,
                summary: `${file ? `Uploaded evidence "${file.name}"` : "Logged evidence note"} for ${subject} (${date})`,
                newValue: formatStatusLabel(finalStatus)
            });

            form.reset();
            document.getElementById("ev-date").value = AIE.todayISO();
            document.getElementById("ev-discrepancy-key").value = "";
            setFeedback(file ? `Saved "${file.name}" securely in local browser vault.` : "Evidence note saved.");
            renderVault();
            AIE.renderExecutiveSummary();
            AIE.emit("data:changed", { kind: "evidence" });
        });

        document.getElementById("ev-search")?.addEventListener("input", (e) => {
            searchFilter = e.target.value || "";
            renderVault();
        });
        document.getElementById("ev-filter-date")?.addEventListener("change", (e) => {
            dateFilter = e.target.value || "";
            renderVault();
        });
        document.getElementById("ev-filter-status")?.addEventListener("change", (e) => {
            statusFilter = e.target.value || "all";
            renderVault();
        });
        document.getElementById("ev-preview-close")?.addEventListener("click", closePreview);

        AIE.on("evidence:prefill", ({ subject, date, discrepancyKey }) => {
            if (subject) document.getElementById("ev-subject").value = subject;
            if (date && AIE.isValidDateStr(date)) document.getElementById("ev-date").value = date;
            if (discrepancyKey) document.getElementById("ev-discrepancy-key").value = discrepancyKey;
            document.getElementById("ev-status").value = "under_review";
            document.getElementById("ev-subject").focus();
            setFeedback(`Linked to ${subject} (${date}). Upload screenshot/PDF and save.`);
        });

        renderVault();
    }

    window.AIEEvidenceVault = { getMetadata, formatStatusLabel, init };
    document.addEventListener("DOMContentLoaded", init);
})();
