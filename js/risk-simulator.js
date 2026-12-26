/* ==========================================================================
   Attendance Intelligence Engine — Stage 5:
   Semester Risk Radar & Sandboxed Attendance Scenario Simulator
   Explainable deterministic calculations — zero fake risk scores.
   ========================================================================== */

(function () {
    "use strict";

    const AIE = window.AIE;
    if (!AIE) return;

    function getSubjectMeta() {
        const meta = AIE.readJSON(AIE.KEYS.subjectMeta, {});
        return meta && typeof meta === "object" && !Array.isArray(meta) ? meta : {};
    }

    function saveSubjectMeta(meta) {
        return AIE.writeJSON(AIE.KEYS.subjectMeta, meta);
    }

    function getSubjects() {
        const list = AIE.readJSON(AIE.KEYS.subjects, []);
        return Array.isArray(list) ? list : [];
    }

    function analyzeSubjectRisk(subject, metaEntry = {}) {
        const target = Number.isFinite(Number(metaEntry.targetPercent)) && Number(metaEntry.targetPercent) >= 1 && Number(metaEntry.targetPercent) <= 100
            ? Number(metaEntry.targetPercent)
            : 75;
        const hasRemaining = Number.isSafeInteger(metaEntry.remainingClasses) && metaEntry.remainingClasses >= 0;
        const remaining = hasRemaining ? metaEntry.remainingClasses : null;

        if (!subject || !Number.isSafeInteger(subject.conducted) || subject.conducted < 1) {
            return {
                subject,
                target,
                remaining,
                category: "insufficient",
                label: "Insufficient data",
                advice: null,
                maxAchievable: null,
                minPossible: null,
                reason: "No conducted classes are recorded yet for this subject. Add class counts to assess risk."
            };
        }

        const advice = AIE.computeAdvice(subject.conducted, subject.attended, target);
        const maxAchievable = remaining !== null
            ? ((subject.attended + remaining) / (subject.conducted + remaining || 1)) * 100
            : null;
        const minPossible = remaining !== null
            ? (subject.attended / (subject.conducted + remaining || 1)) * 100
            : null;

        let category = "safe";
        let label = "Safe";
        let reason = "";

        if (!advice.onTarget) {
            if (advice.unreachable) {
                category = "critical";
                label = "Critical";
                reason = `Current attendance is ${advice.percentage.toFixed(2)}%. A 100% target cannot be recovered after an absence.`;
            } else if (remaining !== null && advice.required > remaining) {
                category = "critical";
                label = "Critical";
                reason = `At ${advice.percentage.toFixed(2)}%, reaching ${target}% requires ${advice.required} consecutive classes, but only ${remaining} remain. Best possible semester-end is ${maxAchievable.toFixed(2)}%.`;
            } else if (advice.percentage < target - 10) {
                category = "critical";
                label = "Critical";
                reason = `Currently ${advice.percentage.toFixed(2)}% — more than 10 percentage points below the ${target}% target. Needs ${advice.required} consecutive classes to recover.`;
            } else {
                category = "watch";
                label = "Watch";
                reason = `Below ${target}% at ${advice.percentage.toFixed(2)}%. Attend the next ${advice.required} consecutive ${advice.required === 1 ? "class" : "classes"} to recover${remaining !== null ? ` (${remaining} remaining scheduled)` : ""}.`;
            }
        } else if (advice.safeMisses <= 2) {
            category = "watch";
            label = "Watch";
            reason = advice.exact
                ? `Exactly at ${target}% (${advice.percentage.toFixed(2)}%) with 0 safe misses. Missing the next class pushes this subject below target.`
                : `On target at ${advice.percentage.toFixed(2)}%, but only ${advice.safeMisses} safe ${advice.safeMisses === 1 ? "miss remains" : "misses remain"} before dropping below ${target}%.`;
        } else {
            category = "safe";
            label = "Safe";
            reason = `Healthy margin at ${advice.percentage.toFixed(2)}%. You can miss up to ${advice.safeMisses} consecutive classes and remain at or above ${target}%.`;
        }

        return { subject, target, remaining, category, label, advice, maxAchievable, minPossible, reason };
    }

    function computeAllRisks() {
        const meta = getSubjectMeta();
        return getSubjects().map((s) => analyzeSubjectRisk(s, meta[s.id] || {}));
    }

    function renderRiskRadar() {
        const listEl = document.getElementById("rr-list");
        if (!listEl) return;

        const risks = computeAllRisks();
        const counts = {
            safe: risks.filter((r) => r.category === "safe").length,
            watch: risks.filter((r) => r.category === "watch").length,
            critical: risks.filter((r) => r.category === "critical").length,
            insufficient: risks.filter((r) => r.category === "insufficient").length
        };

        const setText = (id, v) => {
            const el = document.getElementById(id);
            if (el) el.textContent = String(v);
        };
        setText("rr-count-safe", counts.safe);
        setText("rr-count-watch", counts.watch);
        setText("rr-count-critical", counts.critical);
        setText("rr-count-insufficient", counts.insufficient);

        listEl.replaceChildren();
        if (risks.length === 0) {
            const empty = document.createElement("p");
            empty.className = "empty-state";
            empty.textContent = "Add subjects in the Course Ledger above to activate Semester Risk Radar.";
            listEl.append(empty);
            return;
        }

        // Order: critical -> watch -> insufficient -> safe
        const order = { critical: 0, watch: 1, insufficient: 2, safe: 3 };
        risks.sort((a, b) => order[a.category] - order[b.category] || a.subject.name.localeCompare(b.subject.name));

        risks.forEach((r) => {
            const card = document.createElement("article");
            card.className = `rr-card is-${r.category}`;

            const top = document.createElement("div");
            top.className = "rr-card-top";
            const name = document.createElement("h4");
            name.textContent = r.subject.name;
            const pill = document.createElement("span");
            pill.className = `aie-pill is-risk-${r.category}`;
            pill.textContent = r.label;
            top.append(name, pill);

            const stats = document.createElement("div");
            stats.className = "rr-stats";
            const addStat = (lbl, val) => {
                const s = document.createElement("div");
                const sp = document.createElement("span");
                sp.textContent = lbl;
                const st = document.createElement("strong");
                st.textContent = val;
                s.append(sp, st);
                stats.append(s);
            };
            addStat("Current", r.advice ? `${r.advice.percentage.toFixed(2)}%` : "—");
            addStat("Target", `${r.target}%`);
            addStat("Recovery", r.advice ? (r.advice.unreachable ? "N/A" : String(r.advice.required)) : "—");
            addStat("Remaining", r.remaining !== null ? String(r.remaining) : "Not set");
            addStat("Max End %", r.maxAchievable !== null ? `${r.maxAchievable.toFixed(1)}%` : "—");

            const reason = document.createElement("p");
            reason.className = "rr-reason";
            reason.textContent = r.reason;

            const cfg = document.createElement("div");
            cfg.className = "rr-meta-form";
            const targetIn = document.createElement("input");
            targetIn.type = "number";
            targetIn.min = "1";
            targetIn.max = "100";
            targetIn.step = "0.5";
            targetIn.value = String(r.target);
            targetIn.setAttribute("aria-label", `Target percentage for ${r.subject.name}`);
            targetIn.title = "Required target (%)";

            const remIn = document.createElement("input");
            remIn.type = "number";
            remIn.min = "0";
            remIn.step = "1";
            remIn.placeholder = "Remaining";
            remIn.value = r.remaining !== null ? String(r.remaining) : "";
            remIn.setAttribute("aria-label", `Remaining classes for ${r.subject.name}`);
            remIn.title = "Remaining scheduled classes";

            const saveBtn = document.createElement("button");
            saveBtn.type = "button";
            saveBtn.className = "secondary-button";
            saveBtn.textContent = "Save plan";
            saveBtn.addEventListener("click", () => {
                const t = Number(targetIn.value);
                const remRaw = remIn.value.trim();
                const remVal = remRaw === "" ? null : Number(remRaw);
                if (!Number.isFinite(t) || t < 1 || t > 100) return;
                if (remVal !== null && (!Number.isSafeInteger(remVal) || remVal < 0)) return;
                const allMeta = getSubjectMeta();
                allMeta[r.subject.id] = { targetPercent: t, remainingClasses: remVal };
                saveSubjectMeta(allMeta);
                AIE.logActivity({
                    type: "subject_meta_updated",
                    entityType: "subject",
                    entityId: r.subject.id,
                    summary: `Updated risk target for "${r.subject.name}"`,
                    newValue: `Target ${t}% · Remaining: ${remVal !== null ? remVal : "not set"}`
                });
                renderRiskRadar();
                populateSimSource();
            });

            const lblT = document.createElement("label");
            lblT.className = "rr-inline-field";
            lblT.textContent = "Target %";
            lblT.append(targetIn);
            const lblR = document.createElement("label");
            lblR.className = "rr-inline-field";
            lblR.textContent = "Remaining";
            lblR.append(remIn);

            cfg.append(lblT, lblR, saveBtn);
            card.append(top, stats, reason, cfg);
            listEl.append(card);
        });
    }

    /* ---------------- Scenario Simulator ---------------- */

    function populateSimSource() {
        const sel = document.getElementById("sim-source");
        if (!sel) return;
        const currentVal = sel.value;
        sel.replaceChildren();

        const optSnap = document.createElement("option");
        optSnap.value = "snapshot";
        optSnap.textContent = "Latest calculator snapshot";
        sel.append(optSnap);

        getSubjects().forEach((s) => {
            const opt = document.createElement("option");
            opt.value = `subject:${s.id}`;
            opt.textContent = `${s.name} (${s.attended}/${s.conducted})`;
            sel.append(opt);
        });

        if ([...sel.options].some((o) => o.value === currentVal)) {
            sel.value = currentVal;
        }
    }

    function resolveSimBaseline() {
        const sel = document.getElementById("sim-source")?.value || "snapshot";
        const meta = getSubjectMeta();
        if (sel.startsWith("subject:")) {
            const id = sel.slice("subject:".length);
            const subj = getSubjects().find((s) => s.id === id);
            if (!subj || subj.conducted < 1) return null;
            const m = meta[id] || {};
            return {
                label: subj.name,
                conducted: subj.conducted,
                attended: subj.attended,
                target: m.targetPercent || 75,
                remaining: Number.isSafeInteger(m.remainingClasses) ? m.remainingClasses : null
            };
        }
        const history = AIE.readJSON(AIE.KEYS.history, []);
        const latest = Array.isArray(history) && history[0] ? history[0] : null;
        if (!latest || latest.conducted < 1) return null;
        return {
            label: "Overall snapshot",
            conducted: latest.conducted,
            attended: latest.attended,
            target: 75,
            remaining: null
        };
    }

    function runSimulation(attendDelta, missDelta, overrideTarget = null) {
        const out = document.getElementById("sim-output");
        const fb = document.getElementById("sim-feedback");
        if (!out) return;
        if (fb) fb.textContent = "";

        const base = resolveSimBaseline();
        if (!base) {
            out.hidden = true;
            if (fb) fb.textContent = "No valid baseline yet. Calculate attendance or choose a subject with conducted classes.";
            return;
        }

        const target = overrideTarget !== null ? overrideTarget : Number(document.getElementById("sim-target")?.value || base.target || 75);
        if (!Number.isFinite(target) || target < 1 || target > 100) {
            if (fb) fb.textContent = "Target must be between 1% and 100%.";
            return;
        }
        if (!Number.isSafeInteger(attendDelta) || !Number.isSafeInteger(missDelta) || attendDelta < 0 || missDelta < 0) {
            if (fb) fb.textContent = "Enter non-negative whole class counts.";
            return;
        }

        const current = AIE.computeAdvice(base.conducted, base.attended, target);
        const projConducted = base.conducted + attendDelta + missDelta;
        const projAttended = base.attended + attendDelta;
        const projected = AIE.computeAdvice(projConducted, projAttended, target);
        if (!current || !projected) return;

        const delta = projected.percentage - current.percentage;
        const deltaStr = `${delta >= 0 ? "+" : ""}${delta.toFixed(2)}%`;

        document.getElementById("sim-current-label").textContent = `${base.label} (${current.attended}/${current.conducted})`;
        document.getElementById("sim-current-pct").textContent = `${current.percentage.toFixed(2)}%`;
        document.getElementById("sim-proj-label").textContent = `After +${attendDelta} attended, +${missDelta} missed (${projected.attended}/${projected.conducted})`;
        document.getElementById("sim-proj-pct").textContent = `${projected.percentage.toFixed(2)}%`;
        document.getElementById("sim-delta").textContent = deltaStr;
        document.getElementById("sim-delta").dataset.sign = delta > 0 ? "up" : delta < 0 ? "down" : "flat";

        const note = projected.onTarget
            ? `Meets ${target}% target. Safe consecutive misses available: ${projected.safeMisses}.`
            : projected.unreachable
                ? "100% target cannot be recovered after an absence."
                : `Still below ${target}%. Needs ${projected.required} more consecutive attended ${projected.required === 1 ? "class" : "classes"}.`;
        document.getElementById("sim-note").textContent = `${note} (Hypothetical only — saved records are untouched.)`;
        out.hidden = false;
    }

    function init() {
        if (!document.getElementById("rr-list") && !document.getElementById("sim-form")) return;

        document.getElementById("sim-form")?.addEventListener("submit", (e) => {
            e.preventDefault();
            const att = Number(document.getElementById("sim-attend").value || 0);
            const miss = Number(document.getElementById("sim-miss").value || 0);
            runSimulation(att, miss);
        });

        document.querySelectorAll("[data-sim-preset]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const preset = btn.dataset.simPreset;
                const base = resolveSimBaseline();
                const target = Number(document.getElementById("sim-target")?.value || base?.target || 75);
                if (!base) {
                    runSimulation(0, 0);
                    return;
                }
                if (preset === "attend5") {
                    document.getElementById("sim-attend").value = "5";
                    document.getElementById("sim-miss").value = "0";
                    runSimulation(5, 0, target);
                } else if (preset === "miss2") {
                    document.getElementById("sim-attend").value = "0";
                    document.getElementById("sim-miss").value = "2";
                    runSimulation(0, 2, target);
                } else if (preset === "all-remaining") {
                    const rem = base.remaining !== null ? base.remaining : 20;
                    document.getElementById("sim-attend").value = String(rem);
                    document.getElementById("sim-miss").value = "0";
                    runSimulation(rem, 0, target);
                } else if (preset === "reach75") {
                    const adv = AIE.computeAdvice(base.conducted, base.attended, 75);
                    document.getElementById("sim-target").value = "75";
                    document.getElementById("sim-attend").value = String(adv.required);
                    document.getElementById("sim-miss").value = "0";
                    runSimulation(adv.required, 0, 75);
                }
            });
        });

        AIE.on("data:changed", () => {
            renderRiskRadar();
            populateSimSource();
        });

        renderRiskRadar();
        populateSimSource();
    }

    window.AIERisk = { computeAllRisks, analyzeSubjectRisk, getSubjectMeta, init };
    document.addEventListener("DOMContentLoaded", init);
})();
