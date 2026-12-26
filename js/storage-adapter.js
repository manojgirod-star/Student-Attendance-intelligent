/* ==========================================================================
   Attendance Intelligence Engine — Dual-Mode Storage Adapter
   Supports static/Netlify mode (localStorage + IndexedDB for Evidence blobs)
   and optional Flask REST API backend mode (configured in Stage 6).
   ========================================================================== */

(function () {
    "use strict";

    const IDB_NAME = "aie-evidence-vault-v1";
    const IDB_STORE = "blobs";
    let dbPromise = null;

    function getSettings() {
        const defaults = { mode: "local", apiBase: "" };
        if (!window.AIE) return defaults;
        const stored = window.AIE.readJSON(window.AIE.KEYS.settings, defaults);
        return {
            mode: stored && stored.mode === "api" && stored.apiBase ? "api" : "local",
            apiBase: typeof stored?.apiBase === "string" ? stored.apiBase.trim().replace(/\/+$/, "") : ""
        };
    }

    function openBlobDB() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            if (typeof indexedDB === "undefined") {
                reject(new Error("IndexedDB is not supported in this browser."));
                return;
            }
            const req = indexedDB.open(IDB_NAME, 1);
            req.onupgradeneeded = (event) => {
                const db = event.target.result;
                if (!db.objectStoreNames.contains(IDB_STORE)) {
                    db.createObjectStore(IDB_STORE, { keyPath: "id" });
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error || new Error("Failed to open Evidence Vault database."));
        });
        return dbPromise;
    }

    async function saveBlob(id, blob, meta = {}) {
        const db = await openBlobDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(IDB_STORE, "readwrite");
            tx.objectStore(IDB_STORE).put({ id, blob, meta, savedAt: new Date().toISOString() });
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => reject(tx.error || new Error("Failed to store evidence file."));
        });
    }

    async function getBlob(id) {
        const db = await openBlobDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(IDB_STORE, "readonly");
            const req = tx.objectStore(IDB_STORE).get(id);
            req.onsuccess = () => resolve(req.result ? req.result.blob : null);
            req.onerror = () => reject(req.error || new Error("Failed to read evidence file."));
        });
    }

    async function deleteBlob(id) {
        const db = await openBlobDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(IDB_STORE, "readwrite");
            tx.objectStore(IDB_STORE).delete(id);
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => reject(tx.error || new Error("Failed to delete evidence file."));
        });
    }

    async function apiRequest(path, options = {}) {
        const settings = getSettings();
        if (settings.mode !== "api" || !settings.apiBase) {
            throw new Error("Backend API mode is not active.");
        }
        const headers = new Headers(options.headers || {});
        if (!(options.body instanceof FormData) && !headers.has("Content-Type")) {
            headers.set("Content-Type", "application/json");
        }
        const res = await fetch(`${settings.apiBase}${path}`, {
            ...options,
            headers,
            credentials: "include"
        });
        if (!res.ok) {
            let message = `Request failed (${res.status})`;
            try {
                const payload = await res.json();
                if (payload && payload.error) message = payload.error;
            } catch { /* ignore JSON parse error */ }
            throw new Error(message);
        }
        const contentType = res.headers.get("content-type") || "";
        return contentType.includes("application/json") ? res.json() : res;
    }

    window.AIEStorage = {
        getSettings,
        saveBlob,
        getBlob,
        deleteBlob,
        apiRequest
    };
})();
