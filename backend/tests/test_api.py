"""Automated test suite for Attendance Intelligence Engine Flask backend."""

import io
import tempfile
import unittest
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app import create_app, compute_advice


class AttendanceBackendTests(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        root = Path(self.tmpdir.name)
        self.app = create_app(db_path=root / "test.db", upload_dir=root / "uploads")
        self.app.config["TESTING"] = True
        self.client_a = self.app.test_client()
        self.client_b = self.app.test_client()

    def tearDown(self):
        self.tmpdir.cleanup()

    def register(self, client, name, email, password="StrongPassword1!"):
        return client.post("/api/auth/register", json={"full_name": name, "email": email, "password": password})

    def test_math_parity(self):
        self.assertEqual(compute_advice(60, 48, 75)["safe_misses"], 4)
        self.assertEqual(compute_advice(60, 44, 75)["required"], 4)
        self.assertTrue(compute_advice(60, 45, 75)["on_target"])
        self.assertEqual(compute_advice(60, 45, 75)["safe_misses"], 0)
        self.assertTrue(compute_advice(60, 45, 100)["unreachable"])
        self.assertEqual(compute_advice(20, 0, 75)["percentage"], 0.0)

    def test_auth_isolation_and_subjects(self):
        self.assertEqual(self.client_a.get("/api/subjects").status_code, 401)
        self.assertEqual(self.register(self.client_a, "Alice", "alice@example.edu").status_code, 201)
        self.assertEqual(self.register(self.client_b, "Bob", "bob@example.edu").status_code, 201)

        res = self.client_a.post("/api/subjects", json={"name": "Data Structures", "conducted": 40, "attended": 28})
        self.assertEqual(res.status_code, 201)
        sub_id = res.get_json()["id"]

        # Bob cannot see or delete Alice's subject
        self.assertEqual(len(self.client_b.get("/api/subjects").get_json()), 0)
        self.assertEqual(self.client_b.delete(f"/api/subjects/{sub_id}").status_code, 404)
        self.assertEqual(len(self.client_a.get("/api/subjects").get_json()), 1)

    def test_reality_check_mismatch_and_audit_log(self):
        self.register(self.client_a, "Alice", "alice@example.edu")
        self.client_a.post("/api/records", json={
            "source": "personal", "subject": "OS", "date": "2026-12-22", "slot": "P1", "status": "present"
        })
        res = self.client_a.post("/api/records", json={
            "source": "portal", "subject": "OS", "date": "2026-12-22", "slot": "P1", "status": "absent"
        })
        self.assertEqual(res.status_code, 201)
        comp = self.client_a.get("/api/compare").get_json()
        self.assertEqual(comp["counts"]["mismatch"], 1)
        self.assertEqual(comp["items"][0]["category"], "mismatch")

        logs = self.client_a.get("/api/activity-logs").get_json()
        self.assertTrue(any(l["event_type"] == "discrepancy_detected" for l in logs))

    def test_evidence_magic_byte_validation(self):
        self.register(self.client_a, "Alice", "alice@example.edu")
        # Fake PNG (invalid magic bytes) must be rejected
        bad = self.client_a.post("/api/evidence", data={
            "subject": "OS", "date": "2026-12-22", "status": "attached",
            "file": (io.BytesIO(b"NOT_A_REAL_PNG"), "fake.png", "image/png")
        }, content_type="multipart/form-data")
        self.assertEqual(bad.status_code, 400)

        # Valid minimal PDF header must succeed & isolate from Bob
        good = self.client_a.post("/api/evidence", data={
            "subject": "OS", "date": "2026-12-22", "status": "under_review",
            "file": (io.BytesIO(b"%PDF-1.4\n%test\n"), "proof.pdf", "application/pdf")
        }, content_type="multipart/form-data")
        self.assertEqual(good.status_code, 201)
        ev_id = good.get_json()["id"]

        self.register(self.client_b, "Bob", "bob@example.edu")
        with self.client_b.get(f"/api/evidence/{ev_id}/download") as denied:
            self.assertEqual(denied.status_code, 404)
        with self.client_a.get(f"/api/evidence/{ev_id}/download") as ok_resp:
            self.assertEqual(ok_resp.status_code, 200)
            self.assertTrue(ok_resp.data.startswith(b"%PDF-1.4"))


if __name__ == "__main__":
    unittest.main()
