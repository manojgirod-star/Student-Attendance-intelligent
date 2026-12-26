-- =========================================================================
-- Attendance Intelligence Engine — Relational Database Schema (SQLite)
-- Designed with portable SQL types & FK constraints for PostgreSQL migration.
-- =========================================================================

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS students (
    id              TEXT PRIMARY KEY,
    full_name       TEXT NOT NULL,
    email           TEXT NOT NULL UNIQUE,
    password_hash   TEXT NOT NULL,
    created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS semesters (
    id              TEXT PRIMARY KEY,
    student_id      TEXT NOT NULL,
    name            TEXT NOT NULL,
    start_date      TEXT,
    end_date        TEXT,
    target_percent  REAL NOT NULL DEFAULT 75.0 CHECK (target_percent >= 1 AND target_percent <= 100),
    is_active       INTEGER NOT NULL DEFAULT 1,
    created_at      TEXT NOT NULL,
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS subjects (
    id                  TEXT PRIMARY KEY,
    student_id          TEXT NOT NULL,
    semester_id         TEXT,
    name                TEXT NOT NULL,
    code                TEXT,
    conducted           INTEGER NOT NULL DEFAULT 0 CHECK (conducted >= 0),
    attended            INTEGER NOT NULL DEFAULT 0 CHECK (attended >= 0 AND attended <= conducted),
    target_percent      REAL NOT NULL DEFAULT 75.0 CHECK (target_percent >= 1 AND target_percent <= 100),
    remaining_classes   INTEGER CHECK (remaining_classes IS NULL OR remaining_classes >= 0),
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL,
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
    FOREIGN KEY (semester_id) REFERENCES semesters(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS class_sessions (
    id              TEXT PRIMARY KEY,
    student_id      TEXT NOT NULL,
    subject_id      TEXT NOT NULL,
    session_date    TEXT NOT NULL,
    slot            TEXT NOT NULL DEFAULT '',
    topic           TEXT,
    created_at      TEXT NOT NULL,
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
    FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS portal_imports (
    id              TEXT PRIMARY KEY,
    student_id      TEXT NOT NULL,
    target_source   TEXT NOT NULL CHECK (target_source IN ('personal', 'portal')),
    source_name     TEXT NOT NULL,
    row_count       INTEGER NOT NULL DEFAULT 0 CHECK (row_count >= 0),
    imported_at     TEXT NOT NULL,
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS attendance_records (
    id              TEXT PRIMARY KEY,
    student_id      TEXT NOT NULL,
    session_id      TEXT,
    import_id       TEXT,
    source          TEXT NOT NULL CHECK (source IN ('personal', 'portal')),
    subject_name    TEXT NOT NULL,
    subject_key     TEXT NOT NULL,
    session_date    TEXT NOT NULL,
    slot            TEXT NOT NULL DEFAULT '',
    status          TEXT NOT NULL CHECK (status IN ('present', 'absent', 'incomplete')),
    note            TEXT,
    updated_at      TEXT NOT NULL,
    UNIQUE (student_id, source, subject_key, session_date, slot),
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
    FOREIGN KEY (session_id) REFERENCES class_sessions(id) ON DELETE SET NULL,
    FOREIGN KEY (import_id) REFERENCES portal_imports(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS discrepancies (
    id                  TEXT PRIMARY KEY,
    student_id          TEXT NOT NULL,
    comparison_key      TEXT NOT NULL,
    subject_name        TEXT NOT NULL,
    session_date        TEXT NOT NULL,
    slot                TEXT NOT NULL DEFAULT '',
    category            TEXT NOT NULL CHECK (category IN ('mismatch', 'missing_portal', 'missing_personal', 'incomplete')),
    personal_status     TEXT,
    portal_status       TEXT,
    verify_status       TEXT NOT NULL DEFAULT 'open' CHECK (verify_status IN ('open', 'under_review', 'disputed', 'confirmed_correct', 'resolved')),
    resolution_note     TEXT,
    detected_at         TEXT NOT NULL,
    updated_at          TEXT NOT NULL,
    UNIQUE (student_id, comparison_key),
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS evidence_files (
    id                  TEXT PRIMARY KEY,
    student_id          TEXT NOT NULL,
    discrepancy_id      TEXT,
    subject_name        TEXT NOT NULL,
    session_date        TEXT NOT NULL,
    status              TEXT NOT NULL DEFAULT 'attached' CHECK (status IN ('no_evidence', 'attached', 'under_review', 'resolved')),
    notes               TEXT,
    original_filename   TEXT,
    stored_filename     TEXT,
    mime_type           TEXT,
    file_size           INTEGER CHECK (file_size IS NULL OR file_size >= 0),
    sha256_hash         TEXT,
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL,
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
    FOREIGN KEY (discrepancy_id) REFERENCES discrepancies(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS activity_logs (
    id              TEXT PRIMARY KEY,
    student_id      TEXT NOT NULL,
    event_type      TEXT NOT NULL,
    entity_type     TEXT NOT NULL,
    entity_id       TEXT,
    summary         TEXT NOT NULL,
    previous_value  TEXT,
    new_value       TEXT,
    created_at      TEXT NOT NULL,
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS scenarios (
    id                  TEXT PRIMARY KEY,
    student_id          TEXT NOT NULL,
    name                TEXT NOT NULL,
    base_conducted      INTEGER NOT NULL CHECK (base_conducted >= 1),
    base_attended       INTEGER NOT NULL CHECK (base_attended >= 0 AND base_attended <= base_conducted),
    attend_delta        INTEGER NOT NULL DEFAULT 0 CHECK (attend_delta >= 0),
    miss_delta          INTEGER NOT NULL DEFAULT 0 CHECK (miss_delta >= 0),
    target_percent      REAL NOT NULL DEFAULT 75.0 CHECK (target_percent >= 1 AND target_percent <= 100),
    created_at          TEXT NOT NULL,
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS notifications (
    id              TEXT PRIMARY KEY,
    student_id      TEXT NOT NULL,
    kind            TEXT NOT NULL,
    title           TEXT NOT NULL,
    message         TEXT NOT NULL,
    is_read         INTEGER NOT NULL DEFAULT 0,
    created_at      TEXT NOT NULL,
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_subjects_student ON subjects(student_id);
CREATE INDEX IF NOT EXISTS idx_records_student_date ON attendance_records(student_id, session_date);
CREATE INDEX IF NOT EXISTS idx_discrepancies_student_status ON discrepancies(student_id, verify_status);
CREATE INDEX IF NOT EXISTS idx_evidence_student_date ON evidence_files(student_id, session_date);
CREATE INDEX IF NOT EXISTS idx_logs_student_time ON activity_logs(student_id, created_at DESC);
