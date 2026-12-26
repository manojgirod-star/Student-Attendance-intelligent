"""
Attendance Intelligence Engine — Flask Backend (Stage 6)
Provides authenticated multi-student REST API backed by SQLite (PostgreSQL-ready)
with strict ownership checks, validated evidence uploads, and append-only audit logs.
"""

from __future__ import annotations

import hashlib
import math
import os
import secrets
import uuid
from datetime import datetime, timezone
from functools import wraps
from pathlib import Path

from flask import Flask, jsonify, request, send_file, send_from_directory, session
from werkzeug.security import check_password_hash, generate_password_hash
from werkzeug.utils import secure_filename

try:
    from .db import get_connection, init_db
except ImportError:  # pragma: no cover - direct script execution
    from db import get_connection, init_db

BASE_DIR = Path(__file__).resolve().parent
FRONTEND_DIR = BASE_DIR.parent
UPLOAD_ROOT = Path(os.environ.get("AIE_UPLOAD_DIR", str(BASE_DIR / "uploads")))
MAX_EVIDENCE_BYTES = 5 * 1024 * 1024

ALLOWED_EVIDENCE = {
    "image/png": (".png", b"\x89PNG"),
    "image/jpeg": (".jpg", b"\xff\xd8\xff"),
    "image/webp": (".webp", b"RIFF"),
    "application/pdf": (".pdf", b"%PDF"),
}
ALLOWED_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".pdf"}


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def make_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex}"


def normalize_key(text: str) -> str:
    return " ".join((text or "").strip().lower().split())


def compute_advice(conducted: int, attended: int, target_percent: float = 75.0) -> dict:
    """Exact integer basis-point parity with frontend BigInt calculation."""
    target_bp = round(target_percent * 100)
    full_bp = 10000
    margin = full_bp * attended - target_bp * conducted
    percentage = (attended / conducted) * 100.0
    required = 0
    safe_misses = 0
    unreachable = False

    if margin < 0:
        if target_bp == full_bp:
            unreachable = True
        else:
            divisor = full_bp - target_bp
            required = math.ceil((-margin) / divisor)
    elif target_bp > 0:
        safe_misses = margin // target_bp

    return {
        "conducted": conducted,
        "attended": attended,
        "missed": conducted - attended,
        "target_percent": target_percent,
        "percentage": round(percentage, 2),
        "required": required,
        "safe_misses": safe_misses,
        "unreachable": unreachable,
        "on_target": margin >= 0,
    }


