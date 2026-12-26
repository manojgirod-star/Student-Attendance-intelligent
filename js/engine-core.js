/* ==========================================================================
   Attendance Intelligence Engine — Core Kernel (js/engine-core.js)
   Shared schemas, exact BigInt math, audit logger, event bus, and executive
   summary synchronization. Zero external dependencies.
   ========================================================================== */

(function () {
    "use strict";

    const KEYS = Object.freeze({
        // Preserved legacy keys (never rename)
        subjects: "menoozzzz-attendance-subjects-v1",
        history: "menoozzzz-attendance-history-v1",
        calendar: "menoozzzz-attendance-calendar-v1",
        theme: "menoozzzz-attendance-theme-v1",
        // New Attendance Intelligence Engine keys
        personalRecords: "aie-personal-records-v1",
        portalRecords: "aie-portal-records-v1",
        portalImports: "aie-portal-imports-v1",
        discrepancies: "aie-discrepancies-v1",
        evidenceMeta: "aie-evidence-meta-v1",
        activityLogs: "aie-activity-logs-v1",
        subjectMeta: "aie-subject-meta-v1",
        scenarios: "aie-scenarios-v1",
        notifications: "aie-notifications-v1",
        settings: "aie-settings-v1"
    });

    const MAX_ACTIVITY_LOGS = 500;
    const listeners = new Map();

    function makeId(prefix = "id") {
        const raw = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
        return `${prefix}_${raw}`;
    }

    function readJSON(key, fallback) {
        try {
            const raw = localStorage.getItem(key);
            if (!raw) return fallback;
            const parsed = JSON.parse(raw);
            return parsed === null || parsed === undefined ? fallback : parsed;
        } catch {
            return fallback;
        }
    }

    function writeJSON(key, value) {
        try {
            localStorage.setItem(key, JSON.stringify(value));
            return { ok: true };
        } catch (err) {
            return { ok: false, error: err && err.message ? err.message : "Storage unavailable" };
        }
    }

    function on(eventName, handler) {
        if (!listeners.has(eventName)) listeners.set(eventName, new Set());
        listeners.get(eventName).add(handler);
        return () => listeners.get(eventName)?.delete(handler);
    }

    function emit(eventName, payload) {
        const set = listeners.get(eventName);
        if (!set) return;
        set.forEach((handler) => {
            try {
                handler(payload);
            } catch (err) {
                console.error(`[AIE] listener error for "${eventName}":`, err);
            }
        });
    }

    /* Exact BigInt attendance math (basis points = targetPercent * 100) */
    function computeAdvice(conducted, attended, targetPercent = 75) {
        const c = Number(conducted);
        const a = Number(attended);
        const t = Number(targetPercent);
        if (!Number.isSafeInteger(c) || !Number.isSafeInteger(a) || c < 1 || a < 0 || a > c) {
            return null;
        }
        if (!Number.isFinite(t) || t <= 0 || t > 100) {
            return null;
        }

        const targetBasis = BigInt(Math.round(t * 100));
        const fullBasis = 10000n;
        const margin = fullBasis * BigInt(a) - targetBasis * BigInt(c);
        const percentage = (a / c) * 100;
        let required = 0;
        let safeMisses = 0;
        let unreachable = false;

        if (margin < 0n) {
            if (targetBasis === fullBasis) {
                unreachable = true;
            } else {
                const deficit = -margin;
                const divisor = fullBasis - targetBasis;
                required = Number((deficit + divisor - 1n) / divisor);
            }
        } else if (targetBasis > 0n) {
            safeMisses = Number(margin / targetBasis);
        }

        return {
            conducted: c,
            attended: a,
            missed: c - a,
            targetPercent: t,
            percentage,
            margin: Number(margin),
            required,
            safeMisses,
            unreachable,
            onTarget: margin >= 0n,
            exact: margin === 0n
        };
    }

    function normalizeSubjectKey(name) {
        return String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
    }

    function isValidDateStr(value) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
        const dt = new Date(`${value}T00:00:00`);
        if (Number.isNaN(dt.getTime())) return false;
        const y = dt.getFullYear();
        const m = String(dt.getMonth() + 1).padStart(2, "0");
        const d = String(dt.getDate()).padStart(2, "0");
        return `${y}-${m}-${d}` === value;
    }

    function todayISO() {
        const dt = new Date();
        const y = dt.getFullYear();
        const m = String(dt.getMonth() + 1).padStart(2, "0");
        const d = String(dt.getDate()).padStart(2, "0");
        return `${y}-${m}-${d}`;
    }

    function csvSafeCell(value) {
        let text = String(value ?? "");
        if (/^\s*[=+\-@]/.test(text)) text = `'${text}`;
        return `"${text.replaceAll('"', '""')}"`;
    }

    /* RFC-4180 aware lightweight CSV parser (supports quoted commas & newlines) */
    function parseCSV(rawText) {
        const text = String(rawText || "").replace(/^\uFEFF/, "");
        const rows = [];
        let row = [];
        let cell = "";
        let inQuotes = false;

        for (let i = 0; i < text.length; i += 1) {
            const ch = text[i];
            const next = text[i + 1];

            if (inQuotes) {
                if (ch === '"' && next === '"') {
                    cell += '"';
                    i += 1;
                } else if (ch === '"') {
                    inQuotes = false;
                } else {
                    cell += ch;
                }
            } else if (ch === '"') {
                inQuotes = true;
            } else if (ch === ",") {
                row.push(cell.trim());
                cell = "";
            } else if (ch === "\r" && next === "\n") {
                row.push(cell.trim());
                if (row.some((c) => c !== "")) rows.push(row);
                row = [];
                cell = "";
                i += 1;
            } else if (ch === "\n" || ch === "\r") {
                row.push(cell.trim());
                if (row.some((c) => c !== "")) rows.push(row);
                row = [];
                cell = "";
            } else {
                cell += ch;
            }
        }
        row.push(cell.trim());
        if (row.some((c) => c !== "")) rows.push(row);
        return rows;
    }

    function getActivityLogs() {
        const logs = readJSON(KEYS.activityLogs, []);
        return Array.isArray(logs) ? logs : [];
    }

    function logActivity({
        type = "record_updated",
        entityType = "attendance",
        entityId = "",
        summary = "",
        previousValue = null,
        newValue = null,
        meta = null
    }) {
        if (!summary) return null;
        const entry = {
            id: makeId("log"),
            timestamp: new Date().toISOString(),
            type,
            entityType,
            entityId,
            summary,
            previousValue,
            newValue,
            meta
        };
        const logs = getActivityLogs();
        logs.unshift(entry);
        const trimmed = logs.slice(0, MAX_ACTIVITY_LOGS);
        writeJSON(KEYS.activityLogs, trimmed);
        emit("activity:changed", { entry, total: trimmed.length });
        return entry;
    }

    function getOpenDiscrepancyCount() {
        const list = readJSON(KEYS.discrepancies, []);
        if (!Array.isArray(list)) return 0;
        return list.filter((d) => d && d.status !== "resolved" && d.status !== "confirmed_correct").length;
    }

    function getEvidencePendingCount() {
        const list = readJSON(KEYS.evidenceMeta, []);
        if (!Array.isArray(list)) return 0;
        return list.filter((e) => e && e.status === "under_review").length;
    }

    /* Updates the top 3-question Executive Summary strictly from real stored data */
    function renderExecutiveSummary() {
        const attValueEl = document.getElementById("exec-attendance-value");
        const attSubEl = document.getElementById("exec-attendance-sub");
        const attCard = document.getElementById("exec-card-attendance");

        const attnValueEl = document.getElementById("exec-attention-value");
        const attnSubEl = document.getElementById("exec-attention-sub");
        const attnCard = document.getElementById("exec-card-attention");

        const actionValueEl = document.getElementById("exec-action-value");
        const actionSubEl = document.getElementById("exec-action-sub");
        const actionLinkEl = document.getElementById("exec-action-link");

        if (!attValueEl || !attnValueEl || !actionValueEl) return;

        const history = readJSON(KEYS.history, []);
        const subjects = readJSON(KEYS.subjects, []);
        const latest = Array.isArray(history) && history[0] ? history[0] : null;
        const validSubjects = Array.isArray(subjects) ? subjects : [];
        const atRiskSubjects = validSubjects.filter(
            (s) => s && Number.isSafeInteger(s.conducted) && s.conducted > 0 && 4n * BigInt(s.attended) < 3n * BigInt(s.conducted)
        );
        const openDiscrepancies = getOpenDiscrepancyCount();
        const underReviewEvidence = getEvidencePendingCount();

        // 1. What is my attendance?
        if (latest && Number.isSafeInteger(latest.conducted) && latest.conducted > 0) {
            const advice = computeAdvice(latest.conducted, latest.attended, 75);
            if (advice) {
                attValueEl.textContent = `${advice.percentage.toFixed(2)}%`;
                const src = latest.source === "calendar" ? "Calendar import" : "Manual snapshot";
                const statusLabel = advice.onTarget ? (advice.exact ? "Exactly at 75%" : "Above 75% target") : "Below 75% target";
                attSubEl.textContent = `${advice.attended}/${advice.conducted} classes · ${statusLabel} (${src})`;
                attCard.dataset.tone = advice.onTarget ? (advice.exact ? "warn" : "success") : "danger";
            }
        } else {
            attValueEl.textContent = "—";
            attSubEl.textContent = "No snapshot saved yet. Enter class totals below.";
            attCard.dataset.tone = "neutral";
        }

        // 2. Which subjects or records need attention?
        const totalFlags = atRiskSubjects.length + openDiscrepancies + underReviewEvidence;
        if (totalFlags === 0) {
            if (validSubjects.length === 0 && openDiscrepancies === 0) {
                attnValueEl.textContent = "None";
                attnSubEl.textContent = "No subjects below 75% or unverified discrepancies logged.";
            } else {
                attnValueEl.textContent = "All clear";
                attnSubEl.textContent = `${validSubjects.length} ${validSubjects.length === 1 ? "subject" : "subjects"} tracked · 0 mismatches open.`;
            }
            attnCard.dataset.tone = "success";
        } else {
            attnValueEl.textContent = `${totalFlags} ${totalFlags === 1 ? "item" : "items"}`;
            const parts = [];
            if (atRiskSubjects.length > 0) {
                parts.push(`${atRiskSubjects.length} ${atRiskSubjects.length === 1 ? "subject" : "subjects"} below 75%`);
            }
            if (openDiscrepancies > 0) {
                parts.push(`${openDiscrepancies} open ${openDiscrepancies === 1 ? "discrepancy" : "discrepancies"}`);
            }
            if (underReviewEvidence > 0) {
                parts.push(`${underReviewEvidence} evidence under review`);
            }
            attnSubEl.textContent = parts.join(" · ");
            attnCard.dataset.tone = atRiskSubjects.length > 0 || openDiscrepancies > 0 ? "danger" : "warn";
        }

        // 3. What should I do next?
        if (!latest) {
            actionValueEl.textContent = "Record your totals";
            actionSubEl.textContent = "Calculate current attendance to unlock recovery guidance.";
            if (actionLinkEl) {
                actionLinkEl.setAttribute("href", "#calculator");
                actionLinkEl.textContent = "Open calculator";
            }
        } else {
            const advice = computeAdvice(latest.conducted, latest.attended, 75);
            if (!advice.onTarget) {
                actionValueEl.textContent = `Attend next ${advice.required}`;
                actionSubEl.textContent = `Consecutive ${advice.required === 1 ? "class" : "classes"} needed to recover to 75%.`;
                if (actionLinkEl) {
                    actionLinkEl.setAttribute("href", "#planner");
                    actionLinkEl.textContent = "Simulate recovery";
                }
            } else if (openDiscrepancies > 0) {
                actionValueEl.textContent = "Verify mismatches";
                actionSubEl.textContent = `${openDiscrepancies} personal vs. portal ${openDiscrepancies === 1 ? "record needs" : "records need"} review.`;
                if (actionLinkEl) {
                    actionLinkEl.setAttribute("href", "#reality-check");
                    actionLinkEl.textContent = "Open Reality Check";
                }
            } else if (atRiskSubjects.length > 0) {
                const lowest = atRiskSubjects.slice().sort((x, y) => (x.attended / x.conducted) - (y.attended / y.conducted))[0];
                const lowAdv = computeAdvice(lowest.conducted, lowest.attended, 75);
                actionValueEl.textContent = `Focus on ${lowest.name}`;
                actionSubEl.textContent = `Currently ${lowAdv.percentage.toFixed(1)}% · attend next ${lowAdv.required} to reach 75%.`;
                if (actionLinkEl) {
                    actionLinkEl.setAttribute("href", "#subjects");
                    actionLinkEl.textContent = "Review subjects";
                }
            } else if (advice.exact) {
                actionValueEl.textContent = "Protect your 75%";
                actionSubEl.textContent = "Zero safe absences left. Missing the next class drops you below target.";
                if (actionLinkEl) {
                    actionLinkEl.setAttribute("href", "#planner");
                    actionLinkEl.textContent = "Model next class";
                }
            } else {
                actionValueEl.textContent = `${advice.safeMisses} safe ${advice.safeMisses === 1 ? "buffer" : "buffers"}`;
                actionSubEl.textContent = `You can miss up to ${advice.safeMisses} consecutive ${advice.safeMisses === 1 ? "class" : "classes"} above 75%.`;
                if (actionLinkEl) {
                    actionLinkEl.setAttribute("href", "#overview");
                    actionLinkEl.textContent = "View breakdown";
                }
            }
        }
    }

    window.AIE = {
        KEYS,
        makeId,
        readJSON,
        writeJSON,
        on,
        emit,
        computeAdvice,
        normalizeSubjectKey,
        isValidDateStr,
        todayISO,
        csvSafeCell,
        parseCSV,
        getActivityLogs,
        logActivity,
        renderExecutiveSummary
    };
})();
