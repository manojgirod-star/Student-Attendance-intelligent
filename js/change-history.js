/* ==========================================================================
   Attendance Intelligence Engine — Stage 4: Attendance Change History
   Read-only chronological audit timeline of all records, edits, imports,
   discrepancies, resolutions, and evidence events.
   ========================================================================== */

(function () {
    "use strict";

    const AIE = window.AIE;
    if (!AIE) return;

    let entityFilter = "all";
    let searchQuery = "";
    let showLimit = 25;

    function formatEntityBadge(entityType) {
        const map = {
            snapshot: "Snapshot",
            subject: "Subject",
            calendar: "Calendar",
            personal_record: "Personal",
            portal_record: "Portal",
            portal_import: "CSV Import",
            discrepancy: "Discrepancy",
            evidence: "Evidence"
        };
        return map[entityType] || "Event";
    }

    function renderTimeline() {
        const listEl = document.getElementById("ch-timeline");
        const countEl = document.getElementById("ch-count");
        const moreBtn = document.getElementById("ch-load-more");
        if (!listEl) return;

        const all = AIE.getActivityLogs();
        if (countEl) countEl.textContent = `${all.length} ${all.length === 1 ? "event" : "events"}`;

        const q = searchQuery.trim().toLowerCase();
        const filtered = all.filter((entry) => {
            if (entityFilter !== "all" && entry.entityType !== entityFilter) return false;
            if (q && !`${entry.summary} ${entry.previousValue || ""} ${entry.newValue || ""} ${entry.entityType}`.toLowerCase().includes(q)) {
                return false;
            }
            return true;
        });

        const visible = filtered.slice(0, showLimit);
        listEl.replaceChildren();

        if (all.length === 0) {
            const empty = document.createElement("p");
            empty.className = "empty-state";
            empty.textContent = "No activity logged yet. Calculations, subject edits, portal comparisons, and evidence events will appear here automatically.";
            listEl.append(empty);
            if (moreBtn) moreBtn.hidden = true;
            return;
        }

        if (visible.length === 0) {
            const empty = document.createElement("p");
            empty.className = "empty-state";
            empty.textContent = "No timeline events match the current filter.";
            listEl.append(empty);
            if (moreBtn) moreBtn.hidden = true;
            return;
        }

        visible.forEach((entry) => {
            const item = document.createElement("li");
            item.className = "ch-item";

            const dot = document.createElement("span");
            dot.className = `ch-dot is-${entry.entityType || "default"}`;
            dot.setAttribute("aria-hidden", "true");

            const body = document.createElement("div");
            body.className = "ch-body";

            const head = document.createElement("div");
            head.className = "ch-head";
            const badge = document.createElement("span");
            badge.className = "ch-badge";
            badge.textContent = formatEntityBadge(entry.entityType);

            const time = document.createElement("time");
            time.dateTime = entry.timestamp;
            time.textContent = new Date(entry.timestamp).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
            head.append(badge, time);

            const summary = document.createElement("p");
            summary.className = "ch-summary";
            summary.textContent = entry.summary;

            body.append(head, summary);

            if (entry.previousValue !== null || entry.newValue !== null) {
                const diff = document.createElement("div");
                diff.className = "ch-diff";
                if (entry.previousValue !== null && entry.previousValue !== undefined) {
                    const prev = document.createElement("span");
                    prev.className = "ch-prev";
                    prev.textContent = entry.previousValue;
                    diff.append(prev);
                }
                if (entry.previousValue !== null && entry.newValue !== null) {
                    const arrow = document.createElement("span");
                    arrow.className = "ch-arrow";
                    arrow.setAttribute("aria-hidden", "true");
                    arrow.textContent = "→";
                    diff.append(arrow);
                }
                if (entry.newValue !== null && entry.newValue !== undefined) {
                    const next = document.createElement("span");
                    next.className = "ch-next";
                    next.textContent = entry.newValue;
                    diff.append(next);
                }
                body.append(diff);
            }

            item.append(dot, body);
            listEl.append(item);
        });

        if (moreBtn) {
            moreBtn.hidden = filtered.length <= showLimit;
            moreBtn.textContent = `Show more (${filtered.length - showLimit} older)`;
        }
    }

    function init() {
        const listEl = document.getElementById("ch-timeline");
        if (!listEl) return;

        document.getElementById("ch-filter-entity")?.addEventListener("change", (e) => {
            entityFilter = e.target.value || "all";
            showLimit = 25;
            renderTimeline();
        });
        document.getElementById("ch-search")?.addEventListener("input", (e) => {
            searchQuery = e.target.value || "";
            showLimit = 25;
            renderTimeline();
        });
        document.getElementById("ch-load-more")?.addEventListener("click", () => {
            showLimit += 25;
            renderTimeline();
        });

        AIE.on("activity:changed", renderTimeline);
        renderTimeline();
    }

    window.AIEChangeHistory = { renderTimeline, init };
    document.addEventListener("DOMContentLoaded", init);
})();
