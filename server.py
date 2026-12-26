#!/usr/bin/env python3
"""Dependency-free local billing application server."""

from __future__ import annotations

import hashlib
import hmac
import json
import mimetypes
import os
import re
import secrets
import sqlite3
import threading
import time
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse


ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
DB_PATH = Path(os.environ.get("BILLING_DB", ROOT / "billing.sqlite3"))
HOST = os.environ.get("BILLING_HOST", "127.0.0.1")
PORT = int(os.environ.get("BILLING_PORT", "8000"))
MONEY = Decimal("0.01")
MAX_BODY = 4 * 1024 * 1024
SESSION_SECONDS = 12 * 60 * 60
DB_LOCK = threading.RLock()
DEFAULT_SETTINGS = {
    "business_name": "MUSCLE CARS ACCESSORIES",
    "address": "65, KR NAGAR, SEELANAICKENPATTI - SALEM - 636201",
    "tagline": "Gear Up Your Ride",
    "prefix": "MCA",
    "next_sequence": 1,
    "payment_terms": "",
    "account_number": "",
    "ifsc": "",
    "qr_data": "",
}


class APIError(Exception):
    def __init__(self, status: int, message: str, details: dict | None = None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.details = details or {}


def connect() -> sqlite3.Connection:
    db = sqlite3.connect(DB_PATH, timeout=15, isolation_level=None)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    db.execute("PRAGMA journal_mode = WAL")
    return db


def password_hash(password: str, salt: bytes | None = None) -> tuple[str, str]:
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 310_000)
    return salt.hex(), digest.hex()


def verify_password(password: str, salt_hex: str, expected_hex: str) -> bool:
    salt = bytes.fromhex(salt_hex)
    actual = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 310_000).hex()
    return hmac.compare_digest(actual, expected_hex)


