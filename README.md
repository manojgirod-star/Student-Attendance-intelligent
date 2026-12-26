<<<<<<< HEAD
# Attendance Intelligence Engine

> Don't just calculate attendance. Understand, verify and protect it.

An upgraded academic attendance intelligence platform preserving every feature of the original Student Attendance Prediction System while adding verification, proof storage, audit history, risk analysis, scenario simulation, and an optional Flask + SQLite backend.

## Live Demo (Static / Netlify Mode)
[https://menoozzzz-attendance.netlify.app](https://menoozzzz-attendance.netlify.app)

## Core Features
- **Executive Summary** answering: current attendance, items needing attention, and next step
- **Attendance Calculator** with exact BigInt 75% math, precision SVG dial, and Telugu roast card
- **Attendance Reality Check** comparing personal logs vs. college portal entries (manual & CSV import — no unauthorized ERP scraping)
- **Evidence Vault** with PNG/JPG/WEBP/PDF uploads, size/MIME/magic-byte validation, search, preview, and status tracking
- **Change History** immutable chronological audit trail with previous → updated values
- **Semester Risk Radar** with explainable `Safe` / `Watch` / `Critical` / `Insufficient data` classifications
- **Scenario Simulator** (sandboxed from saved records) & Smart Attendance Planner
- **Smart Attendance Assistant** powered locally by actual stored data (no external AI API keys)
- **Intelligence Reports** (full & basic CSV / PDF 1.4 exports)
- **Subject-Wise Tracking, Attendance Calendar & Snapshot History**
- **Dark & Light Modes** with responsive mobile optimization

## Running Locally

### Option 1: Static Mode (same as Netlify)
Open `index.html` in a browser (or serve with `python -m http.server 8765`). Data persists in `localStorage` and `IndexedDB`.

### Option 2: Full-Stack Flask + SQLite Mode
```bash
cd backend
pip install -r requirements.txt
python app.py
```
Then open `http://127.0.0.1:5000`. Configure environment variables using `backend/.env.example`.

## Running Backend Tests
```bash
python -m unittest discover -s backend/tests -v
```

## Author
Manoj Kumar Girod
=======
# Student-Attendance-intelligent
An intelligent student attendance management and prediction platform.
>>>>>>> 724e9c45b7e4b45b8bbbe5450c4904305cd6b018
