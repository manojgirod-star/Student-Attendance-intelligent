/* ==========================================================================
   Attendance Intelligence Engine — Stage 3: Attendance Reality Check
   Compares personal attendance records against college portal records
   (manual entry & CSV import only — no unauthorized ERP claims).
   ========================================================================== */

(function () {
    "use strict";

    const AIE = window.AIE;
    if (!AIE) return;

    const MAX_CSV_BYTES = 2 * 1024 * 1024;
    let activeFilter = "all";
    let searchQuery = "";
    let pendingCsvRows = null;

    function getPersonalRecords() {
        const list = AIE.readJSON(AIE.KEYS.personalRecords, []);
        return Array.isArray(list) ? list : [];
    }

    function getPortalRecords() {
        const list = AIE.readJSON(AIE.KEYS.portalRecords, []);
        return Array.isArray(list) ? list : [];
    }

    function getImports() {
        const list = AIE.readJSON(AIE.KEYS.portalImports, []);
        return Array.isArray(list) ? list : [];
    }

    function getDiscrepancyStates() {
        const list = AIE.readJSON(AIE.KEYS.discrepancies, []);
        return Array.isArray(list) ? list : [];
    }

    function saveDiscrepancyStates(list) {
        return AIE.writeJSON(AIE.KEYS.discrepancies, list);
    }

    function normalizeSlot(slot) {
        return String(slot || "").trim().toLowerCase().replace(/\s+/g, " ");
    }

    function normalizeStatus(raw) {
        const val = String(raw || "").trim().toLowerCase();
        if (["present", "p", "attended", "yes", "1", "true"].includes(val)) return "present";
        if (["absent", "a", "missed", "no", "0", "false"].includes(val)) return "absent";
        return "incomplete";
    }

    function comparisonKey(subject, date, slot) {
        return `${AIE.normalizeSubjectKey(subject)}|${String(date || "").trim()}|${normalizeSlot(slot)}`;
    }

    function formatStatus(status) {
        if (status === "present") return "Present";
        if (status === "absent") return "Absent";
        return "Incomplete";
    }

    function formatCategory(cat) {
        const map = {
            matched: "Matched",
            mismatch: "Mismatch",
            missing_portal: "Missing in Portal",
            missing_personal: "Missing in Personal",
            incomplete: "Incomplete"
        };
        return map[cat] || cat;
    }

    function formatVerifyStatus(status) {
        const map = {
            open: "Open",
            under_review: "Under review",
            disputed: "Disputed",
            confirmed_correct: "Confirmed correct",
            resolved: "Resolved"
        };
        return map[status] || "Open";
    }

    function computeComparison() {
        const personal = getPersonalRecords();
        const portal = getPortalRecords();
        const storedStates = getDiscrepancyStates();
        const stateByKey = new Map(storedStates.map((d) => [d.key, d]));

        const buckets = new Map();
        const touch = (record, side) => {
            const key = comparisonKey(record.subject, record.date, record.slot);
            if (!buckets.has(key)) {
                buckets.set(key, {
                    key,
                    subject: record.subject || "Unknown subject",
                    date: record.date || "",
                    slot: record.slot || "",
                    personal: null,
                    portal: null
                });
            }
            buckets.get(key)[side] = record;
        };

        personal.forEach((r) => touch(r, "personal"));
        portal.forEach((r) => touch(r, "portal"));

        const items = [];
        const updatedStates = [];
        let newMismatchDetected = 0;

        for (const row of buckets.values()) {
            const p = row.personal;
            const c = row.portal;
            let category = "incomplete";
            let explanation = "";
            let needsVerification = false;

            const hasBadFields = !row.subject || row.subject === "Unknown subject" || !AIE.isValidDateStr(row.date);
            if (hasBadFields || (p && p.status === "incomplete") || (c && c.status === "incomplete")) {
                category = "incomplete";
                explanation = "Incomplete information. Verify subject name, valid class date (YYYY-MM-DD), and Present/Absent status.";
                needsVerification = true;
            } else if (p && c) {
                if (p.status === c.status) {
                    category = "matched";
                    explanation = `Both records confirm ${formatStatus(p.status)}.`;
                    needsVerification = false;
                } else {
                    category = "mismatch";
                    explanation = "Attendance discrepancy detected. Your personal record and college portal do not match.";
                    needsVerification = true;
                }
            } else if (p && !c) {
                category = "missing_portal";
                explanation = "Recorded in your personal log, but no matching entry was found in the college portal dataset.";
                needsVerification = true;
            } else {
                category = "missing_personal";
                explanation = "Appears in the college portal dataset, but missing from your personal record.";
                needsVerification = true;
            }

            const existingState = stateByKey.get(row.key);
            let verifyStatus = existingState ? existingState.status : "open";
            let resolutionNote = existingState ? (existingState.note || "") : "";

            if (category === "matched") {
                verifyStatus = "confirmed_correct";
            } else {
                const isNew = !existingState && category === "mismatch";
                if (isNew) newMismatchDetected += 1;
                updatedStates.push({
                    key: row.key,
                    subject: row.subject,
                    date: row.date,
                    slot: row.slot,
                    category,
                    personalStatus: p ? p.status : null,
                    portalStatus: c ? c.status : null,
                    status: verifyStatus,
                    note: resolutionNote,
                    updatedAt: existingState ? existingState.updatedAt : new Date().toISOString()
                });
            }

            items.push({
                ...row,
                category,
                explanation,
                needsVerification: needsVerification && verifyStatus !== "resolved" && verifyStatus !== "confirmed_correct",
                verifyStatus,
                resolutionNote
            });
        }

        // Preserve any manually resolved discrepancies whose rows still exist
        saveDiscrepancyStates(updatedStates);

        items.sort((a, b) => (b.date || "").localeCompare(a.date || "") || a.subject.localeCompare(b.subject));

        const counts = {
            total: items.length,
            matched: items.filter((i) => i.category === "matched").length,
            mismatch: items.filter((i) => i.category === "mismatch").length,
            missing: items.filter((i) => i.category === "missing_portal" || i.category === "missing_personal").length,
            incomplete: items.filter((i) => i.category === "incomplete").length,
            open: items.filter((i) => i.needsVerification).length
        };

        return { items, counts, newMismatchDetected };
    }

    function populateSubjectDatalist() {
        const dl = document.getElementById("rc-subject-options");
        if (!dl) return;
        const subjects = AIE.readJSON(AIE.KEYS.subjects, []);
        const names = new Set();
        if (Array.isArray(subjects)) subjects.forEach((s) => s?.name && names.add(s.name));
        getPersonalRecords().forEach((r) => r?.subject && names.add(r.subject));
        getPortalRecords().forEach((r) => r?.subject && names.add(r.subject));
        dl.replaceChildren();
        [...names].sort().forEach((name) => {
            const opt = document.createElement("option");
            opt.value = name;
            dl.append(opt);
        });
    }

    function renderComparison() {
        const listEl = document.getElementById("rc-results-list");
        if (!listEl) return;

        const { items, counts } = computeComparison();

        const setText = (id, val) => {
            const el = document.getElementById(id);
            if (el) el.textContent = String(val);
        };
        setText("rc-count-matched", counts.matched);
        setText("rc-count-mismatch", counts.mismatch);
        setText("rc-count-missing", counts.missing);
        setText("rc-count-incomplete", counts.incomplete);
        setText("rc-count-open", counts.open);

        const q = searchQuery.trim().toLowerCase();
        const filtered = items.filter((item) => {
            if (activeFilter === "mismatch" && item.category !== "mismatch") return false;
            if (activeFilter === "missing" && item.category !== "missing_portal" && item.category !== "missing_personal") return false;
            if (activeFilter === "matched" && item.category !== "matched") return false;
            if (activeFilter === "incomplete" && item.category !== "incomplete") return false;
            if (activeFilter === "verify" && !item.needsVerification) return false;
            if (q && !`${item.subject} ${item.date} ${item.slot}`.toLowerCase().includes(q)) return false;
            return true;
        });

        listEl.replaceChildren();
        if (items.length === 0) {
            const empty = document.createElement("p");
            empty.className = "empty-state";
            empty.textContent = "No Reality Check records yet. Add a personal record and a college portal record (or import a CSV) to compare them.";
            listEl.append(empty);
            renderRawCounts();
            return;
        }
        if (filtered.length === 0) {
            const empty = document.createElement("p");
            empty.className = "empty-state";
            empty.textContent = "No records match the current filter or search.";
            listEl.append(empty);
            renderRawCounts();
            return;
        }

        filtered.forEach((item) => {
            const row = document.createElement("article");
            row.className = `rc-item is-${item.category}`;
            row.dataset.key = item.key;

            const top = document.createElement("div");
            top.className = "rc-item-top";

            const meta = document.createElement("div");
            meta.className = "rc-item-meta";
            const title = document.createElement("h4");
            title.textContent = item.subject;
            const dateLine = document.createElement("span");
            dateLine.className = "rc-item-date";
            dateLine.textContent = `${item.date || "No date"}${item.slot ? ` · ${item.slot}` : ""}`;
            meta.append(title, dateLine);

            const badges = document.createElement("div");
            badges.className = "rc-badges";
            const catBadge = document.createElement("span");
            catBadge.className = `aie-pill is-${item.category}`;
            catBadge.textContent = formatCategory(item.category);
            badges.append(catBadge);

            if (item.category !== "matched") {
                const verBadge = document.createElement("span");
                verBadge.className = `aie-pill is-verify-${item.verifyStatus}`;
                verBadge.textContent = formatVerifyStatus(item.verifyStatus);
                badges.append(verBadge);
            }
            top.append(meta, badges);

            const compareGrid = document.createElement("div");
            compareGrid.className = "rc-compare-pair";
            compareGrid.append(
                makeCompareCell("Personal attendance", item.personal),
                makeCompareCell("College portal", item.portal)
            );

            const msg = document.createElement("p");
            msg.className = "rc-explanation";
            msg.textContent = item.explanation;

            row.append(top, compareGrid, msg);

            if (item.category !== "matched") {
                const controls = document.createElement("div");
                controls.className = "rc-verify-controls";

                const select = document.createElement("select");
                select.className = "rc-status-select";
                select.setAttribute("aria-label", `Verification status for ${item.subject} on ${item.date}`);
                [
                    ["open", "Open"],
                    ["under_review", "Under review"],
                    ["disputed", "Disputed"],
                    ["confirmed_correct", "Confirmed correct"],
                    ["resolved", "Resolved"]
                ].forEach(([val, label]) => {
                    const opt = document.createElement("option");
                    opt.value = val;
                    opt.textContent = label;
                    if (val === item.verifyStatus) opt.selected = true;
                    select.append(opt);
                });

                const noteInput = document.createElement("input");
                noteInput.type = "text";
                noteInput.className = "rc-note-input";
                noteInput.placeholder = "Verification note (optional)";
                noteInput.maxLength = 180;
                noteInput.value = item.resolutionNote || "";

                const saveBtn = document.createElement("button");
                saveBtn.type = "button";
                saveBtn.className = "secondary-button rc-save-verify";
                saveBtn.textContent = "Update status";
                saveBtn.addEventListener("click", () => {
                    updateVerificationState(item, select.value, noteInput.value.trim());
                });

                const evidenceBtn = document.createElement("button");
                evidenceBtn.type = "button";
                evidenceBtn.className = "text-button rc-attach-evidence";
                evidenceBtn.textContent = "Attach evidence";
                evidenceBtn.addEventListener("click", () => {
                    AIE.emit("evidence:prefill", {
                        subject: item.subject,
                        date: item.date,
                        discrepancyKey: item.key
                    });
                    document.getElementById("evidence-vault")?.scrollIntoView({ behavior: "smooth" });
                });

                controls.append(select, noteInput, saveBtn, evidenceBtn);
                row.append(controls);
            }

            const delRow = document.createElement("div");
            delRow.className = "rc-delete-row";
            if (item.personal) {
                const delP = document.createElement("button");
                delP.type = "button";
                delP.className = "text-button delete-button";
                delP.textContent = "Remove personal";
                delP.addEventListener("click", () => deleteRecord("personal", item.personal));
                delRow.append(delP);
            }
            if (item.portal) {
                const delC = document.createElement("button");
                delC.type = "button";
                delC.className = "text-button delete-button";
                delC.textContent = "Remove portal";
                delC.addEventListener("click", () => deleteRecord("portal", item.portal));
                delRow.append(delC);
            }
            row.append(delRow);
            listEl.append(row);
        });

        renderRawCounts();
    }

    function makeCompareCell(label, record) {
        const cell = document.createElement("div");
        cell.className = "rc-compare-cell";
        const lbl = document.createElement("span");
        lbl.textContent = label;
        const val = document.createElement("strong");
        if (!record) {
            val.textContent = "No record";
            val.className = "is-empty";
        } else {
            val.textContent = formatStatus(record.status);
            val.className = `is-status-${record.status}`;
        }
        cell.append(lbl, val);
        if (record?.note) {
            const n = document.createElement("small");
            n.textContent = record.note;
            cell.append(n);
        }
        return cell;
    }

    function renderRawCounts() {
        const info = document.getElementById("rc-dataset-summary");
        if (!info) return;
        const pCount = getPersonalRecords().length;
        const cCount = getPortalRecords().length;
        const impCount = getImports().length;
        info.textContent = `Personal: ${pCount} · Portal: ${cCount} · CSV imports: ${impCount}`;
    }

    function updateVerificationState(item, newStatus, note) {
        const states = getDiscrepancyStates();
        const existing = states.find((s) => s.key === item.key);
        const prevStatus = existing ? existing.status : "open";
        const updatedAt = new Date().toISOString();

        if (existing) {
            existing.status = newStatus;
            existing.note = note;
            existing.updatedAt = updatedAt;
        } else {
            states.push({
                key: item.key,
                subject: item.subject,
                date: item.date,
                slot: item.slot,
                category: item.category,
                personalStatus: item.personal?.status || null,
                portalStatus: item.portal?.status || null,
                status: newStatus,
                note,
                updatedAt
            });
        }
        saveDiscrepancyStates(states);
        AIE.logActivity({
            type: newStatus === "resolved" ? "discrepancy_resolved" : "discrepancy_updated",
            entityType: "discrepancy",
            entityId: item.key,
            summary: `Verification status changed for ${item.subject} (${item.date})`,
            previousValue: formatVerifyStatus(prevStatus),
            newValue: `${formatVerifyStatus(newStatus)}${note ? ` — "${note}"` : ""}`
        });
        setFeedback(`Updated verification status to "${formatVerifyStatus(newStatus)}".`);
        renderComparison();
        AIE.renderExecutiveSummary();
        AIE.emit("data:changed", { kind: "reality-check" });
    }

    function deleteRecord(side, record) {
        if (!window.confirm(`Remove ${side} record for ${record.subject} on ${record.date}?`)) return;
        const key = side === "personal" ? AIE.KEYS.personalRecords : AIE.KEYS.portalRecords;
        const list = (side === "personal" ? getPersonalRecords() : getPortalRecords()).filter((r) => r.id !== record.id);
        AIE.writeJSON(key, list);
        AIE.logActivity({
            type: `${side}_record_deleted`,
            entityType: side === "personal" ? "personal_record" : "portal_record",
            entityId: record.id,
            summary: `Removed ${side} record: ${record.subject} (${record.date})`,
            previousValue: formatStatus(record.status),
            newValue: null
        });
        populateSubjectDatalist();
        renderComparison();
        AIE.renderExecutiveSummary();
        AIE.emit("data:changed", { kind: "reality-check" });
    }

    function upsertRecord({ source, subject, date, slot, status, note, importId = null }) {
        const cleanSubject = String(subject || "").trim();
        const cleanDate = String(date || "").trim();
        const cleanSlot = String(slot || "").trim();
        const cleanStatus = normalizeStatus(status);
        const key = comparisonKey(cleanSubject, cleanDate, cleanSlot);
        const storageKey = source === "personal" ? AIE.KEYS.personalRecords : AIE.KEYS.portalRecords;
        const list = source === "personal" ? getPersonalRecords() : getPortalRecords();
        const existingIdx = list.findIndex((r) => comparisonKey(r.subject, r.date, r.slot) === key);

        const nextRecord = {
            id: existingIdx >= 0 ? list[existingIdx].id : AIE.makeId(source === "personal" ? "pr" : "po"),
            source,
            subject: cleanSubject,
            subjectKey: AIE.normalizeSubjectKey(cleanSubject),
            date: cleanDate,
            slot: cleanSlot,
            status: cleanStatus,
            note: String(note || "").trim(),
            importId,
            updatedAt: new Date().toISOString()
        };

        const prev = existingIdx >= 0 ? list[existingIdx] : null;
        if (existingIdx >= 0) list[existingIdx] = nextRecord;
        else list.push(nextRecord);
        AIE.writeJSON(storageKey, list);
        return { record: nextRecord, previous: prev };
    }

    function setFeedback(msg, isError = false) {
        const el = document.getElementById("rc-feedback");
        if (!el) return;
        el.textContent = msg;
        el.dataset.tone = isError ? "error" : "info";
    }

    function detectColumnIndex(headers, patterns) {
        return headers.findIndex((h) => patterns.some((p) => p.test(h)));
    }

    function prepareCsvPreview(rawText, sourceName) {
        const rows = AIE.parseCSV(rawText);
        const previewEl = document.getElementById("rc-csv-preview");
        const importBtn = document.getElementById("rc-csv-confirm");
        if (rows.length < 2) {
            pendingCsvRows = null;
            if (previewEl) previewEl.textContent = "CSV must contain a header row and at least one data row.";
            if (importBtn) importBtn.disabled = true;
            return;
        }
        const headers = rows[0].map((h) => h.toLowerCase());
        const subjIdx = detectColumnIndex(headers, [/subject/, /course/, /paper/]);
        const dateIdx = detectColumnIndex(headers, [/date/, /day/]);
        const statusIdx = detectColumnIndex(headers, [/status/, /state/, /attendance/, /present/]);
        const slotIdx = detectColumnIndex(headers, [/slot/, /period/, /hour/, /session/]);
        const noteIdx = detectColumnIndex(headers, [/note/, /remark/, /comment/]);

        if (subjIdx < 0 || dateIdx < 0 || statusIdx < 0) {
            pendingCsvRows = null;
            if (previewEl) previewEl.textContent = "Required headers not found. Include columns named: subject, date, status (optional: slot, note).";
            if (importBtn) importBtn.disabled = true;
            return;
        }

        const parsed = rows.slice(1).map((r) => ({
            subject: r[subjIdx] || "",
            date: r[dateIdx] || "",
            status: normalizeStatus(r[statusIdx] || ""),
            slot: slotIdx >= 0 ? (r[slotIdx] || "") : "",
            note: noteIdx >= 0 ? (r[noteIdx] || "") : ""
        }));

        pendingCsvRows = { parsed, sourceName };
        const validCount = parsed.filter((r) => r.subject && AIE.isValidDateStr(r.date) && r.status !== "incomplete").length;
        const incompleteCount = parsed.length - validCount;
        if (previewEl) {
            previewEl.textContent = `Ready to import ${parsed.length} row(s) from ${sourceName}: ${validCount} complete, ${incompleteCount} incomplete/flagged.`;
        }
        if (importBtn) importBtn.disabled = false;
    }

    function downloadSampleCsv() {
        const today = AIE.todayISO();
        const sample = [
            ["subject", "date", "slot", "status", "note"],
            ["Data Structures", today, "Period 1", "Present", "Attended lecture"],
            ["Operating Systems", today, "Period 2", "Absent", "Medical leave"]
        ].map((r) => r.map(AIE.csvSafeCell).join(",")).join("\r\n");
        const blob = new Blob([`\uFEFF${sample}`], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "attendance-sample.csv";
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function init() {
        const form = document.getElementById("rc-record-form");
        if (!form) return;

        const dateInput = document.getElementById("rc-date");
        if (dateInput && !dateInput.value) dateInput.value = AIE.todayISO();

        form.addEventListener("submit", (event) => {
            event.preventDefault();
            const source = document.getElementById("rc-source").value === "portal" ? "portal" : "personal";
            const subject = document.getElementById("rc-subject").value.trim();
            const date = document.getElementById("rc-date").value.trim();
            const slot = document.getElementById("rc-slot").value.trim();
            const status = document.getElementById("rc-status").value;
            const note = document.getElementById("rc-note").value.trim();

            if (!subject || !AIE.isValidDateStr(date)) {
                setFeedback("Enter a valid subject name and date (YYYY-MM-DD).", true);
                return;
            }

            const { previous } = upsertRecord({ source, subject, date, slot, status, note });
            const { newMismatchDetected } = computeComparison();

            AIE.logActivity({
                type: previous ? `${source}_record_updated` : `${source}_record_created`,
                entityType: source === "personal" ? "personal_record" : "portal_record",
                summary: `${previous ? "Updated" : "Added"} ${source} record: ${subject} (${date})`,
                previousValue: previous ? formatStatus(previous.status) : null,
                newValue: formatStatus(normalizeStatus(status))
            });

            if (newMismatchDetected > 0) {
                AIE.logActivity({
                    type: "discrepancy_detected",
                    entityType: "discrepancy",
                    summary: `Discrepancy detected for ${subject} on ${date}`,
                    previousValue: null,
                    newValue: "Mismatch — verification required"
                });
            }

            setFeedback(newMismatchDetected > 0
                ? "Attendance discrepancy detected. Your personal record and college portal do not match."
                : `Saved ${source} record for ${subject} on ${date}.`, newMismatchDetected > 0);

            document.getElementById("rc-note").value = "";
            populateSubjectDatalist();
            renderComparison();
            AIE.renderExecutiveSummary();
            AIE.emit("data:changed", { kind: "reality-check" });
        });

        document.getElementById("rc-csv-file")?.addEventListener("change", (event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            if (!/\.csv$/i.test(file.name)) {
                setFeedback("Only .csv files are accepted for portal/personal import.", true);
                event.target.value = "";
                return;
            }
            if (file.size > MAX_CSV_BYTES) {
                setFeedback("CSV file exceeds the 2 MB size limit.", true);
                event.target.value = "";
                return;
            }
            const reader = new FileReader();
            reader.onload = () => prepareCsvPreview(String(reader.result || ""), file.name);
            reader.onerror = () => setFeedback("Could not read CSV file.", true);
            reader.readAsText(file);
        });

        document.getElementById("rc-csv-parse-text")?.addEventListener("click", () => {
            const raw = document.getElementById("rc-csv-paste")?.value || "";
            prepareCsvPreview(raw, "pasted CSV");
        });

        document.getElementById("rc-csv-confirm")?.addEventListener("click", () => {
            if (!pendingCsvRows) return;
            const target = document.getElementById("rc-csv-target").value === "personal" ? "personal" : "portal";
            const importId = AIE.makeId("imp");
            pendingCsvRows.parsed.forEach((row) => {
                upsertRecord({
                    source: target,
                    subject: row.subject,
                    date: row.date,
                    slot: row.slot,
                    status: row.status,
                    note: row.note,
                    importId
                });
            });

            const imports = getImports();
            imports.unshift({
                id: importId,
                target,
                sourceName: pendingCsvRows.sourceName,
                rowCount: pendingCsvRows.parsed.length,
                importedAt: new Date().toISOString()
            });
            AIE.writeJSON(AIE.KEYS.portalImports, imports);

            const { newMismatchDetected } = computeComparison();
            AIE.logActivity({
                type: "portal_import",
                entityType: "portal_import",
                entityId: importId,
                summary: `Imported ${pendingCsvRows.parsed.length} ${target} row(s) from ${pendingCsvRows.sourceName}`,
                newValue: newMismatchDetected > 0 ? `${newMismatchDetected} new mismatch(es) detected` : "Comparison updated"
            });

            setFeedback(`Imported ${pendingCsvRows.parsed.length} ${target} row(s). ${newMismatchDetected > 0 ? `${newMismatchDetected} discrepancy(s) detected.` : "Comparison complete."}`, newMismatchDetected > 0);
            pendingCsvRows = null;
            document.getElementById("rc-csv-confirm").disabled = true;
            document.getElementById("rc-csv-preview").textContent = "";
            document.getElementById("rc-csv-file").value = "";
            document.getElementById("rc-csv-paste").value = "";

            populateSubjectDatalist();
            renderComparison();
            AIE.renderExecutiveSummary();
            AIE.emit("data:changed", { kind: "reality-check" });
        });

        document.getElementById("rc-download-sample")?.addEventListener("click", downloadSampleCsv);

        document.querySelectorAll("[data-rc-filter]").forEach((btn) => {
            btn.addEventListener("click", () => {
                activeFilter = btn.dataset.rcFilter || "all";
                document.querySelectorAll("[data-rc-filter]").forEach((b) => b.classList.toggle("is-active", b === btn));
                renderComparison();
            });
        });

        document.getElementById("rc-search")?.addEventListener("input", (event) => {
            searchQuery = event.target.value || "";
            renderComparison();
        });

        AIE.on("data:changed", (evt) => {
            if (evt?.kind === "subjects") populateSubjectDatalist();
        });

        populateSubjectDatalist();
        renderComparison();
    }

    window.AIERealityCheck = { computeComparison, getPersonalRecords, getPortalRecords, getDiscrepancyStates, init };
    document.addEventListener("DOMContentLoaded", init);
})();