def initialize_database(path: Path | None = None) -> None:
    global DB_PATH
    old_path = DB_PATH
    if path is not None:
        DB_PATH = Path(path)
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with DB_LOCK:
        db = connect()
        db.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY,
                username TEXT NOT NULL UNIQUE,
                password_salt TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'admin'
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expires_at INTEGER NOT NULL,
                csrf_token TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS customers (
                id INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                address TEXT NOT NULL,
                phone TEXT NOT NULL DEFAULT '',
                email TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS products (
                id INTEGER PRIMARY KEY,
                description TEXT NOT NULL,
                hsn_sac TEXT NOT NULL DEFAULT '',
                default_rate TEXT NOT NULL DEFAULT '0.00',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS settings (
                id INTEGER PRIMARY KEY CHECK(id = 1),
                business_name TEXT NOT NULL,
                address TEXT NOT NULL,
                tagline TEXT NOT NULL,
                prefix TEXT NOT NULL,
                next_sequence INTEGER NOT NULL,
                payment_terms TEXT NOT NULL,
                account_number TEXT NOT NULL,
                ifsc TEXT NOT NULL,
                qr_data TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS invoices (
                id INTEGER PRIMARY KEY,
                invoice_no TEXT NOT NULL UNIQUE,
                sequence INTEGER NOT NULL,
                invoice_date TEXT NOT NULL,
                customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
                customer_name TEXT NOT NULL,
                customer_address TEXT NOT NULL,
                customer_phone TEXT NOT NULL DEFAULT '',
                customer_email TEXT NOT NULL DEFAULT '',
                payment_terms TEXT NOT NULL DEFAULT '',
                subtotal TEXT NOT NULL,
                discount_total TEXT NOT NULL,
                gst_total TEXT NOT NULL DEFAULT '0.00',
                grand_total TEXT NOT NULL,
                amount_words TEXT NOT NULL,
                notes TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'Issued',
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS invoice_items (
                id INTEGER PRIMARY KEY,
                invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
                line_number INTEGER NOT NULL,
                description TEXT NOT NULL,
                hsn_sac TEXT NOT NULL DEFAULT '',
                quantity TEXT NOT NULL,
                rate TEXT NOT NULL,
                discount_percent TEXT NOT NULL DEFAULT '0',
                discount_amount TEXT NOT NULL DEFAULT '0.00',
                gst_percent TEXT NOT NULL DEFAULT '0',
                gst_amount TEXT NOT NULL DEFAULT '0.00',
                gross_amount TEXT NOT NULL,
                net_amount TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS invoice_activity (
                id INTEGER PRIMARY KEY,
                invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
                event_type TEXT NOT NULL,
                event_time TEXT NOT NULL,
                metadata TEXT NOT NULL DEFAULT '{}'
            );
            CREATE INDEX IF NOT EXISTS invoice_date_idx ON invoices(invoice_date);
            CREATE INDEX IF NOT EXISTS invoice_customer_idx ON invoices(customer_name);
            """
        )
        invoice_columns = {row["name"] for row in db.execute("PRAGMA table_info(invoices)")}
        if "gst_total" not in invoice_columns:
            db.execute("ALTER TABLE invoices ADD COLUMN gst_total TEXT NOT NULL DEFAULT '0.00'")
        item_columns = {row["name"] for row in db.execute("PRAGMA table_info(invoice_items)")}
        if "discount_amount" not in item_columns:
            db.execute("ALTER TABLE invoice_items ADD COLUMN discount_amount TEXT NOT NULL DEFAULT '0.00'")
            db.execute(
                """UPDATE invoice_items SET discount_amount=printf('%.2f',
                   CAST(gross_amount AS REAL) * CAST(discount_percent AS REAL) / 100)"""
            )
        if "gst_percent" not in item_columns:
            db.execute("ALTER TABLE invoice_items ADD COLUMN gst_percent TEXT NOT NULL DEFAULT '0'")
        if "gst_amount" not in item_columns:
            db.execute("ALTER TABLE invoice_items ADD COLUMN gst_amount TEXT NOT NULL DEFAULT '0.00'")
        if db.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 0:
            salt, hashed = password_hash("12345")
            db.execute(
                "INSERT INTO users(username,password_salt,password_hash,role) VALUES(?,?,?,'admin')",
                ("admin", salt, hashed),
            )
        db.execute(
            """INSERT OR IGNORE INTO settings
               (id,business_name,address,tagline,prefix,next_sequence,payment_terms,
                account_number,ifsc,qr_data)
               VALUES(1,?,?,?,?,?,?,?,?,?)""",
            tuple(DEFAULT_SETTINGS[key] for key in (
                "business_name", "address", "tagline", "prefix", "next_sequence",
                "payment_terms", "account_number", "ifsc", "qr_data"
            )),
        )
        db.close()
    if path is not None:
        DB_PATH = old_path


def now_text() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def decimal_value(value: object, field: str, *, minimum: Decimal | None = None,
                  maximum: Decimal | None = None) -> Decimal:
    try:
        amount = Decimal(str(value))
    except (InvalidOperation, ValueError, TypeError):
        raise APIError(400, f"{field} must be a valid number.")
    if not amount.is_finite() or (minimum is not None and amount < minimum):
        raise APIError(400, f"{field} is outside the allowed range.")
    if maximum is not None and amount > maximum:
        raise APIError(400, f"{field} is outside the allowed range.")
    return amount


def money(value: Decimal) -> Decimal:
    return value.quantize(MONEY, rounding=ROUND_HALF_UP)


ONES = ("Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine")
TEENS = ("Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
         "Seventeen", "Eighteen", "Nineteen")
TENS = ("", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety")


def under_thousand(number: int) -> str:
    parts = []
    if number >= 100:
        parts.extend((ONES[number // 100], "Hundred"))
        number %= 100
    if number >= 20:
        parts.append(TENS[number // 10])
        number %= 10
    if 10 <= number <= 19:
        parts.append(TEENS[number - 10])
    elif number:
        parts.append(ONES[number])
    return " ".join(parts)


def indian_number_words(number: int) -> str:
    if number == 0:
        return "Zero"
    parts = []
    for divisor, label in ((10_000_000, "Crore"), (100_000, "Lakh"),
                           (1_000, "Thousand"), (1, "")):
        group = number // divisor
        number %= divisor
        if group:
            words = under_thousand(group)
            parts.append(f"{words} {label}".strip())
    return " ".join(parts)


def amount_in_words(value: Decimal) -> str:
    rounded = money(value)
    rupees = int(rounded)
    paise = int((rounded - Decimal(rupees)) * 100)
    text = f"Rupees {indian_number_words(rupees)}"
    if paise:
        text += f" and {indian_number_words(paise)} Paise"
    return text + " Only"


def require_text(value: object, label: str, *, max_length: int = 500) -> str:
    if not isinstance(value, str) or not value.strip():
        raise APIError(400, f"{label} is required.")
    value = value.strip()
    if len(value) > max_length:
        raise APIError(400, f"{label} is too long.")
    return value


def invoice_payload(data: dict, db: sqlite3.Connection) -> tuple[dict, list[dict]]:
    customer_id = data.get("customer_id")
    customer = None
    if customer_id not in (None, ""):
        try:
            customer = db.execute("SELECT * FROM customers WHERE id=?", (int(customer_id),)).fetchone()
        except (ValueError, TypeError):
            raise APIError(400, "Select a valid customer.")
        if customer is None:
            raise APIError(400, "Select a valid customer.")
    customer_name = require_text(
        data.get("customer_name") or (customer["name"] if customer else ""),
        "Customer name",
        max_length=200,
    )
    customer_address = require_text(
        data.get("customer_address") or (customer["address"] if customer else ""),
        "Billing address",
        max_length=1000,
    )
    invoice_date = require_text(data.get("invoice_date"), "Invoice date", max_length=10)
    try:
        date.fromisoformat(invoice_date)
    except ValueError:
        raise APIError(400, "Invoice date must be a valid date.")
    terms = str(data.get("payment_terms", "")).strip()[:200]
    notes = str(data.get("notes", "")).strip()[:2000]
    items = data.get("items")
    if not isinstance(items, list) or not items:
        raise APIError(400, "Add at least one valid invoice item.")
    if len(items) > 100:
        raise APIError(400, "An invoice can contain at most 100 items.")
    clean_items = []
    subtotal = Decimal("0.00")
    total_discount = Decimal("0.00")
    gst_total = Decimal("0.00")
    for index, item in enumerate(items, start=1):
        if not isinstance(item, dict):
            raise APIError(400, "Each invoice item must be an object.")
        description = require_text(item.get("description"), f"Item {index} description", max_length=300)
        hsn = str(item.get("hsn_sac", "")).strip()[:80]
        quantity = decimal_value(item.get("quantity"), f"Item {index} quantity", minimum=Decimal("0.000001"))
        rate = decimal_value(item.get("rate"), f"Item {index} rate", minimum=Decimal("0"))
        discount = decimal_value(item.get("discount_amount", "0"), f"Item {index} discount",
                                 minimum=Decimal("0"))
        gross = money(quantity * rate)
        discount = money(discount)
        if discount > gross:
            raise APIError(400, f"Item {index} discount cannot exceed its amount.")
        net = money(gross - discount)
        gst = money(net * Decimal("18") / Decimal("100"))
        subtotal += net
        total_discount += discount
        gst_total += gst
        clean_items.append({
            "line_number": index,
            "description": description,
            "hsn_sac": hsn,
            "quantity": str(quantity.normalize()),
            "rate": f"{money(rate):.2f}",
            "discount_percent": "0",
            "discount_amount": f"{discount:.2f}",
            "gst_percent": "18",
            "gst_amount": f"{gst:.2f}",
            "gross_amount": f"{gross:.2f}",
            "net_amount": f"{net:.2f}",
        })
    subtotal = money(subtotal)
    total_discount = money(total_discount)
    gst_total = money(gst_total)
    grand_total = money(subtotal + gst_total)
    return ({
        "customer_id": customer["id"] if customer else None,
        "customer_name": customer_name,
        "customer_address": customer_address,
        "customer_phone": customer["phone"] if customer else str(data.get("customer_phone", "")).strip()[:40],
        "customer_email": customer["email"] if customer else str(data.get("customer_email", "")).strip()[:254],
        "invoice_date": invoice_date,
        "payment_terms": terms,
        "subtotal": f"{subtotal:.2f}",
        "discount_total": f"{total_discount:.2f}",
        "gst_total": f"{gst_total:.2f}",
        "grand_total": f"{grand_total:.2f}",
        "amount_words": amount_in_words(grand_total),
        "notes": notes,
    }, clean_items)


def record_to_dict(row: sqlite3.Row) -> dict:
    result = dict(row)
    return result


def init_settings_if_missing(db: sqlite3.Connection) -> None:
    db.execute(
        """INSERT OR IGNORE INTO settings
           (id,business_name,address,tagline,prefix,next_sequence,payment_terms,
            account_number,ifsc,qr_data) VALUES(1,?,?,?,?,?,?,?,?,?)""",
        tuple(DEFAULT_SETTINGS[key] for key in (
            "business_name", "address", "tagline", "prefix", "next_sequence",
            "payment_terms", "account_number", "ifsc", "qr_data"
        )),
    )


class BillingHandler(BaseHTTPRequestHandler):
    server_version = "MuscleCarsBilling/1.0"
    sys_version = ""

    def log_message(self, fmt: str, *args: object) -> None:
        if os.environ.get("BILLING_ACCESS_LOG") == "1":
            super().log_message(fmt, *args)

    def send_json(self, status: int, data: object, headers: dict | None = None) -> None:
        body = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'")
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(body)

    def send_error_json(self, error: APIError) -> None:
        self.send_json(error.status, {"error": error.message, **error.details})

    def read_json(self) -> dict:
        try:
            size = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise APIError(400, "Invalid request length.")
        if size > MAX_BODY:
            raise APIError(413, "Request is too large.")
        try:
            body = json.loads(self.rfile.read(size) or b"{}")
        except (json.JSONDecodeError, UnicodeDecodeError):
            raise APIError(400, "Request body must be valid JSON.")
        if not isinstance(body, dict):
            raise APIError(400, "Request body must be a JSON object.")
        return body

    def cookie_token(self) -> str:
        raw = self.headers.get("Cookie", "")
        for part in raw.split(";"):
            key, _, value = part.strip().partition("=")
            if key == "billing_session":
                return value
        return ""

    def auth(self, *, csrf: bool = False) -> sqlite3.Row:
        token = self.cookie_token()
        if not token:
            raise APIError(401, "Please sign in.")
        token_hash = hashlib.sha256(token.encode()).hexdigest()
        row = self.db.execute(
            """SELECT u.id,u.username,u.role,s.csrf_token FROM sessions s
               JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?""",
            (token_hash, int(time.time())),
        ).fetchone()
        if row is None:
            raise APIError(401, "Your session expired. Please sign in again.")
        if csrf and not hmac.compare_digest(row["csrf_token"], self.headers.get("X-CSRF-Token", "")):
            raise APIError(403, "The request could not be verified. Refresh and try again.")
        return row

    def do_GET(self) -> None:
        try:
            self.db = connect()
            parsed = urlparse(self.path)
            if parsed.path == "/api/session":
                try:
                    user = self.auth()
                    self.send_json(200, {"user": {"username": user["username"], "role": user["role"]},
                                         "csrf_token": user["csrf_token"]})
                except APIError as error:
                    if error.status == 401:
                        self.send_json(200, {"user": None})
                    else:
                        raise
            elif parsed.path.startswith("/api/"):
                self.route_api("GET", parsed.path, parse_qs(parsed.query))
            else:
                self.serve_static(parsed.path)
        except APIError as error:
            self.send_error_json(error)
        except (sqlite3.Error, OSError) as error:
            self.send_error_json(APIError(500, "A storage error occurred. Please try again."))
        finally:
            if hasattr(self, "db"):
                self.db.close()

    def do_POST(self) -> None:
        self.handle_mutation("POST")

    def do_PUT(self) -> None:
        self.handle_mutation("PUT")

    def do_DELETE(self) -> None:
        self.handle_mutation("DELETE")

    def handle_mutation(self, method: str) -> None:
        try:
            self.db = connect()
            parsed = urlparse(self.path)
            body = self.read_json() if method != "DELETE" else {}
            self.route_api(method, parsed.path, body)
        except APIError as error:
            self.send_error_json(error)
        except (sqlite3.Error, OSError) as error:
            self.send_error_json(APIError(500, "A storage error occurred. Please try again."))
        finally:
            if hasattr(self, "db"):
                self.db.close()

    def serve_static(self, requested: str) -> None:
        filename = "index.html" if requested in ("", "/") else requested.lstrip("/")
        path = (STATIC / filename).resolve()
        if STATIC.resolve() not in path.parents and path != STATIC.resolve():
            raise APIError(404, "Not found.")
        if not path.is_file():
            raise APIError(404, "Not found.")
        content = path.read_bytes()
        content_type = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        self.send_response(200)
        self.send_header("Content-Type", f"{content_type}; charset=utf-8" if content_type.startswith(("text/", "application/javascript")) else content_type)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(content)

    def route_api(self, method: str, path: str, data: dict) -> None:
        if path == "/api/login" and method == "POST":
            self.login(data)
            return
        if path == "/api/session" and method == "DELETE":
            self.auth(csrf=True)
            token_hash = hashlib.sha256(self.cookie_token().encode()).hexdigest()
            self.db.execute("DELETE FROM sessions WHERE token_hash=?", (token_hash,))
            self.send_json(200, {"ok": True}, {"Set-Cookie": "billing_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"})
            return
        user = self.auth(csrf=method in ("POST", "PUT", "DELETE"))
        if path == "/api/dashboard" and method == "GET":
            self.dashboard()
        elif path == "/api/customers":
            self.customers(method, data)
        elif path.startswith("/api/customers/"):
            self.customers(method, data)
        elif path == "/api/products":
            self.products(method, data)
        elif path.startswith("/api/products/"):
            self.products(method, data)
        elif path == "/api/invoices" and method == "GET":
            self.invoices(data)
        elif path == "/api/invoices" and method == "POST":
            self.create_invoice(data)
        elif path == "/api/export" and method == "GET":
            self.export_data(data)
        elif path.startswith("/api/invoices/"):
            self.invoice_action(method, path, data)
        elif path == "/api/settings":
            self.settings(method, data)
        elif path == "/api/reset" and method == "POST":
            self.reset_data(data, user)
        elif path == "/api/password" and method == "POST":
            self.change_password(data, user)
        elif path == "/api/reports" and method == "GET":
            self.reports(data)
        else:
            raise APIError(404, "Not found.")

    def login(self, data: dict) -> None:
        username = str(data.get("username", "")).strip()[:100]
        password = data.get("password", "")
        row = self.db.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
        if not isinstance(password, str) or row is None or not verify_password(
            password, row["password_salt"], row["password_hash"]
        ):
            raise APIError(401, "Incorrect username or password.")
        token = secrets.token_urlsafe(32)
        csrf = secrets.token_urlsafe(24)
        token_hash = hashlib.sha256(token.encode()).hexdigest()
        self.db.execute("DELETE FROM sessions WHERE expires_at<=?", (int(time.time()),))
        self.db.execute(
            "INSERT INTO sessions(token_hash,user_id,expires_at,csrf_token) VALUES(?,?,?,?)",
            (token_hash, row["id"], int(time.time()) + SESSION_SECONDS, csrf),
        )
        cookie = f"billing_session={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={SESSION_SECONDS}"
        self.send_json(200, {"user": {"username": row["username"], "role": row["role"]}, "csrf_token": csrf},
                       {"Set-Cookie": cookie})

    def dashboard(self) -> None:
        summary = self.db.execute(
            """SELECT COUNT(*) AS count,COALESCE(SUM(CAST(grand_total AS REAL)),0) AS sales
               FROM invoices WHERE status='Issued'"""
        ).fetchone()
        customers = self.db.execute("SELECT COUNT(*) FROM customers").fetchone()[0]
        recent = self.db.execute(
            "SELECT id,invoice_no,invoice_date,customer_name,grand_total,status FROM invoices ORDER BY id DESC LIMIT 8"
        ).fetchall()
        self.send_json(200, {"invoice_count": summary["count"], "sales": f"{summary['sales']:.2f}",
                             "customer_count": customers, "recent": [record_to_dict(row) for row in recent]})

    def customers(self, method: str, data: dict) -> None:
        if method == "GET":
            rows = self.db.execute("SELECT * FROM customers ORDER BY name COLLATE NOCASE").fetchall()
            self.send_json(200, [record_to_dict(row) for row in rows])
            return
        name = require_text(data.get("name"), "Customer name", max_length=200)
        address = require_text(data.get("address"), "Address", max_length=1000)
        phone = str(data.get("phone", "")).strip()[:40]
        email = str(data.get("email", "")).strip()[:254]
        if email and not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
            raise APIError(400, "Enter a valid email address.")
        stamp = now_text()
        if method == "POST":
            cur = self.db.execute(
                "INSERT INTO customers(name,address,phone,email,created_at,updated_at) VALUES(?,?,?,?,?,?)",
                (name, address, phone, email, stamp, stamp),
            )
            customer_id = cur.lastrowid
        elif method == "PUT":
            customer_id = self.resource_id()
            cur = self.db.execute(
                "UPDATE customers SET name=?,address=?,phone=?,email=?,updated_at=? WHERE id=?",
                (name, address, phone, email, stamp, customer_id),
            )
            if cur.rowcount != 1:
                raise APIError(404, "Customer not found.")
        else:
            raise APIError(405, "Method not allowed.")
        self.send_json(200, record_to_dict(self.db.execute("SELECT * FROM customers WHERE id=?", (customer_id,)).fetchone()))

    def products(self, method: str, data: dict) -> None:
        if method == "GET":
            self.send_json(200, [record_to_dict(row) for row in self.db.execute("SELECT * FROM products ORDER BY description COLLATE NOCASE")])
            return
        description = require_text(data.get("description"), "Product description", max_length=300)
        hsn = str(data.get("hsn_sac", "")).strip()[:80]
        rate = decimal_value(data.get("default_rate", "0"), "Default rate", minimum=Decimal("0"))
        stamp = now_text()
        if method == "POST":
            cur = self.db.execute(
                "INSERT INTO products(description,hsn_sac,default_rate,created_at,updated_at) VALUES(?,?,?,?,?)",
                (description, hsn, f"{money(rate):.2f}", stamp, stamp),
            )
            product_id = cur.lastrowid
        elif method == "PUT":
            product_id = self.resource_id()
            cur = self.db.execute(
                "UPDATE products SET description=?,hsn_sac=?,default_rate=?,updated_at=? WHERE id=?",
                (description, hsn, f"{money(rate):.2f}", stamp, product_id),
            )
            if cur.rowcount != 1:
                raise APIError(404, "Product not found.")
        else:
            raise APIError(405, "Method not allowed.")
        self.send_json(200, record_to_dict(self.db.execute("SELECT * FROM products WHERE id=?", (product_id,)).fetchone()))

    def resource_id(self) -> int:
        try:
            return int(urlparse(self.path).path.rsplit("/", 1)[1])
        except ValueError:
            raise APIError(404, "Not found.")

    def invoices(self, query: dict) -> None:
        clauses = []
        args: list[object] = []
        search = (query.get("search") or [""])[0].strip()
        if search:
            clauses.append("(invoice_no LIKE ? OR customer_name LIKE ?)")
            args.extend((f"%{search}%", f"%{search}%"))
        for key, column in (("from", "invoice_date"), ("to", "invoice_date")):
            value = (query.get(key) or [""])[0]
            if value:
                try:
                    date.fromisoformat(value)
                except ValueError:
                    raise APIError(400, f"{key} must be a valid date.")
                clauses.append(f"{column} {'>=' if key == 'from' else '<='} ?")
                args.append(value)
        where = " WHERE " + " AND ".join(clauses) if clauses else ""
        rows = self.db.execute(
            "SELECT id,invoice_no,invoice_date,customer_name,customer_address,grand_total,status FROM invoices"
            + where + " ORDER BY id DESC LIMIT 500",
            args,
        ).fetchall()
        self.send_json(200, [record_to_dict(row) for row in rows])

    def create_invoice(self, data: dict) -> None:
        with DB_LOCK:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                payload, items = invoice_payload(data, self.db)
                settings = self.db.execute("SELECT prefix,next_sequence FROM settings WHERE id=1").fetchone()
                if not settings:
                    init_settings_if_missing(self.db)
                    settings = self.db.execute("SELECT prefix,next_sequence FROM settings WHERE id=1").fetchone()
                invoice_no = f"{settings['prefix']}{settings['next_sequence']:03d}"
                stamp = now_text()
                cur = self.db.execute(
                    """INSERT INTO invoices(invoice_no,sequence,invoice_date,customer_id,customer_name,
                       customer_address,customer_phone,customer_email,payment_terms,subtotal,discount_total,
                       gst_total,grand_total,amount_words,notes,status,created_at)
                       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'Issued',?)""",
                    (invoice_no, settings["next_sequence"], payload["invoice_date"], payload["customer_id"],
                     payload["customer_name"], payload["customer_address"], payload["customer_phone"],
                     payload["customer_email"], payload["payment_terms"], payload["subtotal"],
                     payload["discount_total"], payload["gst_total"], payload["grand_total"],
                     payload["amount_words"], payload["notes"], stamp),
                )
                invoice_id = cur.lastrowid
                self.db.executemany(
                    """INSERT INTO invoice_items(invoice_id,line_number,description,hsn_sac,quantity,rate,
                       discount_percent,discount_amount,gst_percent,gst_amount,gross_amount,net_amount)
                       VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
                    [(invoice_id, item["line_number"], item["description"], item["hsn_sac"], item["quantity"],
                      item["rate"], item["discount_percent"], item["discount_amount"], item["gst_percent"],
                      item["gst_amount"], item["gross_amount"], item["net_amount"]) for item in items],
                )
                self.db.execute("UPDATE settings SET next_sequence=next_sequence+1 WHERE id=1")
                self.db.execute(
                    "INSERT INTO invoice_activity(invoice_id,event_type,event_time,metadata) VALUES(?,?,?,?)",
                    (invoice_id, "created", stamp, "{}"),
                )
                self.db.execute("COMMIT")
            except Exception:
                self.db.execute("ROLLBACK")
                raise
        self.send_json(201, self.fetch_invoice(invoice_id))

    def fetch_invoice(self, invoice_id: int) -> dict:
        row = self.db.execute("SELECT * FROM invoices WHERE id=?", (invoice_id,)).fetchone()
        if row is None:
            raise APIError(404, "Invoice not found.")
        result = record_to_dict(row)
        result["items"] = [record_to_dict(item) for item in self.db.execute(
            "SELECT * FROM invoice_items WHERE invoice_id=? ORDER BY line_number", (invoice_id,)
        )]
        result["activity"] = [record_to_dict(item) for item in self.db.execute(
            "SELECT event_type,event_time,metadata FROM invoice_activity WHERE invoice_id=? ORDER BY id", (invoice_id,)
        )]
        return result

    def invoice_action(self, method: str, path: str, data: dict) -> None:
        parts = path.strip("/").split("/")
        try:
            invoice_id = int(parts[2])
        except (ValueError, IndexError):
            raise APIError(404, "Not found.")
        if method == "GET" and len(parts) == 3:
            self.send_json(200, self.fetch_invoice(invoice_id))
            return
        if method == "POST" and len(parts) == 4 and parts[3] == "activity":
            if self.db.execute("SELECT 1 FROM invoices WHERE id=?", (invoice_id,)).fetchone() is None:
                raise APIError(404, "Invoice not found.")
            event = data.get("event_type")
            if event not in ("printed", "whatsapp_opened", "email_opened"):
                raise APIError(400, "Unsupported invoice activity.")
            self.db.execute(
                "INSERT INTO invoice_activity(invoice_id,event_type,event_time,metadata) VALUES(?,?,?,?)",
                (invoice_id, event, now_text(), json.dumps({"channel": event}, separators=(",", ":"))),
            )
            self.send_json(200, {"ok": True})
            return
        raise APIError(405, "Method not allowed.")

    def settings(self, method: str, data: dict) -> None:
        if method == "GET":
            row = self.db.execute("SELECT * FROM settings WHERE id=1").fetchone()
            self.send_json(200, dict(row))
            return
        if method != "PUT":
            raise APIError(405, "Method not allowed.")
        business_name = require_text(data.get("business_name"), "Business name", max_length=200)
        address = require_text(data.get("address"), "Business address", max_length=1000)
        tagline = str(data.get("tagline", "")).strip()[:200]
        prefix = require_text(data.get("prefix"), "Invoice prefix", max_length=3).upper()
        if not re.fullmatch(r"[A-Z]{3}", prefix):
            raise APIError(400, "Invoice prefix must be exactly three letters.")
        payment_terms = str(data.get("payment_terms", "")).strip()[:200]
        account_number = str(data.get("account_number", "")).strip()[:40]
        ifsc = str(data.get("ifsc", "")).strip()[:20]
        qr_data = str(data.get("qr_data", ""))
        if qr_data and not re.fullmatch(r"data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=\\r\\n]+", qr_data):
            raise APIError(400, "Payment QR must be a PNG, JPEG or WebP image.")
        if len(qr_data) > 2_500_000:
            raise APIError(400, "Payment QR image must be smaller than 1.8 MB.")
        self.db.execute(
            """UPDATE settings SET business_name=?,address=?,tagline=?,prefix=?,payment_terms=?,
               account_number=?,ifsc=?,qr_data=? WHERE id=1""",
            (business_name, address, tagline, prefix, payment_terms, account_number, ifsc, qr_data),
        )
        self.send_json(200, dict(self.db.execute("SELECT * FROM settings WHERE id=1").fetchone()))

    def reset_data(self, data: dict, user: sqlite3.Row) -> None:
        if user["role"] != "admin":
            raise APIError(403, "Only an administrator can reset application data.")
        admin_password = data.get("admin_password", "")
        password_row = self.db.execute("SELECT * FROM users WHERE id=?", (user["id"],)).fetchone()
        if not isinstance(admin_password, str) or not verify_password(
            admin_password, password_row["password_salt"], password_row["password_hash"]
        ):
            raise APIError(401, "Administrator password is incorrect.")
        scope, start, end = self.date_scope(data)
        if data.get("confirm") != "DELETE SELECTED DATA":
            raise APIError(400, "Deletion confirmation is required.")
        with DB_LOCK:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                if scope == "all":
                    deleted = self.db.execute("SELECT COUNT(*) FROM invoices").fetchone()[0]
                    self.db.execute("DELETE FROM invoice_activity")
                    self.db.execute("DELETE FROM invoice_items")
                    self.db.execute("DELETE FROM invoices")
                    self.db.execute("DELETE FROM customers")
                    self.db.execute("DELETE FROM products")
                    self.db.execute(
                        """UPDATE settings SET business_name=?,address=?,tagline=?,prefix=?,next_sequence=?,
                           payment_terms=?,account_number=?,ifsc=?,qr_data=? WHERE id=1""",
                        tuple(DEFAULT_SETTINGS[key] for key in (
                            "business_name", "address", "tagline", "prefix", "next_sequence",
                            "payment_terms", "account_number", "ifsc", "qr_data"
                        )),
                    )
                else:
                    deleted = self.db.execute(
                        "SELECT COUNT(*) FROM invoices WHERE invoice_date BETWEEN ? AND ?", (start, end)
                    ).fetchone()[0]
                    self.db.execute(
                        "DELETE FROM invoices WHERE invoice_date BETWEEN ? AND ?", (start, end)
                    )
                self.db.execute("COMMIT")
            except Exception:
                self.db.execute("ROLLBACK")
                raise
        message = ("All invoices, customers, products and business settings were cleared. The administrator account remains."
                   if scope == "all" else f"{deleted} invoices in the selected date range were deleted.")
        self.send_json(200, {"ok": True, "deleted_invoices": deleted, "message": message})

    @staticmethod
    def date_scope(query: dict) -> tuple[str, str, str]:
        def value(key: str, default: str = "") -> str:
            result = query.get(key, default)
            return result[0] if isinstance(result, list) and result else result

        scope = value("scope", "all")
        if scope == "all":
            return scope, "", ""
        if scope != "range":
            raise APIError(400, "Choose all data or an invoice date range.")
        start = value("from")
        end = value("to")
        try:
            if date.fromisoformat(start).isoformat() != start or date.fromisoformat(end).isoformat() != end:
                raise ValueError
        except (TypeError, ValueError):
            raise APIError(400, "Enter a valid start and end date.")
        if start > end:
            raise APIError(400, "The start date must be on or before the end date.")
        return scope, start, end

    def export_data(self, query: dict) -> None:
        scope, start, end = self.date_scope(query)
        clauses = []
        params: list[str] = []
        if scope == "range":
            clauses.append("invoice_date BETWEEN ? AND ?")
            params.extend((start, end))
        where = " WHERE " + " AND ".join(clauses) if clauses else ""
        invoices = self.db.execute("SELECT * FROM invoices" + where + " ORDER BY invoice_date,id", params).fetchall()
        invoice_rows = []
        item_rows = []
        activity_rows = []
        for invoice in invoices:
            record = record_to_dict(invoice)
            items = self.db.execute(
                "SELECT line_number,description,hsn_sac,quantity,rate,gross_amount,discount_amount,"
                "gst_percent,gst_amount,net_amount FROM invoice_items WHERE invoice_id=? ORDER BY line_number",
                (invoice["id"],),
            ).fetchall()
            activity = self.db.execute(
                "SELECT event_type,event_time,metadata FROM invoice_activity WHERE invoice_id=? ORDER BY id",
                (invoice["id"],),
            ).fetchall()
            invoice_rows.append(record)
            item_rows.extend({"invoice_no": invoice["invoice_no"], **record_to_dict(item)} for item in items)
            activity_rows.extend({"invoice_no": invoice["invoice_no"], **record_to_dict(event)} for event in activity)
        customers = [record_to_dict(row) for row in self.db.execute("SELECT * FROM customers ORDER BY id")]
        products = [record_to_dict(row) for row in self.db.execute("SELECT * FROM products ORDER BY id")]
        settings_row = self.db.execute("SELECT * FROM settings WHERE id=1").fetchone()
        settings = record_to_dict(settings_row) if settings_row else {}
        self.send_json(200, {
            "scope": scope, "from": start, "to": end,
            "invoices": invoice_rows, "items": item_rows, "activity": activity_rows,
            "customers": customers, "products": products, "settings": settings,
        })

    def change_password(self, data: dict, user: sqlite3.Row) -> None:
        current = data.get("current_password", "")
        new = data.get("new_password", "")
        row = self.db.execute("SELECT * FROM users WHERE id=?", (user["id"],)).fetchone()
        if not isinstance(current, str) or not verify_password(current, row["password_salt"], row["password_hash"]):
            raise APIError(400, "Current password is incorrect.")
        if not isinstance(new, str) or len(new) < 8 or len(new) > 128:
            raise APIError(400, "New password must be between 8 and 128 characters.")
        salt, hashed = password_hash(new)
        self.db.execute("UPDATE users SET password_salt=?,password_hash=? WHERE id=?", (salt, hashed, user["id"]))
        self.db.execute("DELETE FROM sessions WHERE user_id<>?", (user["id"],))
        self.send_json(200, {"ok": True, "message": "Password updated."})

    def reports(self, query: dict) -> None:
        start = (query.get("from") or [""])[0]
        end = (query.get("to") or [""])[0]
        clauses = ["status='Issued'"]
        params: list[str] = []
        if start:
            clauses.append("invoice_date>=?")
            params.append(start)
        if end:
            clauses.append("invoice_date<=?")
            params.append(end)
        rows = self.db.execute(
            "SELECT invoice_no,invoice_date,customer_name,grand_total,status FROM invoices WHERE "
            + " AND ".join(clauses) + " ORDER BY invoice_date DESC,id DESC",
            params,
        ).fetchall()
        total = sum((Decimal(row["grand_total"]) for row in rows), Decimal("0.00"))
        self.send_json(200, {"count": len(rows), "sales": f"{total:.2f}", "invoices": [record_to_dict(row) for row in rows]})


def main() -> None:
    initialize_database()
    server = ThreadingHTTPServer((HOST, PORT), BillingHandler)
    print(f"Muscle Cars Billing is ready at http://{HOST}:{PORT}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
