/* ==========================================================================
   Attendance Intelligence Engine — Stage 7: Intelligence Reports
   Comprehensive CSV & multi-page PDF 1.4 exports from ACTUAL stored data only.
   ========================================================================== */

(function () {
    "use strict";

    const AIE = window.AIE;
    if (!AIE) return;

    function gatherData() {
        const history = AIE.readJSON(AIE.KEYS.history, []);
        const subjects = AIE.readJSON(AIE.KEYS.subjects, []);
        const discrepancies = AIE.readJSON(AIE.KEYS.discrepancies, []);
        const evidence = AIE.readJSON(AIE.KEYS.evidenceMeta, []);
        const logs = AIE.getActivityLogs().slice(0, 40);
        const risks = window.AIERisk ? window.AIERisk.computeAllRisks() : [];
        return {
            latest: Array.isArray(history) && history[0] ? history[0] : null,
            subjects: Array.isArray(subjects) ? subjects : [],
            discrepancies: Array.isArray(discrepancies) ? discrepancies : [],
            evidence: Array.isArray(evidence) ? evidence : [],
            logs,
            risks,
            generatedAt: new Date()
        };
    }

    function hasAnyData(d) {
        return Boolean(d.latest || d.subjects.length || d.discrepancies.length || d.evidence.length || d.logs.length);
    }

    function buildIntelCsv(d) {
        const rows = [
            ["Attendance Intelligence Engine — Full Report"],
            ["Generated At", d.generatedAt.toISOString()],
            [],
            ["=== OVERALL SNAPSHOT ==="],
            ["Conducted", "Attended", "Missed", "Percentage", "Source"]
        ];
        if (d.latest) {
            rows.push([
                d.latest.conducted,
                d.latest.attended,
                d.latest.conducted - d.latest.attended,
                `${((d.latest.attended / d.latest.conducted) * 100).toFixed(2)}%`,
                d.latest.source || "manual"
            ]);
        } else {
            rows.push(["No snapshot saved"]);
        }

        rows.push([], ["=== SUBJECTS & RISK RADAR ==="], ["Subject", "Conducted", "Attended", "Current %", "Target %", "Risk", "Explanation"]);
        d.risks.forEach((r) => {
            rows.push([
                r.subject.name,
                r.subject.conducted,
                r.subject.attended,
                r.advice ? `${r.advice.percentage.toFixed(2)}%` : "N/A",
                `${r.target}%`,
                r.label,
                r.reason
            ]);
        });

        rows.push([], ["=== DISCREPANCIES (REALITY CHECK) ==="], ["Subject", "Date", "Slot", "Category", "Personal", "Portal", "Verification Status", "Note"]);
        d.discrepancies.forEach((x) => {
            rows.push([x.subject, x.date, x.slot || "", x.category, x.personalStatus || "missing", x.portalStatus || "missing", x.status, x.note || ""]);
        });

        rows.push([], ["=== EVIDENCE VAULT ==="], ["Subject", "Date", "File", "Status", "Notes"]);
        d.evidence.forEach((e) => {
            rows.push([e.subject, e.date, e.fileName || "note-only", e.status, e.notes || ""]);
        });

        rows.push([], ["=== CHANGE HISTORY (LATEST 40) ==="], ["Timestamp", "Type", "Summary", "Previous", "New"]);
        d.logs.forEach((l) => {
            rows.push([l.timestamp, l.entityType, l.summary, l.previousValue || "", l.newValue || ""]);
        });

        return `\uFEFF${rows.map((r) => r.map(AIE.csvSafeCell).join(",")).join("\r\n")}`;
    }

    function safePdf(text) {
        return String(text ?? "")
            .normalize("NFKD")
            .replace(/[\u0300-\u036f]/g, "")
            .replace(/[^\x20-\x7E]/g, "?");
    }

    function wrapLine(text, maxLen = 84) {
        const words = safePdf(text).split(/\s+/);
        const lines = [];
        let cur = "";
        words.forEach((w) => {
            if (!w) return;
            if (cur && `${cur} ${w}`.length > maxLen) {
                lines.push(cur);
                cur = w;
            } else {
                cur = cur ? `${cur} ${w}` : w;
            }
        });
        if (cur) lines.push(cur);
        return lines.length ? lines : [""];
    }

    function pdfLit(v) {
        return safePdf(v).replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");
    }

    function buildIntelPdf(d) {
        const lines = [
            { text: "ATTENDANCE INTELLIGENCE ENGINE", kind: "title" },
            { text: "Don't just calculate attendance. Understand, verify and protect it.", kind: "sub" },
            { text: `Generated: ${d.generatedAt.toLocaleString()}`, kind: "body" },
            { text: "", kind: "body" },
            { text: "1. OVERALL ATTENDANCE", kind: "heading" }
        ];
        if (d.latest) {
            const pct = ((d.latest.attended / d.latest.conducted) * 100).toFixed(2);
            lines.push({ text: `Attended: ${d.latest.attended} / ${d.latest.conducted} (${pct}%) | Missed: ${d.latest.conducted - d.latest.attended} | Source: ${d.latest.source || "manual"}`, kind: "body" });
        } else {
            lines.push({ text: "No calculator snapshot saved.", kind: "body" });
        }

        lines.push({ text: "", kind: "body" }, { text: "2. SUBJECT RISK ANALYSIS", kind: "heading" });
        if (d.risks.length) {
            d.risks.forEach((r) => {
                const pct = r.advice ? `${r.advice.percentage.toFixed(2)}%` : "No classes";
                lines.push({ text: `${r.subject.name} [${r.label}] - ${pct} (Target ${r.target}%)`, kind: "strong" });
                lines.push({ text: `  ${r.reason}`, kind: "body" });
            });
        } else {
            lines.push({ text: "No subjects saved.", kind: "body" });
        }

        lines.push({ text: "", kind: "body" }, { text: "3. REALITY CHECK DISCREPANCIES", kind: "heading" });
        if (d.discrepancies.length) {
            d.discrepancies.forEach((x) => {
                lines.push({ text: `${x.subject} (${x.date}) | ${x.category} | Personal: ${x.personalStatus || "missing"} vs Portal: ${x.portalStatus || "missing"} | Status: ${x.status}`, kind: "body" });
            });
        } else {
            lines.push({ text: "No active discrepancies recorded.", kind: "body" });
        }

        lines.push({ text: "", kind: "body" }, { text: "4. EVIDENCE VAULT", kind: "heading" });
        if (d.evidence.length) {
            d.evidence.forEach((e) => {
                lines.push({ text: `${e.subject} (${e.date}) | ${e.fileName || "note only"} | Status: ${e.status}`, kind: "body" });
            });
        } else {
            lines.push({ text: "No evidence items stored.", kind: "body" });
        }

        lines.push({ text: "", kind: "body" }, { text: "5. RECENT CHANGE HISTORY", kind: "heading" });
        if (d.logs.length) {
            d.logs.slice(0, 20).forEach((l) => {
                lines.push({ text: `[${l.timestamp.slice(0, 16).replace("T", " ")}] ${l.summary}`, kind: "body" });
            });
        } else {
            lines.push({ text: "No activity recorded yet.", kind: "body" });
        }

        const flat = lines.flatMap((l) => wrapLine(l.text, 82).map((t, i) => ({ text: t, kind: i === 0 ? l.kind : "body" })));
        const pages = [];
        for (let i = 0; i < flat.length; i += 44) pages.push(flat.slice(i, i + 44));
        const objects = [];
        const pageIds = pages.map((_, idx) => 5 + idx * 2);
        objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
        objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`;
        objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
        objects[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";

        pages.forEach((pageLines, idx) => {
            const pageId = pageIds[idx];
            const contentId = pageId + 1;
            let y = 748;
            const cmds = pageLines.map((line) => {
                const isBold = line.kind === "title" || line.kind === "heading" || line.kind === "strong";
                const font = isBold ? "F2" : "F1";
                const size = line.kind === "title" ? 15 : line.kind === "heading" ? 11 : line.kind === "sub" ? 10 : 9;
                const cmd = `BT 0.1 0.1 0.12 rg /${font} ${size} Tf 48 ${y} Td (${pdfLit(line.text)}) Tj ET`;
                y -= line.kind === "title" || line.kind === "heading" ? 19 : 15;
                return cmd;
            }).join("\n");
            objects[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`;
            objects[contentId] = `<< /Length ${cmds.length} >>\nstream\n${cmds}\nendstream`;
        });

        let pdf = "%PDF-1.4\n";
        const offsets = [0];
        for (let id = 1; id < objects.length; id += 1) {
            offsets.push(pdf.length);
            pdf += `${id} 0 obj\n${objects[id]}\nendobj\n`;
        }
        const xref = pdf.length;
        pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
        offsets.slice(1).forEach((off) => { pdf += `${String(off).padStart(10, "0")} 00000 n \n`; });
        pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
        return pdf;
    }

    function download(blob, name) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function setFb(msg) {
        const el = document.getElementById("report-feedback");
        if (el) el.textContent = msg;
    }

    function init() {
        document.getElementById("download-intel-csv")?.addEventListener("click", () => {
            const d = gatherData();
            if (!hasAnyData(d)) {
                setFb("Add attendance data, subjects, or Reality Check records before exporting.");
                return;
            }
            download(new Blob([buildIntelCsv(d)], { type: "text/csv;charset=utf-8" }), "attendance-intelligence-report.csv");
            setFb("Full Intelligence CSV report downloaded.");
        });

        document.getElementById("download-intel-pdf")?.addEventListener("click", () => {
            const d = gatherData();
            if (!hasAnyData(d)) {
                setFb("Add attendance data, subjects, or Reality Check records before exporting.");
                return;
            }
            download(new Blob([buildIntelPdf(d)], { type: "application/pdf" }), "attendance-intelligence-report.pdf");
            setFb("Full Intelligence PDF report downloaded.");
        });
    }

    window.AIEIntelligenceReports = { gatherData, init };
    document.addEventListener("DOMContentLoaded", init);
})();
