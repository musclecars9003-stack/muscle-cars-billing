# Muscle Cars Accessories Billing

Open-source, mobile-friendly billing app based on the supplied design and PRD. Its UI and invoice print view use HTML, CSS and JavaScript. The optional local server uses only Python's standard library and SQLite. There are no package dependencies, paid services, API keys, analytics or externally hosted fonts.

## Free hosted demo

After GitHub Pages finishes deploying, open:

**https://musclecars9003-stack.github.io/muscle-cars-billing/**

Sign in with **admin / 12345**.

### Important: understand the free Pages limitations

GitHub Pages hosts static files only; it cannot run the Python/SQLite backend. The Pages version therefore stores data in browser storage on that device and browser. It does **not** sync to another phone/computer, and clearing browser site data can erase invoices. Download a JSON backup from Settings regularly and print important invoices to PDF.

The demo's login is only a convenience lock, not secure authentication: its initial password and code are public. Do not use the Pages demo for private or sensitive customer information, and do not treat it as the protected business system of record.

The dashboard storage gauge estimates remaining browser storage against an approximate 5 MiB budget. Actual limits vary by browser/device, and clearing browser site data can remove invoices regardless of the gauge. Download a JSON backup regularly.

For private real-business data, use the local Python/SQLite version below on a trusted device, or deploy the server behind a secure host with persistent storage, HTTPS and backups. Free static GitHub hosting alone cannot provide that server/database.

## Run locally with a persistent SQLite database

Install Python 3, then run:

```sh
python3 server.py
```

Open `http://127.0.0.1:8000` and sign in with **admin / 12345**. Change the password in Settings before entering real data. Local mode stores a salted password hash and uses SQLite in `billing.sqlite3`. Set `BILLING_DB`, `BILLING_HOST` or `BILLING_PORT` to override its defaults. Do not expose the local server directly to the internet.

## Features

- Dashboard, product register, invoice reports and CSV export.
- Multi-item invoices, per-line rupee discounts, automatic 18% GST, INR calculations, and Indian Rupees amount-in-words.
- MCA001 sequential invoice numbering and searchable invoice history.
- Enter customer details and WhatsApp number on each invoice. Reopen and reprint invoices; WhatsApp opens a message addressed to the entered customer number, where you must review/send it and attach the PDF manually if desired.
- A4 monochrome invoice print style. QR is omitted until the owner uploads the approved payment QR.
- Business logo and racing background assets are used in the workspace; invoice printing keeps the logo monochrome and the paper white.
- Settings for business details, series and payment terms; full reset in Settings with exact phrase `RESET ALL DATA`.

## Business rules

- Enter discounts as rupee amounts for each item. GST is calculated at 18% on each item's amount after its discount.
- Subtotal is the sum after line discounts and before GST; grand total is subtotal plus the GST total.
- The source design's QR artwork is not assumed to be a valid payment destination.
- Bank details are intentionally left blank in the public source; enter them privately in Settings on a trusted local install. Do not put bank account information into the public Pages demo.
- Reset removes invoices, customers and products, restores settings and restarts numbering at MCA001. This is destructive and should not be used after real invoices unless intentionally restarting records.

## Test

```sh
python3 -m unittest -v
```
