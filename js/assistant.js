/* ==========================================================================
   Attendance Intelligence Engine — Stage 7: Smart Attendance Assistant
   Local deterministic assistant backed strictly by actual stored records.
   Zero external AI API keys. Zero fabricated statistics.
   ========================================================================== */

(function () {
    "use strict";

    const AIE = window.AIE;
    if (!AIE) return;

    function answerQuestion(rawQuery) {
        const q = String(rawQuery || "").trim().toLowerCase();
        if (!q) return { answer: "Ask a question about your attendance, subjects, discrepancies, evidence, or projections.", formula: "" };

        const history = AIE.readJSON(AIE.KEYS.history, []);
        const latest = Array.isArray(history) && history[0] ? history[0] : null;
        const subjects = AIE.readJSON(AIE.KEYS.subjects, []);
        const validSubjects = Array.isArray(subjects) ? subjects : [];
        const discrepancies = AIE.readJSON(AIE.KEYS.discrepancies, []);
        const evidence = AIE.readJSON(AIE.KEYS.evidenceMeta, []);
        const risks = window.AIERisk ? window.AIERisk.computeAllRisks() : [];

        // Check if query mentions a specific subject
        const matchedSubject = validSubjects.find((s) => s?.name && q.includes(s.name.toLowerCase()));

        // 1. Lowest / highest attendance subject
        if (/lowest|worst|weakest|behind|minimum/.test(q)) {
            const started = validSubjects.filter((s) => s.conducted > 0);
            if (!started.length) {
                return { answer: "No subjects with conducted classes are saved yet. Add your subjects first so I can compare them.", formula: "Source: Subject ledger (0 active)" };
            }
            const sorted = started.slice().sort((a, b) => (a.attended / a.conducted) - (b.attended / b.conducted));
            const low = sorted[0];
            const adv = AIE.computeAdvice(low.conducted, low.attended, 75);
            return {
                answer: `Your lowest subject is ${low.name} at ${adv.percentage.toFixed(2)}% (${low.attended}/${low.conducted}). ${adv.onTarget ? `It is currently on track with ${adv.safeMisses} safe miss(es).` : `You need to attend the next ${adv.required} consecutive class(es) to reach 75%.`}`,
                formula: `Formula: ${low.attended} / ${low.conducted} = ${adv.percentage.toFixed(2)}% · Compared ${started.length} subject(s)`
            };
        }

        // 2. Discrepancies / verification / portal mismatch
        if (/verif|mismatch|discrepanc|portal|reality/.test(q)) {
            const open = (Array.isArray(discrepancies) ? discrepancies : []).filter((d) => d.status !== "resolved" && d.status !== "confirmed_correct");
            if (!open.length) {
                return { answer: "No records currently require verification. All compared items are matched or resolved (or no portal comparisons have been added yet).", formula: `Checked ${(discrepancies || []).length} discrepancy record(s)` };
            }
            const summaryList = open.slice(0, 5).map((d) => `${d.subject} (${d.date}: ${d.category})`).join("; ");
            return {
                answer: `${open.length} record(s) need verification: ${summaryList}${open.length > 5 ? " ..." : ""}. Open Attendance Reality Check to update statuses or attach evidence.`,
                formula: `Source: Reality Check state · ${open.length} open item(s)`
            };
        }

        // 3. Evidence status
        if (/evidence|proof|screenshot|pdf|vault/.test(q)) {
            const evList = Array.isArray(evidence) ? evidence : [];
            if (!evList.length) return { answer: "Your Evidence Vault is currently empty.", formula: "Source: Evidence Vault (0 items)" };
            const underReview = evList.filter((e) => e.status === "under_review").length;
            const resolved = evList.filter((e) => e.status === "resolved").length;
            const attached = evList.filter((e) => e.status === "attached").length;
            return {
                answer: `You have ${evList.length} evidence item(s): ${attached} attached, ${underReview} under review, and ${resolved} resolved.`,
                formula: "Source: Evidence Vault metadata"
            };
        }

        // 4. Risk explanation (specific subject or all)
        if (/risk|danger|critical|watch|why/.test(q)) {
            if (matchedSubject) {
                const r = risks.find((x) => x.subject.id === matchedSubject.id);
                if (r) {
                    return { answer: `${matchedSubject.name} is classified as ${r.label}: ${r.reason}`, formula: `Rule: Target ${r.target}% · ${matchedSubject.attended}/${matchedSubject.conducted}` };
                }
            }
            const flagged = risks.filter((r) => r.category === "critical" || r.category === "watch");
            if (!flagged.length) {
                return { answer: validSubjects.length ? "None of your subjects are currently flagged as Watch or Critical." : "Add subjects first so Semester Risk Radar can evaluate them.", formula: `Evaluated ${risks.length} subject(s)` };
            }
            return {
                answer: flagged.map((r) => `${r.subject.name} [${r.label}]: ${r.reason}`).join(" | "),
                formula: `Evaluated ${risks.length} subject(s) against configured targets`
            };
        }

        // 5. Projection ("after 10 classes", "miss 3 classes", "attend 5")
        const numMatch = q.match(/(\d+)\s*(class|classes|session|sessions)?/);
        if (/after|next|if i|miss|attend|what will/.test(q) && numMatch && (matchedSubject || latest)) {
            const count = Number(numMatch[1]);
            const isMiss = /miss|skip|bunk|absent/.test(q);
            const src = matchedSubject || latest;
            if (!src || src.conducted < 1) {
                return { answer: "Record conducted classes first before running projections.", formula: "" };
            }
            const newC = src.conducted + count;
            const newA = isMiss ? src.attended : src.attended + count;
            const projPct = (newA / newC) * 100;
            const adv = AIE.computeAdvice(newC, newA, 75);
            return {
                answer: `If you ${isMiss ? "miss" : "attend"} the next ${count} ${count === 1 ? "class" : "classes"} (${matchedSubject ? matchedSubject.name : "overall snapshot"}), your attendance will move from ${((src.attended / src.conducted) * 100).toFixed(2)}% to ${projPct.toFixed(2)}% (${newA}/${newC}). ${adv.onTarget ? `Safe misses after that: ${adv.safeMisses}.` : `Classes needed after that: ${adv.required}.`}`,
                formula: `Calculation: (${src.attended} ${isMiss ? "+ 0" : `+ ${count}`}) / (${src.conducted} + ${count}) = ${projPct.toFixed(2)}%`
            };
        }

        // 6. Classes needed / safe bunks (subject or overall)
        if (/need|reach|recover|safe|bunk|skip|how many/.test(q)) {
            const src = matchedSubject || latest;
            const label = matchedSubject ? matchedSubject.name : "Overall attendance";
            if (!src || src.conducted < 1) {
                return { answer: "Calculate your attendance or add subject class counts first so I can compute exact numbers.", formula: "" };
            }
            const adv = AIE.computeAdvice(src.conducted, src.attended, 75);
            if (!adv.onTarget) {
                return {
                    answer: `${label} is ${adv.percentage.toFixed(2)}% (${src.attended}/${src.conducted}). You need to attend ${adv.required} consecutive ${adv.required === 1 ? "class" : "classes"} without missing any to reach 75%.`,
                    formula: `Formula: 4 * (${src.attended} + x) >= 3 * (${src.conducted} + x)  =>  x >= ${adv.required}`
                };
            }
            return {
                answer: `${label} is ${adv.percentage.toFixed(2)}% (${src.attended}/${src.conducted}). You can safely miss up to ${adv.safeMisses} consecutive ${adv.safeMisses === 1 ? "class" : "classes"} and stay at or above 75%.`,
                formula: `Formula: floor((4 * ${src.attended} - 3 * ${src.conducted}) / 3) = ${adv.safeMisses}`
            };
        }

        // 7. Recent changes / history
        if (/history|change|recent|log|timeline/.test(q)) {
            const logs = AIE.getActivityLogs().slice(0, 3);
            if (!logs.length) return { answer: "No activity has been recorded in Change History yet.", formula: "" };
            return {
                answer: `Latest ${logs.length} event(s): ${logs.map((l) => l.summary).join(" • ")}`,
                formula: `Total logged events: ${AIE.getActivityLogs().length}`
            };
        }

        // Default status summary
        if (latest) {
            const adv = AIE.computeAdvice(latest.conducted, latest.attended, 75);
            return {
                answer: `Your latest snapshot is ${adv.percentage.toFixed(2)}% (${adv.attended}/${adv.conducted}). Try asking: "Which subject has my lowest attendance?", "Which records need verification?", "How many classes do I need?", or "What will my attendance be after 10 classes?"`,
                formula: `Based on local snapshot · ${validSubjects.length} subject(s) tracked`
            };
        }
        return {
            answer: "No attendance snapshot is saved yet. Enter your class totals in the Calculator first, or ask about subjects, discrepancies, or evidence.",
            formula: ""
        };
    }

    function appendMessage(role, text, formula = "") {
        const log = document.getElementById("assistant-messages");
        if (!log) return;
        const msg = document.createElement("div");
        msg.className = `asst-msg is-${role}`;
        const p = document.createElement("p");
        p.textContent = text;
        msg.append(p);
        if (formula) {
            const f = document.createElement("span");
            f.className = "asst-formula";
            f.textContent = formula;
            msg.append(f);
        }
        log.append(msg);
        log.scrollTop = log.scrollHeight;
    }

    function init() {
        const form = document.getElementById("assistant-form");
        if (!form) return;

        form.addEventListener("submit", (e) => {
            e.preventDefault();
            const input = document.getElementById("assistant-input");
            const q = (input.value || "").trim();
            if (!q) return;
            appendMessage("user", q);
            const res = answerQuestion(q);
            appendMessage("assistant", res.answer, res.formula);
            input.value = "";
        });

        document.querySelectorAll("[data-asst-prompt]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const q = btn.dataset.asstPrompt;
                if (!q) return;
                appendMessage("user", q);
                const res = answerQuestion(q);
                appendMessage("assistant", res.answer, res.formula);
            });
        });
    }

    window.AIEAssistant = { answerQuestion, init };
    document.addEventListener("DOMContentLoaded", init);
})();