def log_activity(conn, student_id: str, event_type: str, entity_type: str,
                 summary: str, entity_id: str | None = None,
                 previous_value: str | None = None, new_value: str | None = None) -> None:
    conn.execute(
        """
        INSERT INTO activity_logs
            (id, student_id, event_type, entity_type, entity_id, summary, previous_value, new_value, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (make_id("log"), student_id, event_type, entity_type, entity_id, summary, previous_value, new_value, utc_now()),
    )


def create_app(db_path: Path | None = None, upload_dir: Path | None = None) -> Flask:
    app = Flask(__name__, static_folder=None)
    app.config["SECRET_KEY"] = os.environ.get("AIE_SECRET_KEY") or secrets.token_hex(32)
    app.config["MAX_CONTENT_LENGTH"] = MAX_EVIDENCE_BYTES + 1024 * 128
    app.config["SESSION_COOKIE_HTTPONLY"] = True
    app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
    app.config["SESSION_COOKIE_SECURE"] = os.environ.get("AIE_COOKIE_SECURE", "0") == "1"
    app.config["DB_PATH"] = db_path
    app.config["UPLOAD_DIR"] = upload_dir or UPLOAD_ROOT
    app.config["UPLOAD_DIR"].mkdir(parents=True, exist_ok=True)

    init_db(db_path)

    def db():
        return get_connection(app.config["DB_PATH"])

    def require_auth(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            student_id = session.get("student_id")
            if not student_id:
                return jsonify({"error": "Authentication required."}), 401
            return fn(*args, student_id=student_id, **kwargs)
        return wrapper

    @app.get("/api/health")
    def health():
        return jsonify({"status": "ok", "service": "attendance-intelligence-engine"})

    # ---------------- Authentication ----------------

    @app.post("/api/auth/register")
    def register():
        data = request.get_json(silent=True) or {}
        full_name = str(data.get("full_name", "")).strip()
        email = str(data.get("email", "")).strip().lower()
        password = str(data.get("password", ""))
        if not full_name or "@" not in email or len(password) < 8:
            return jsonify({"error": "Provide full name, valid email, and password (min 8 chars)."}), 400

        student_id = make_id("stu")
        pw_hash = generate_password_hash(password)
        now = utc_now()
        try:
            with db() as conn:
                conn.execute(
                    "INSERT INTO students (id, full_name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
                    (student_id, full_name, email, pw_hash, now),
                )
                conn.execute(
                    "INSERT INTO semesters (id, student_id, name, target_percent, is_active, created_at) VALUES (?, ?, ?, 75.0, 1, ?)",
                    (make_id("sem"), student_id, "Current Semester", now),
                )
                conn.commit()
        except Exception:
            return jsonify({"error": "An account with this email already exists."}), 409

        session["student_id"] = student_id
        return jsonify({"id": student_id, "full_name": full_name, "email": email}), 201

    @app.post("/api/auth/login")
    def login():
        data = request.get_json(silent=True) or {}
        email = str(data.get("email", "")).strip().lower()
        password = str(data.get("password", ""))
        with db() as conn:
            row = conn.execute("SELECT id, full_name, email, password_hash FROM students WHERE email = ?", (email,)).fetchone()
        if not row or not check_password_hash(row["password_hash"], password):
            return jsonify({"error": "Invalid email or password."}), 401
        session["student_id"] = row["id"]
        return jsonify({"id": row["id"], "full_name": row["full_name"], "email": row["email"]})

    @app.post("/api/auth/logout")
    def logout():
        session.clear()
        return jsonify({"ok": True})

    @app.get("/api/auth/me")
    @require_auth
    def me(student_id: str):
        with db() as conn:
            row = conn.execute("SELECT id, full_name, email, created_at FROM students WHERE id = ?", (student_id,)).fetchone()
        if not row:
            return jsonify({"error": "Account not found."}), 404
        return jsonify(dict(row))

    # ---------------- Subjects ----------------

    @app.get("/api/subjects")
    @require_auth
    def list_subjects(student_id: str):
        with db() as conn:
            rows = conn.execute("SELECT * FROM subjects WHERE student_id = ? ORDER BY name ASC", (student_id,)).fetchall()
        items = []
        for r in rows:
            item = dict(r)
            item["advice"] = compute_advice(item["conducted"], item["attended"], item["target_percent"]) if item["conducted"] > 0 else None
            items.append(item)
        return jsonify(items)

    @app.post("/api/subjects")
    @require_auth
    def create_subject(student_id: str):
        data = request.get_json(silent=True) or {}
        name = str(data.get("name", "")).strip()
        conducted = data.get("conducted", 0)
        attended = data.get("attended", 0)
        target = float(data.get("target_percent", 75.0))
        remaining = data.get("remaining_classes")

        if not name or not isinstance(conducted, int) or not isinstance(attended, int) or conducted < 0 or attended < 0 or attended > conducted:
            return jsonify({"error": "Invalid subject name or class counts."}), 400
        if not (1 <= target <= 100):
            return jsonify({"error": "Target percentage must be between 1 and 100."}), 400

        sid = make_id("sub")
        now = utc_now()
        with db() as conn:
            conn.execute(
                """
                INSERT INTO subjects (id, student_id, name, conducted, attended, target_percent, remaining_classes, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (sid, student_id, name, conducted, attended, target, remaining, now, now),
            )
            log_activity(conn, student_id, "subject_created", "subject", f'Added subject "{name}"', sid, None, f"{attended}/{conducted}")
            conn.commit()
        return jsonify({"id": sid, "name": name, "conducted": conducted, "attended": attended, "target_percent": target}), 201

    @app.delete("/api/subjects/<subject_id>")
    @require_auth
    def delete_subject(subject_id: str, student_id: str):
        with db() as conn:
            row = conn.execute("SELECT id, name, conducted, attended FROM subjects WHERE id = ? AND student_id = ?", (subject_id, student_id)).fetchone()
            if not row:
                return jsonify({"error": "Subject not found."}), 404
            conn.execute("DELETE FROM subjects WHERE id = ? AND student_id = ?", (subject_id, student_id))
            log_activity(conn, student_id, "subject_deleted", "subject", f'Deleted subject "{row["name"]}"', subject_id, f'{row["attended"]}/{row["conducted"]}', None)
            conn.commit()
        return jsonify({"ok": True})

    # ---------------- Reality Check Records & Comparison ----------------

    @app.post("/api/records")
    @require_auth
    def upsert_attendance_record(student_id: str):
        data = request.get_json(silent=True) or {}
        source = str(data.get("source", "personal"))
        subject = str(data.get("subject", "")).strip()
        session_date = str(data.get("date", "")).strip()
        slot = str(data.get("slot", "")).strip()
        status = str(data.get("status", "incomplete")).lower()
        note = str(data.get("note", "")).strip()

        if source not in ("personal", "portal") or status not in ("present", "absent", "incomplete") or not subject or not session_date:
            return jsonify({"error": "Invalid record fields."}), 400

        s_key = normalize_key(subject)
        slot_key = normalize_key(slot)
        now = utc_now()
        with db() as conn:
            existing = conn.execute(
                """
                SELECT id, status FROM attendance_records
                WHERE student_id = ? AND source = ? AND subject_key = ? AND session_date = ? AND slot = ?
                """,
                (student_id, source, s_key, session_date, slot_key),
            ).fetchone()
            if existing:
                rec_id = existing["id"]
                conn.execute(
                    "UPDATE attendance_records SET subject_name = ?, status = ?, note = ?, updated_at = ? WHERE id = ? AND student_id = ?",
                    (subject, status, note, now, rec_id, student_id),
                )
                log_activity(conn, student_id, f"{source}_record_updated", f"{source}_record", f"Updated {source} record: {subject} ({session_date})", rec_id, existing["status"], status)
            else:
                rec_id = make_id("rec")
                conn.execute(
                    """
                    INSERT INTO attendance_records
                        (id, student_id, source, subject_name, subject_key, session_date, slot, status, note, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (rec_id, student_id, source, subject, s_key, session_date, slot_key, status, note, now),
                )
                log_activity(conn, student_id, f"{source}_record_created", f"{source}_record", f"Added {source} record: {subject} ({session_date})", rec_id, None, status)
            comparison = _run_compare(conn, student_id)
            conn.commit()
        return jsonify({"id": rec_id, "comparison_summary": comparison["counts"]}), 201

    def _run_compare(conn, student_id: str) -> dict:
        rows = conn.execute("SELECT * FROM attendance_records WHERE student_id = ?", (student_id,)).fetchall()
        buckets: dict[str, dict] = {}
        for r in rows:
            ckey = f"{r['subject_key']}|{r['session_date']}|{r['slot']}"
            if ckey not in buckets:
                buckets[ckey] = {
                    "key": ckey,
                    "subject": r["subject_name"],
                    "date": r["session_date"],
                    "slot": r["slot"],
                    "personal": None,
                    "portal": None,
                }
            buckets[ckey][r["source"]] = r["status"]

        items = []
        counts = {"matched": 0, "mismatch": 0, "missing": 0, "incomplete": 0}
        now = utc_now()
        for b in buckets.values():
            p, c = b["personal"], b["portal"]
            if p == "incomplete" or c == "incomplete":
                cat = "incomplete"
                counts["incomplete"] += 1
            elif p and c:
                if p == c:
                    cat = "matched"
                    counts["matched"] += 1
                else:
                    cat = "mismatch"
                    counts["mismatch"] += 1
            elif p:
                cat = "missing_portal"
                counts["missing"] += 1
            else:
                cat = "missing_personal"
                counts["missing"] += 1

            verify_status = "confirmed_correct" if cat == "matched" else "open"
            existing = conn.execute(
                "SELECT id, category, verify_status FROM discrepancies WHERE student_id = ? AND comparison_key = ?",
                (student_id, b["key"]),
            ).fetchone()
            if cat == "matched":
                if existing and existing["verify_status"] != "confirmed_correct":
                    conn.execute(
                        "UPDATE discrepancies SET personal_status = ?, portal_status = ?, verify_status = 'confirmed_correct', updated_at = ? WHERE id = ? AND student_id = ?",
                        (p, c, now, existing["id"], student_id),
                    )
                    log_activity(conn, student_id, "discrepancy_resolved", "discrepancy", f"Records now match for {b['subject']} ({b['date']})", existing["id"], existing["category"], "matched")
            elif not existing:
                disc_id = make_id("disc")
                conn.execute(
                    """
                    INSERT INTO discrepancies
                        (id, student_id, comparison_key, subject_name, session_date, slot, category, personal_status, portal_status, verify_status, detected_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)
                    """,
                    (disc_id, student_id, b["key"], b["subject"], b["date"], b["slot"], cat, p, c, now, now),
                )
                if cat == "mismatch":
                    log_activity(conn, student_id, "discrepancy_detected", "discrepancy", f"Discrepancy detected: {b['subject']} ({b['date']})", disc_id, f"personal={p}", f"portal={c}")
            else:
                verify_status = existing["verify_status"]
                if existing["category"] != cat:
                    conn.execute(
                        """
                        UPDATE discrepancies
                        SET category = ?, personal_status = ?, portal_status = ?, verify_status = 'open', updated_at = ?
                        WHERE id = ? AND student_id = ?
                        """,
                        (cat, p, c, now, existing["id"], student_id),
                    )
                    verify_status = "open"
                    if cat == "mismatch":
                        log_activity(conn, student_id, "discrepancy_detected", "discrepancy", f"Discrepancy detected: {b['subject']} ({b['date']})", existing["id"], f"personal={p}", f"portal={c}")
                else:
                    conn.execute(
                        "UPDATE discrepancies SET personal_status = ?, portal_status = ?, updated_at = ? WHERE id = ? AND student_id = ?",
                        (p, c, now, existing["id"], student_id),
                    )

            items.append({**b, "category": cat, "verify_status": verify_status})
        return {"items": items, "counts": counts}

    @app.get("/api/compare")
    @require_auth
    def compare_records(student_id: str):
        with db() as conn:
            result = _run_compare(conn, student_id)
            conn.commit()
        return jsonify(result)

    @app.patch("/api/discrepancies/<disc_id>")
    @require_auth
    def update_discrepancy(disc_id: str, student_id: str):
        data = request.get_json(silent=True) or {}
        new_status = str(data.get("verify_status", ""))
        note = str(data.get("resolution_note", "")).strip()
        if new_status not in ("open", "under_review", "disputed", "confirmed_correct", "resolved"):
            return jsonify({"error": "Invalid verification status."}), 400
        with db() as conn:
            row = conn.execute("SELECT id, subject_name, session_date, verify_status FROM discrepancies WHERE id = ? AND student_id = ?", (disc_id, student_id)).fetchone()
            if not row:
                return jsonify({"error": "Discrepancy not found."}), 404
            conn.execute(
                "UPDATE discrepancies SET verify_status = ?, resolution_note = ?, updated_at = ? WHERE id = ? AND student_id = ?",
                (new_status, note, utc_now(), disc_id, student_id),
            )
            log_activity(conn, student_id, "discrepancy_updated", "discrepancy", f"Discrepancy status updated for {row['subject_name']} ({row['session_date']})", disc_id, row["verify_status"], new_status)
            conn.commit()
        return jsonify({"ok": True, "verify_status": new_status})

    # ---------------- Evidence Vault (Validated & Isolated) ----------------

    @app.post("/api/evidence")
    @require_auth
    def upload_evidence(student_id: str):
        subject = str(request.form.get("subject", "")).strip()
        session_date = str(request.form.get("date", "")).strip()
        notes = str(request.form.get("notes", "")).strip()
        status = str(request.form.get("status", "attached"))
        discrepancy_id = request.form.get("discrepancy_id") or None
        file = request.files.get("file")

        if not subject or not session_date or status not in ("no_evidence", "attached", "under_review", "resolved"):
            return jsonify({"error": "Invalid evidence metadata."}), 400

        orig_name = None
        stored_name = None
        mime = None
        size = 0
        sha256_hex = None

        if file and file.filename:
            orig_name = secure_filename(file.filename)
            ext = Path(orig_name).suffix.lower()
            mime = file.mimetype or ""
            if ext not in ALLOWED_EXTENSIONS or mime not in ALLOWED_EVIDENCE:
                return jsonify({"error": "Only PNG, JPG, WEBP, and PDF files are allowed."}), 400
            raw = file.read(MAX_EVIDENCE_BYTES + 1)
            if len(raw) == 0 or len(raw) > MAX_EVIDENCE_BYTES:
                return jsonify({"error": "File must be non-empty and <= 5 MB."}), 400
            magic = ALLOWED_EVIDENCE[mime][1]
            if not raw.startswith(magic) or (mime == "image/webp" and raw[8:12] != b"WEBP"):
                return jsonify({"error": "File content failed signature verification."}), 400

            student_dir = app.config["UPLOAD_DIR"] / student_id
            student_dir.mkdir(parents=True, exist_ok=True)
            stored_name = f"{uuid.uuid4().hex}{ext}"
            (student_dir / stored_name).write_bytes(raw)
            size = len(raw)
            sha256_hex = hashlib.sha256(raw).hexdigest()

        ev_id = make_id("ev")
        now = utc_now()
        with db() as conn:
            conn.execute(
                """
                INSERT INTO evidence_files
                    (id, student_id, discrepancy_id, subject_name, session_date, status, notes,
                     original_filename, stored_filename, mime_type, file_size, sha256_hash, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (ev_id, student_id, discrepancy_id, subject, session_date, status, notes, orig_name, stored_name, mime, size, sha256_hex, now, now),
            )
            log_activity(conn, student_id, "evidence_uploaded", "evidence", f"Stored evidence for {subject} ({session_date})", ev_id, None, orig_name or status)
            conn.commit()
        return jsonify({"id": ev_id, "status": status, "filename": orig_name}), 201

    @app.get("/api/evidence/<ev_id>/download")
    @require_auth
    def download_evidence(ev_id: str, student_id: str):
        with db() as conn:
            row = conn.execute("SELECT * FROM evidence_files WHERE id = ? AND student_id = ?", (ev_id, student_id)).fetchone()
        if not row or not row["stored_filename"]:
            return jsonify({"error": "Evidence file not found."}), 404
        path = (app.config["UPLOAD_DIR"] / student_id / row["stored_filename"]).resolve()
        if not str(path).startswith(str((app.config["UPLOAD_DIR"] / student_id).resolve())) or not path.exists():
            return jsonify({"error": "Evidence file unavailable."}), 404
        return send_file(path, mimetype=row["mime_type"], as_attachment=True, download_name=row["original_filename"])

    # ---------------- Activity Logs, Scenarios & Notifications ----------------

    @app.get("/api/activity-logs")
    @require_auth
    def list_activity_logs(student_id: str):
        with db() as conn:
            rows = conn.execute("SELECT * FROM activity_logs WHERE student_id = ? ORDER BY created_at DESC LIMIT 200", (student_id,)).fetchall()
        return jsonify([dict(r) for r in rows])

    @app.get("/api/scenarios")
    @require_auth
    def list_scenarios(student_id: str):
        with db() as conn:
            rows = conn.execute("SELECT * FROM scenarios WHERE student_id = ? ORDER BY created_at DESC", (student_id,)).fetchall()
        return jsonify([dict(r) for r in rows])

    @app.post("/api/scenarios")
    @require_auth
    def save_scenario(student_id: str):
        data = request.get_json(silent=True) or {}
        name = str(data.get("name", "Scenario")).strip()[:80]
        bc, ba = int(data.get("base_conducted", 0)), int(data.get("base_attended", 0))
        ad, md = int(data.get("attend_delta", 0)), int(data.get("miss_delta", 0))
        target = float(data.get("target_percent", 75.0))
        if bc < 1 or ba < 0 or ba > bc or ad < 0 or md < 0:
            return jsonify({"error": "Invalid scenario values."}), 400
        sc_id = make_id("sc")
        with db() as conn:
            conn.execute(
                """
                INSERT INTO scenarios (id, student_id, name, base_conducted, base_attended, attend_delta, miss_delta, target_percent, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (sc_id, student_id, name, bc, ba, ad, md, target, utc_now()),
            )
            conn.commit()
        return jsonify({"id": sc_id, "projected": compute_advice(bc + ad + md, ba + ad, target)}), 201

    @app.get("/api/notifications")
    @require_auth
    def list_notifications(student_id: str):
        with db() as conn:
            rows = conn.execute("SELECT * FROM notifications WHERE student_id = ? ORDER BY created_at DESC LIMIT 50", (student_id,)).fetchall()
        return jsonify([dict(r) for r in rows])

    # ---------------- Optional Static Frontend Serving ----------------

    @app.get("/")
    def serve_index():
        return send_from_directory(FRONTEND_DIR, "index.html")

    @app.get("/<path:filename>")
    def serve_static(filename: str):
        if filename.startswith("backend/") or filename.startswith("."):
            return jsonify({"error": "Not found"}), 404
        return send_from_directory(FRONTEND_DIR, filename)

    return app


if __name__ == "__main__":
    application = create_app()
    debug_flag = os.environ.get("AIE_DEBUG", "0") == "1"
    application.run(host="127.0.0.1", port=int(os.environ.get("PORT", "5000")), debug=debug_flag)
