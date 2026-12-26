import http.cookiejar
import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from pathlib import Path

import server


class BillingIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tempdir = tempfile.TemporaryDirectory()
        cls.original_db = server.DB_PATH
        server.DB_PATH = Path(cls.tempdir.name) / "test.sqlite3"
        server.initialize_database()
        cls.httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), server.BillingHandler)
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = f"http://127.0.0.1:{cls.httpd.server_port}"

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.thread.join(timeout=3)
        server.DB_PATH = cls.original_db
        cls.tempdir.cleanup()

    def setUp(self):
        self.cookies = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.cookies))
        self.csrf = ""
        self.request("/api/login", {"username": "admin", "password": "12345"})
        self.csrf = self.request("/api/session")["csrf_token"]
        self.request("/api/reset", {
            "scope": "all", "admin_password": "12345", "confirm": "DELETE SELECTED DATA",
        })

    def request(self, path, body=None, method=None, expected=200):
        data = None if body is None else json.dumps(body).encode()
        verb = method or ("POST" if body is not None else "GET")
        headers = {"Content-Type": "application/json"}
        if self.csrf and verb in ("POST", "PUT", "DELETE"):
            headers["X-CSRF-Token"] = self.csrf
        request = urllib.request.Request(
            self.base + path, data=data, headers=headers,
            method=verb,
        )
        try:
            with self.opener.open(request) as response:
                status, content = response.status, response.read()
        except urllib.error.HTTPError as error:
            status, content = error.code, error.read()
        self.assertEqual(status, expected, content.decode())
        return json.loads(content or b"{}")

    def test_password_is_hashed_and_initial_admin_can_authenticate(self):
        db = server.connect()
        try:
            user = db.execute("SELECT * FROM users WHERE username='admin'").fetchone()
            self.assertNotEqual(user["password_hash"], "12345")
            self.assertTrue(server.verify_password("12345", user["password_salt"], user["password_hash"]))
        finally:
            db.close()

    def test_amount_words_and_decimal_safe_invoice_math(self):
        self.assertEqual(server.amount_in_words(Decimal("7434.00")), "Rupees Seven Thousand Four Hundred Thirty Four Only")
        self.assertEqual(server.amount_in_words(Decimal("42.05")), "Rupees Forty Two and Five Paise Only")
        created = self.request("/api/invoices", {
            "customer_name": "Test Customer",
            "customer_address": "Salem",
            "customer_phone": "+91 98765 43210",
            "invoice_date": "2026-12-25",
            "items": [{"description": "Product A", "quantity": "2", "rate": "3500", "discount_amount": "700"}],
        }, method="POST", expected=201)
        self.assertEqual(created["invoice_no"], "MCA001")
        self.assertEqual(created["subtotal"], "6300.00")
        self.assertEqual(created["discount_total"], "700.00")
        self.assertEqual(created["gst_total"], "1134.00")
        self.assertEqual(created["grand_total"], "7434.00")
        self.assertEqual(created["customer_phone"], "+91 98765 43210")
        self.assertEqual(created["amount_words"], "Rupees Seven Thousand Four Hundred Thirty Four Only")
        self.assertEqual(created["items"][0]["gst_percent"], "18")
        self.assertEqual(created["items"][0]["gst_amount"], "1134.00")
        self.assertEqual(len(created["items"]), 1)

    def test_invalid_invoice_does_not_consume_number(self):
        self.request("/api/invoices", {
            "customer_name": "Test Customer", "customer_address": "Salem",
            "invoice_date": "2026-12-25", "items": [],
        }, method="POST", expected=400)
        created = self.request("/api/invoices", {
            "customer_name": "Test Customer", "customer_address": "Salem",
            "invoice_date": "2026-12-25",
            "items": [{"description": "Part", "quantity": "1", "rate": "10", "discount_amount": "0"}],
        }, method="POST", expected=201)
        self.assertEqual(created["invoice_no"], "MCA001")

    def test_discount_amount_cannot_exceed_item_amount(self):
        self.request("/api/invoices", {
            "customer_name": "Test Customer", "customer_address": "Salem",
            "invoice_date": "2026-12-25",
            "items": [{"description": "Part", "quantity": "2", "rate": "100", "discount_amount": "201"}],
        }, method="POST", expected=400)

    def test_concurrent_invoice_issues_receive_unique_sequential_numbers(self):
        cookie = next(item.value for item in self.cookies if item.name == "billing_session")
        barrier = threading.Barrier(6)

        def issue(index):
            payload = {
                "customer_name": f"Concurrent Customer {index}",
                "customer_address": "Salem",
                "invoice_date": "2026-12-25",
                "items": [{"description": "Part", "quantity": "1", "rate": "10", "discount_amount": "0"}],
            }
            request = urllib.request.Request(
                self.base + "/api/invoices",
                data=json.dumps(payload).encode(),
                headers={"Content-Type": "application/json", "Cookie": f"billing_session={cookie}",
                         "X-CSRF-Token": self.csrf},
                method="POST",
            )
            barrier.wait()
            with urllib.request.urlopen(request) as response:
                return json.loads(response.read())["invoice_no"]

        with ThreadPoolExecutor(max_workers=6) as pool:
            numbers = sorted(pool.map(issue, range(6)))
        self.assertEqual(numbers, [f"MCA{number:03d}" for number in range(1, 7)])

    def test_invoice_history_is_searchable_and_reset_clears_records(self):
        first = self.request("/api/invoices", {
            "customer_name": "History Customer", "customer_address": "Salem",
            "invoice_date": "2026-12-24",
            "items": [{"description": "Part", "quantity": "1", "rate": "100", "discount_amount": "0"}],
        }, method="POST", expected=201)
        second = self.request("/api/invoices", {
            "customer_name": "History Customer", "customer_address": "Salem",
            "invoice_date": "2026-12-25",
            "items": [{"description": "Part", "quantity": "1", "rate": "200", "discount_amount": "0"}],
        }, method="POST", expected=201)
        rows = self.request("/api/invoices?search=History")
        self.assertEqual({row["id"] for row in rows}, {first["id"], second["id"]})
        self.request("/api/customers", {"name": "Transfer Customer", "address": "Salem"}, method="POST")
        self.request("/api/products", {"description": "Transfer Part", "default_rate": "20"}, method="POST")
        exported = self.request("/api/export?scope=range&from=2026-12-25&to=2026-12-25")
        self.assertEqual([row["invoice_no"] for row in exported["invoices"]], ["MCA002"])
        self.assertEqual(len(exported["items"]), 1)
        self.assertEqual(exported["customers"][0]["name"], "Transfer Customer")
        self.assertEqual(exported["products"][0]["description"], "Transfer Part")
        self.assertEqual(exported["settings"]["prefix"], "MCA")
        self.request("/api/export?scope=range&from=2026-12-26&to=2026-12-25", expected=400)
        self.request("/api/reset", {
            "scope": "range", "from": "2026-12-25", "to": "2026-12-25",
            "admin_password": "wrong", "confirm": "DELETE SELECTED DATA",
        }, expected=401)
        self.request("/api/reset", {
            "scope": "range", "from": "2026-12-25", "to": "2026-12-25",
            "admin_password": "12345", "confirm": "wrong",
        }, expected=400)
        deleted = self.request("/api/reset", {
            "scope": "range", "from": "2026-12-25", "to": "2026-12-25",
            "admin_password": "12345", "confirm": "DELETE SELECTED DATA",
        })
        self.assertEqual(deleted["deleted_invoices"], 1)
        self.assertEqual([row["id"] for row in self.request("/api/invoices")], [first["id"]])
        self.assertEqual(self.request("/api/settings")["next_sequence"], 3)
        self.request("/api/reset", {
            "scope": "all", "admin_password": "12345", "confirm": "DELETE SELECTED DATA",
        })
        self.assertEqual(self.request("/api/invoices"), [])
        self.assertEqual(self.request("/api/customers"), [])
        self.assertEqual(self.request("/api/products"), [])
        self.assertEqual(self.request("/api/settings")["next_sequence"], 1)

    def test_customer_input_validation(self):
        self.request("/api/customers", {"name": "Bad", "address": "Here", "email": "not-an-email"}, method="POST", expected=400)
        customer = self.request("/api/customers", {
            "name": "Customer", "address": "Salem", "email": "customer@example.org",
        }, method="POST")
        self.assertEqual(customer["email"], "customer@example.org")


if __name__ == "__main__":
    unittest.main()
