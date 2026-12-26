const root = document.querySelector("#app");
const toast = document.querySelector("#toast");
const state = {
  user: null, csrf: "", page: "dashboard", settings: null, customers: [], products: [],
  invoices: [], invoice: null, dashboard: null, search: "",
  billItems: [], toastTimer: null
};
const navItems = [
  ["dashboard", "Dashboard"], ["new", "New Bill"], ["invoices", "Invoices"],
  ["products", "Products"], ["reports", "Reports"],
  ["settings", "Settings"]
];
const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};
const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));
const money = value => new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", minimumFractionDigits: 2
}).format(Number(value || 0));
function storageGaugeMarkup() {
  const status = window.mcaStorageStatus?.();
  if (!status) {
    return `<div class="storage-gauge storage-unknown" title="Browser storage estimate is available in the hosted browser-only app">
      <span class="storage-gauge-value">N/A</span><span class="storage-gauge-label">Storage</span></div>`;
  }
  const remaining = status.remainingPercent;
  const color = remaining >= 60 ? "green" : remaining >= 45 ? "yellow" : "red";
  const circumference = 113.1;
  const offset = circumference * (1 - remaining / 100);
  const needleAngle = (remaining - 50) * 1.8;
  const used = (status.usedBytes / (1024 * 1024)).toFixed(2);
  const quota = (status.quotaBytes / (1024 * 1024)).toFixed(0);
  const title = `Estimated browser storage: ${remaining}% left (${used} MiB used of approximately ${quota} MiB). Download backups regularly.`;
  return `<div class="storage-gauge storage-${color}" role="img"
      aria-label="Estimated browser storage: ${remaining}% left" title="${esc(title)}">
      <svg class="storage-gauge-dial" viewBox="0 0 96 52" aria-hidden="true">
        <path class="storage-gauge-track" d="M8 46a40 40 0 0 1 80 0"/>
        <path class="storage-gauge-fill" d="M8 46a40 40 0 0 1 80 0"
          stroke-dasharray="${circumference}" stroke-dashoffset="${offset}"/>
        <path class="storage-gauge-needle" d="M48 44 48 22" transform="rotate(${needleAngle} 48 44)"/>
        <circle class="storage-gauge-hub" cx="48" cy="44" r="3"/>
      </svg>
      <span class="storage-gauge-copy"><b>${remaining}%</b><small>Storage left</small></span>
      <span class="storage-gauge-detail">${used}/${quota} MiB</span>
    </div>`;
}
function navIcon(name) {
  const paths = {
    dashboard: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>',
    new: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h8"/>',
    invoices: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
    customers: '<path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    products: '<path d="m12 3 9 5-9 5-9-5z"/><path d="M3 8v9l9 5 9-5V8M12 13v9"/>',
    reports: '<path d="M3 3v18h18"/><path d="M18 17V9M13 17V5M8 17v-3"/>',
    settings: '<path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z"/><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.7a8 8 0 0 1-1.6.9l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.6-.9l-1.7.7-1.4-2.4 1.4-1.1a7 7 0 0 1 0-1.9l-1.4-1.1 1.4-2.4 1.7.7a8 8 0 0 1 1.6-.9l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.6.9l1.7-.7 1.4 2.4-1.4 1.1a7 7 0 0 1 0 1.9z"/>',
    logout: '<path d="M10 17l5-5-5-5M15 12H3"/><path d="M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7"/>'
  };
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"
    stroke-linecap="round" stroke-linejoin="round" focusable="false">${paths[name]}</svg>`;
}
const shortDate = value => value ? new Date(`${value}T00:00:00`).toLocaleDateString("en-IN") : "";

async function api(url, options = {}) {
  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
  if (state.csrf && options.method && options.method !== "GET") headers["X-CSRF-Token"] = state.csrf;
  const response = await fetch(url, { ...options, headers });
  let result = {};
  try { result = await response.json(); } catch { result = {}; }
  if (!response.ok) {
    const error = new Error(result.error || `Request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return result;
}

function showToast(message, kind = "") {
  clearTimeout(state.toastTimer);
  toast.textContent = message;
  toast.className = `toast show ${kind}`;
  state.toastTimer = setTimeout(() => { toast.className = "toast"; }, 3300);
}

function loginView(error = "") {
  root.innerHTML = `<main class="login-shell"><section class="login-card">
    <div class="brand-mark"><img class="brand-logo" src="./assets/business-logo.png" alt="Muscle Cars Accessories logo"></div>
    <h1>Billing workspace</h1><p class="sub">Sign in to manage invoices and customers.</p>
    <div class="alert ${error ? "show" : ""}">${esc(error)}</div>
    <form id="login-form" class="form-grid">
      <div class="field"><label for="login-user">Username</label><input id="login-user" name="username" autocomplete="username" required value="admin"></div>
      <div class="field"><label for="login-password">Password</label><input id="login-password" name="password" type="password" autocomplete="current-password" required autofocus></div>
      <button class="btn block" type="submit">Sign in</button>
    </form>
    <p class="login-note"><strong>Free public demo notice:</strong> sign-in is a simple browser lock, not secure authentication.
      The initial password <strong>admin / 12345</strong> is visible in the public source. In this GitHub Pages version,
      invoice data is stored only in this browser on this device. Do not enter sensitive customer information.</p>
  </section></main>`;
  root.querySelector("#login-password").focus();
  root.querySelector("#login-form").addEventListener("submit", async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const session = await api("/api/login", {
        method: "POST",
        body: JSON.stringify({ username: form.get("username"), password: form.get("password") })
      });
      state.user = session.user;
      state.csrf = session.csrf_token;
      state.page = "dashboard";
      await loadWorkspace();
    } catch (error) {
      loginView(error.message);
    }
  });
}

async function start() {
  try {
    const session = await api("/api/session");
    if (session.user) {
      state.user = session.user;
      state.csrf = session.csrf_token;
      await loadWorkspace();
    } else loginView();
  } catch (error) {
    root.innerHTML = `<main class="login-shell"><section class="login-card"><h1>Billing app unavailable</h1>
      <p class="sub">${esc(error.message)}</p><button class="btn" onclick="location.reload()">Try again</button></section></main>`;
  }
}

async function loadWorkspace() {
  const [settings, customers, products] = await Promise.all([
    api("/api/settings"), api("/api/customers"), api("/api/products")
  ]);
  state.settings = settings;
  state.customers = customers;
  state.products = products;
  renderShell();
  await loadPage();
}

function renderShell() {
  root.innerHTML = `<div class="app-shell">
    <header class="topbar">
      <div class="topbar-left"><div class="brand-mark"><img class="brand-logo" src="./assets/business-logo.png" alt="Muscle Cars Accessories"></div>
        <span class="topbar-divider"></span><span class="tagline">${esc(state.settings?.tagline || "Gear Up Your Ride")}</span></div>
      <div class="topbar-right"><button class="series-pill" data-page="new">${esc(state.settings?.prefix || "MCA")}
          <svg class="header-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg></button>
        <button class="user-chip" data-page="settings"><svg class="user-avatar" viewBox="0 0 28 28" aria-hidden="true">
          <circle cx="14" cy="14" r="13" fill="white"/><circle cx="14" cy="10" r="4" fill="#082b55"/>
          <path d="M6.5 22a7.5 7.5 0 0 1 15 0" fill="#082b55"/></svg>
          <span>${esc(state.user?.username || "Admin")}</span><svg class="header-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg></button></div>
    </header>
    <div class="app-body">
      <nav class="sidebar" aria-label="Main navigation">
        ${navItems.map(([id, label]) => `<button class="nav-btn ${state.page === id ? "active" : ""}" data-page="${id}" title="${label}">
          <span class="nav-icon" aria-hidden="true">${navIcon(id)}</span><span class="nav-label">${label}</span></button>`).join("")}
        <span class="nav-spacer"></span>
        <button class="nav-btn logout-nav" id="logout"><span class="nav-icon" aria-hidden="true">${navIcon("logout")}</span><span class="nav-label">Logout</span></button>
        <div class="side-business">${esc(state.settings?.business_name || "")}<br>Local billing records</div>
      </nav>
      <main class="workspace" id="page-content"></main>
    </div>
  </div>`;
  root.querySelectorAll("[data-page]").forEach(button => button.addEventListener("click", async () => {
    if (button.dataset.page === "new") beginNewBill();
    else {
      state.page = button.dataset.page;
      state.invoice = null;
      state.search = "";
      renderShell();
      await loadPage();
    }
  }));
  root.querySelector("#logout").addEventListener("click", logout);
}

async function loadPage() {
  try {
    if (state.page === "dashboard") {
      state.dashboard = await api("/api/dashboard");
      renderDashboard();
    } else if (state.page === "new") {
      if (!state.billItems.length) state.billItems = [blankItem()];
      renderNewBill();
    } else if (state.page === "invoices") {
      state.invoices = await api(`/api/invoices?search=${encodeURIComponent(state.search)}`);
      renderInvoices();
    } else if (state.page === "customers") renderCustomers();
    else if (state.page === "products") renderProducts();
    else if (state.page === "reports") renderReports();
    else if (state.page === "settings") renderSettings();
  } catch (error) {
    pageContent().innerHTML = `<div class="alert show">${esc(error.message)}</div>`;
  }
}

function pageContent() { return root.querySelector("#page-content"); }
function blankItem() { return { description: "", hsn_sac: "", quantity: "1", rate: "0.00", discount_amount: "0.00" }; }
function formatNumber(value) {
  const number = Number(value || 0);
  return Number.isFinite(number) ? number : 0;
}
function roundMoney(value) { return Math.round((value + Number.EPSILON) * 100) / 100; }
function itemGross(item) {
  return roundMoney(formatNumber(item.quantity) * formatNumber(item.rate));
}
function itemDiscount(item) { return roundMoney(formatNumber(item.discount_amount)); }
function itemNet(item) { return roundMoney(itemGross(item) - itemDiscount(item)); }
function itemGst(item) { return roundMoney(itemNet(item) * 0.18); }
function itemTotal(item) { return roundMoney(itemNet(item) + itemGst(item)); }
function billTotals() {
  const subtotal = roundMoney(state.billItems.reduce((sum, item) => sum + itemNet(item), 0));
  const gstTotal = roundMoney(state.billItems.reduce((sum, item) => sum + itemGst(item), 0));
  return { subtotal, gstTotal, grandTotal: roundMoney(subtotal + gstTotal) };
}

function renderDashboard() {
  const data = state.dashboard || { invoice_count: 0, sales: "0.00", customer_count: 0, recent: [] };
  pageContent().innerHTML = `<div class="page-heading"><div><h1>Dashboard</h1><p>Overview of your billing activity</p></div>
    <div class="dashboard-actions">${storageGaugeMarkup()}<button class="btn" id="quick-new">＋ New Bill</button></div></div>
    <section class="panel data-tools-panel"><div class="panel-title">Export or Clear Data</div>
      <p class="muted">Export an Excel-compatible workbook for transfer. Date ranges apply to invoices; customer, product, and business settings are included in every export.</p>
      <div class="data-tools-controls">
        <div class="field"><label for="data-scope">Data selection</label>
          <select id="data-scope"><option value="all">All data</option><option value="range">Invoices in date range</option></select></div>
        <div class="field"><label for="data-from">From</label><input id="data-from" type="date" disabled></div>
        <div class="field"><label for="data-to">To</label><input id="data-to" type="date" disabled></div>
        <div class="data-tool-buttons"><button class="btn outline" id="export-data">Export Spreadsheet</button>
          <button class="btn danger" id="clear-data">Clear Selected Data</button></div>
      </div>
      <small class="muted">Clearing a date range deletes only matching invoices. Clearing all data also removes customers, products, and business settings, then resets invoice numbering. Both delete options require the admin password and a second confirmation.</small>
    </section>
    <div class="warning-box" style="margin-bottom:16px"><strong>Free browser-only hosting:</strong>
      invoices stay in this browser and do not sync to your other devices. The login is not private or secure.
      Do not store sensitive customer data. Download a backup from Settings regularly and print invoices you need to keep.</div>
    <section class="cards">
      <article class="stat-card"><span class="stat-label">Total Invoices</span><strong class="stat-value">${data.invoice_count}</strong></article>
      <article class="stat-card"><span class="stat-label">Total Sales</span><strong class="stat-value">${money(data.sales)}</strong></article>
      <article class="stat-card"><span class="stat-label">Customers</span><strong class="stat-value">${data.customer_count}</strong></article>
      <article class="stat-card"><span class="stat-label">Invoices Today</span><strong class="stat-value">${(data.recent || []).filter(invoice => invoice.invoice_date === today()).length}</strong></article>
    </section>
    <section class="panel"><div class="panel-title"><span>Recent Invoices</span><button class="btn outline small" id="all-invoices">View all invoices</button></div>
      ${invoiceTable(data.recent || [], true)}</section>`;
  pageContent().querySelector("#quick-new").onclick = beginNewBill;
  pageContent().querySelector("#all-invoices").onclick = () => navigate("invoices");
  const dataTools = pageContent().querySelector(".data-tools-panel");
  dataTools.querySelector("#data-scope").addEventListener("change", event => {
    const ranged = event.target.value === "range";
    dataTools.querySelector("#data-from").disabled = !ranged;
    dataTools.querySelector("#data-to").disabled = !ranged;
    dataTools.querySelector("#data-from").required = ranged;
    dataTools.querySelector("#data-to").required = ranged;
  });
  dataTools.querySelector("#export-data").onclick = () => exportSelectedData(selectedDataScope(dataTools));
  dataTools.querySelector("#clear-data").onclick = () => deleteSelectedData(selectedDataScope(dataTools));
  bindInvoiceOpen();
}

window.addEventListener("mca-storage-change", () => {
  const gauge = pageContent()?.querySelector(".storage-gauge");
  if (gauge) gauge.outerHTML = storageGaugeMarkup();
});

function requestAdminPassword() {
  const dialog = document.createElement("dialog");
  dialog.className = "password-dialog";
  dialog.innerHTML = `<form><h2>Administrator password</h2>
    <p>Enter your administrator password to continue with data deletion.</p>
    <div class="field"><label for="delete-admin-password">Password</label>
      <input id="delete-admin-password" type="password" autocomplete="current-password" required></div>
    <div class="dialog-actions"><button class="btn outline" type="button" data-cancel>Cancel</button>
      <button class="btn danger" type="submit">Continue</button></div></form>`;
  document.body.append(dialog);
  return new Promise(resolve => {
    let password = null;
    dialog.querySelector("form").addEventListener("submit", event => {
      event.preventDefault();
      const input = dialog.querySelector("#delete-admin-password");
      if (!input.reportValidity()) return;
      password = input.value;
      dialog.close("continue");
    });
    dialog.querySelector("[data-cancel]").addEventListener("click", () => dialog.close("cancel"));
    dialog.addEventListener("cancel", event => { event.preventDefault(); dialog.close("cancel"); });
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "continue" ? password : null);
    }, { once: true });
    dialog.showModal();
    dialog.querySelector("#delete-admin-password").focus();
  });
}

function selectedDataScope(form) {
  const scope = form.querySelector("#data-scope").value;
  return {
    scope,
    from: scope === "range" ? form.querySelector("#data-from").value : "",
    to: scope === "range" ? form.querySelector("#data-to").value : ""
  };
}

function validateDataScope(selection) {
  if (selection.scope === "all") return "";
  if (!selection.from || !selection.to) return "Choose both a start and end date.";
  if (selection.from > selection.to) return "The start date must be on or before the end date.";
  return "";
}

async function exportSelectedData(selection) {
  const error = validateDataScope(selection);
  if (error) { showToast(error, "error"); return; }
  const params = new URLSearchParams(selection);
  try {
    const data = await api(`/api/export?${params}`);
    downloadSpreadsheet(data);
    showToast(`Exported ${data.invoices.length} invoices and related data.`);
  } catch (error) { showToast(error.message, "error"); }
}

async function deleteSelectedData(selection) {
  const error = validateDataScope(selection);
  if (error) { showToast(error, "error"); return; }
  const password = await requestAdminPassword();
  if (password === null) return;
  const rangeLabel = selection.scope === "all"
    ? "ALL invoices, customers, products, and business settings"
    : `invoices dated ${selection.from} through ${selection.to}`;
  if (!window.confirm(`Permanently delete ${rangeLabel}? This cannot be undone.`)) return;
  try {
    const result = await api("/api/reset", {
      method: "POST",
      body: JSON.stringify({ ...selection, admin_password: password, confirm: "DELETE SELECTED DATA" })
    });
    showToast(result.message);
    await loadWorkspace();
  } catch (error) { showToast(error.message, "error"); }
}

function xmlEscape(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "");
}

function downloadSpreadsheet(data) {
  const columns = {
    Invoices: ["id","invoice_no","sequence","invoice_date","customer_name","customer_phone","customer_email","customer_address","payment_terms","subtotal","discount_total","gst_total","grand_total","amount_words","notes","status","created_at"],
    Items: ["invoice_no","line_number","description","hsn_sac","quantity","rate","gross_amount","discount_amount","gst_percent","gst_amount","net_amount"],
    Customers: ["id","name","address","phone","email","created_at","updated_at"],
    Products: ["id","description","hsn_sac","default_rate","created_at","updated_at"],
    Activity: ["invoice_no","event_type","event_time","metadata"]
  };
  const sheets = [
    ["Invoices", data.invoices],
    ["Items", data.items],
    ["Customers", data.customers],
    ["Products", data.products],
    ["Settings", Object.entries(data.settings || {}).map(([key, value]) => ({
      setting: key, value: key === "qr_data" && value ? "[QR image omitted; transfer separately]" : value
    }))],
    ["Activity", data.activity]
  ];
  const worksheet = ([name, rows]) => {
    const keys = columns[name] || ["setting","value"];
    const allRows = [keys, ...rows.map(row => keys.map(key => row[key] ?? ""))];
    const rowXml = allRows.map(row => `<Row>${row.map(value =>
      `<Cell><Data ss:Type="String">${xmlEscape(value)}</Data></Cell>`).join("")}</Row>`).join("");
    return `<Worksheet ss:Name="${name}"><Table>${rowXml}</Table></Worksheet>`;
  };
  const workbook = `<?xml version="1.0" encoding="UTF-8"?>
    <?mso-application progid="Excel.Sheet"?>
    <Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
      xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:x="urn:schemas-microsoft-com:office:excel"
      xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
      xmlns:html="http://www.w3.org/TR/REC-html40">${sheets.map(worksheet).join("")}</Workbook>`;
  const suffix = data.scope === "range" ? `${data.from}-to-${data.to}` : "all-data";
  downloadBlob(`\uFEFF${workbook}`, `muscle-cars-billing-${suffix}.xml`, "application/vnd.ms-excel;charset=utf-8");
}

function invoiceTable(rows, compact = false) {
  if (!rows.length) return `<div class="empty">No invoices yet. Start by creating your first bill.</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Invoice No.</th><th>Date</th><th>Customer</th><th>Grand Total</th><th>Status</th>${compact ? "" : "<th>Actions</th>"}</tr></thead>
    <tbody>${rows.map(row => `<tr><td><button class="link-button" data-open-invoice="${row.id}">${esc(row.invoice_no)}</button></td>
      <td>${shortDate(row.invoice_date)}</td><td>${esc(row.customer_name)}</td><td>${money(row.grand_total)}</td>
      <td><span class="status">${esc(row.status || "Issued")}</span></td>${compact ? "" : `<td><button class="btn outline small" data-open-invoice="${row.id}">View / Print</button></td>`}</tr>`).join("")}</tbody></table></div>`;
}

function beginNewBill() {
  state.page = "new";
  state.invoice = null;
  state.billItems = [blankItem()];
  renderShell();
  renderNewBill();
}

function previewMarkup(invoice = null) {
  const settings = state.settings || {};
  const isDraft = !invoice;
  const dateValue = invoice?.invoice_date || pageContent()?.querySelector("#invoice-date")?.value || today();
  const name = invoice?.customer_name || pageContent()?.querySelector("#customer-name")?.value || "";
  const address = invoice?.customer_address || pageContent()?.querySelector("#customer-address")?.value || "";
  const phone = invoice?.customer_phone || pageContent()?.querySelector("#customer-phone")?.value || "";
  const terms = invoice?.payment_terms ?? pageContent()?.querySelector("#payment-terms")?.value ?? settings.payment_terms ?? "";
  const lines = invoice?.items || state.billItems.map((item, index) => ({
    line_number: index + 1, description: item.description, hsn_sac: item.hsn_sac,
    quantity: item.quantity, rate: item.rate, discount_amount: item.discount_amount,
    discount_percent: "0", gst_percent: "18", gst_amount: itemGst(item),
    net_amount: itemNet(item), line_total: itemTotal(item)
  }));
  const totals = billTotals();
  const subtotal = invoice ? Number(invoice.subtotal) : totals.subtotal;
  const gstTotal = invoice ? Number(invoice.gst_total || 0) : totals.gstTotal;
  const total = invoice ? Number(invoice.grand_total) : totals.grandTotal;
  const number = invoice?.invoice_no || `${settings.prefix || "MCA"}${String(settings.next_sequence || 1).padStart(3, "0")} (preview)`;
  const rows = [...lines];
  while (rows.length < 8) rows.push(null);
  return `<article class="invoice-paper">
    <header class="invoice-title"><img class="invoice-logo" src="./assets/business-logo.png" alt="Muscle Cars Accessories logo">
      <h2>${esc(settings.business_name || "MUSCLE CARS ACCESSORIES")}</h2>
      <div class="business-address">${esc(settings.address || "")}</div><h3>SALES INVOICE</h3></header>
    <section class="billto-grid"><div><strong class="billto-label">BILL TO</strong>
      <p><b>Customer Name:</b> &nbsp;${esc(name)}</p><p><b>Address:</b> &nbsp;${esc(address)}</p>
      ${phone ? `<p><b>Phone:</b> &nbsp;${esc(phone)}</p>` : ""}</div>
      <div><p><b>Invoice No:</b> &nbsp;${esc(number)}</p><p><b>Date:</b> &nbsp;${shortDate(dateValue)}</p>
      <p><b>Payment Terms:</b> &nbsp;${esc(terms)}</p></div></section>
    <table class="paper-table"><thead><tr><th>S.No</th><th>Description</th><th>HSN / SAC</th><th>Qty</th><th>Rate</th><th>Discount</th><th>GST (18%)</th><th>Amount</th></tr></thead>
      <tbody>${rows.map((line, i) => line ? `<tr><td>${i + 1}</td><td>${esc(line.description)}</td><td>${esc(line.hsn_sac)}</td>
        <td>${esc(line.quantity)}</td><td>${money(line.rate)}</td><td>${money(line.discount_amount)}</td><td>${money(line.gst_amount)}</td><td>${money(line.line_total ?? (Number(line.net_amount) + Number(line.gst_amount || 0)))}</td></tr>`
        : `<tr><td>&nbsp;</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>`).join("")}
        <tr class="paper-total"><td colspan="7">TOTAL</td><td>${money(total)}</td></tr></tbody></table>
    <div class="paper-bottom"><div><p><b>Amount in Words:</b> &nbsp;${esc(invoice?.amount_words || amountWordsClient(total))}</p>
      <p><b>Notes:</b> &nbsp;${esc(invoice?.notes || pageContent()?.querySelector("#invoice-notes")?.value || "")}</p></div>
      <div><p><b>Subtotal:</b> &nbsp;${money(subtotal)}</p><p><b>GST (18%):</b> &nbsp;${money(gstTotal)}</p><p><b>Grand Total:</b> &nbsp;${money(total)}</p></div></div>
    <div class="bank-block"><div class="signature">Authorised Signatory</div>
      <div class="bank-info"><b>BANK TRANSFER (N/W BANKING)</b><br>Account Number: ${esc(settings.account_number || "")}<br>IFSC: ${esc(settings.ifsc || "")}</div>
      <div class="qr-block">${settings.qr_data ? `<img src="${settings.qr_data}" alt="Configured payment QR"><span>SCAN TO PAY</span>` : `<span>Payment QR<br>not configured</span>`}</div></div>
    <div class="paper-thanks">THANK YOU FOR YOUR BUSINESS</div>
  </article>`;
}

function amountWordsClient(value) {
  const n = Math.round(Number(value || 0) * 100);
  const rupees = Math.floor(n / 100);
  const paise = n % 100;
  const words = numberWords(rupees);
  return `Rupees ${words}${paise ? ` and ${numberWords(paise)} Paise` : ""} Only`;
}
function numberWords(number) {
  const ones = ["Zero","One","Two","Three","Four","Five","Six","Seven","Eight","Nine"];
  const teens = ["Ten","Eleven","Twelve","Thirteen","Fourteen","Fifteen","Sixteen","Seventeen","Eighteen","Nineteen"];
  const tens = ["","","Twenty","Thirty","Forty","Fifty","Sixty","Seventy","Eighty","Ninety"];
  const under = n => {
    const out = [];
    if (n >= 100) { out.push(ones[Math.floor(n / 100)], "Hundred"); n %= 100; }
    if (n >= 20) { out.push(tens[Math.floor(n / 10)]); n %= 10; }
    if (n >= 10) out.push(teens[n - 10]); else if (n) out.push(ones[n]);
    return out.join(" ");
  };
  if (!number) return "Zero";
  const out = [];
  for (const [divisor, label] of [[10000000,"Crore"],[100000,"Lakh"],[1000,"Thousand"],[1,""]]) {
    const group = Math.floor(number / divisor);
    number %= divisor;
    if (group) out.push(`${under(group)} ${label}`.trim());
  }
  return out.join(" ");
}

function renderNewBill() {
  state.page = "new";
  const settings = state.settings || {};
  pageContent().innerHTML = `<div class="page-heading"><div><h1>Create New Bill</h1><p>Invoice number is assigned when you save.</p></div>
    <span class="status">${esc(settings.prefix || "MCA")}${String(settings.next_sequence || 1).padStart(3,"0")} · next</span></div>
    <div id="bill-alert" class="alert"></div>
    <div class="bill-layout"><section class="invoice-editor">
      <div class="section-head">▤ &nbsp; Invoice Details</div>
      <div class="editor-inner">
        <div class="form-grid two">
          <div class="field"><label for="customer-name">Customer Name <span class="required">*</span></label><input id="customer-name" placeholder="Enter customer name" value=""></div>
          <div class="field"><label for="customer-phone">Customer Phone / WhatsApp</label>
            <input id="customer-phone" type="tel" inputmode="tel" autocomplete="tel" maxlength="24" placeholder="e.g. 9876543210" value="">
            <small class="muted">WhatsApp opens to this customer. Use WhatsApp signed in as 9003900474.</small></div>
          <div class="field"><label for="invoice-date">Date <span class="required">*</span></label><input id="invoice-date" type="date" value="${today()}" required></div>
          <div class="field"><label for="payment-terms">Payment Terms</label><input id="payment-terms" placeholder="e.g. Due on receipt" value="${esc(settings.payment_terms || "")}"></div>
          <div class="field wide"><label for="customer-address">Address <span class="required">*</span></label><textarea id="customer-address" placeholder="Enter billing address"></textarea></div>
        </div>
        <div class="bill-items"><div class="items-head">▣ &nbsp; Items</div>
          <p class="item-tax-note">Enter each discount as a fixed rupee amount. GST is automatically calculated at 18% on the amount after discount.</p>
          <div class="table-wrap"><table class="item-table"><thead><tr><th>S.No</th><th>Description</th><th>HSN / SAC</th><th>Qty</th><th>Rate</th><th>Discount</th><th>GST (18%)</th><th>Amount</th><th></th></tr></thead>
            <tbody id="item-rows">${state.billItems.map(itemRow).join("")}</tbody></table></div>
          <div class="add-item-row"><button class="btn amber small" id="add-item">＋ Add Item</button></div>
        </div>
        <div class="totals-box"><div><span class="field-label">Amount in Words</span><div class="word-display" id="amount-words">${esc(amountWordsClient(billTotals().grandTotal))}</div></div>
          <div><div class="sumline"><span>Subtotal:</span><span id="subtotal">${money(billTotals().subtotal)}</span></div>
            <div class="sumline"><span>GST (18%):</span><span id="gst-total">${money(billTotals().gstTotal)}</span></div>
            <div class="grand-total"><span>Grand Total:</span><strong id="grand-total">${money(billTotals().grandTotal)}</strong></div></div></div>
        <div class="field" style="margin-top:13px"><label for="invoice-notes">Notes</label><input id="invoice-notes" placeholder="Optional notes"></div>
        <div class="bill-actions"><button class="btn navy" id="clear-bill">⟳ &nbsp; Clear</button>
          <button class="btn" id="save-bill">▣ &nbsp; Save Invoice</button><button class="btn outline" id="preview-print">▣ &nbsp; Print Preview</button></div>
      </div>
    </section>
    <section class="preview-panel"><div class="section-head">Invoice Preview<div class="preview-toolbar">
      <button id="zoom-preview" title="Zoom preview">⌕</button><button id="print-preview" title="Print invoice">▣</button></div></div>
      <div class="paper-wrap" id="paper-wrap">${previewMarkup()}</div></section></div>
    <aside class="calculation-popup" id="calculation-popup" role="dialog" aria-modal="false"
      aria-labelledby="calculation-popup-title" hidden></aside>`;
  pageContent().querySelector("#add-item").onclick = () => {
    state.billItems.push(blankItem());
    refreshBillEditor();
  };
  pageContent().querySelector("#item-rows").addEventListener("input", updateItemInput);
  pageContent().querySelector("#item-rows").addEventListener("change", updateItemInput);
  pageContent().querySelector("#item-rows").addEventListener("click", event => {
    const index = event.target.closest("[data-remove-item]")?.dataset.removeItem;
    if (index !== undefined) {
      state.billItems.splice(Number(index), 1);
      if (!state.billItems.length) state.billItems.push(blankItem());
      refreshBillEditor();
    }
  });
  ["customer-name", "customer-phone", "customer-address", "invoice-date", "payment-terms", "invoice-notes"].forEach(id => {
    pageContent().querySelector(`#${id}`).addEventListener("input", refreshPreview);
  });
  pageContent().querySelector("#clear-bill").onclick = () => {
    if (!confirm("Clear all unsaved invoice details?")) return;
    state.billItems = [blankItem()];
    renderNewBill();
  };
  pageContent().querySelector("#save-bill").onclick = saveInvoice;
  pageContent().querySelector("#preview-print").onclick = printDraft;
  pageContent().querySelector("#print-preview").onclick = printDraft;
  pageContent().querySelector("#zoom-preview").onclick = () => {
    pageContent().querySelector("#paper-wrap").classList.toggle("zoomed-preview");
  };
  pageContent().querySelector("#calculation-popup").addEventListener("click", event => {
    if (event.target.closest("[data-close-calculation]")) event.currentTarget.hidden = true;
  });
}

function itemRow(item, index) {
  return `<tr data-item-index="${index}"><td class="line-no">${index + 1}</td>
    <td class="description-cell"><input aria-label="Item ${index + 1} description" data-field="description" list="products-${index}" placeholder="Select or enter item" value="${esc(item.description)}">
      <datalist id="products-${index}">${state.products.map(product => `<option value="${esc(product.description)}"></option>`).join("")}</datalist></td>
    <td><input aria-label="Item ${index + 1} HSN / SAC" data-field="hsn_sac" placeholder="-" value="${esc(item.hsn_sac)}"></td>
    <td><input aria-label="Item ${index + 1} quantity" data-field="quantity" type="number" step="any" min="0.000001" value="${esc(item.quantity)}"></td>
    <td><input aria-label="Item ${index + 1} rate" data-field="rate" type="number" step="0.01" min="0" value="${esc(item.rate)}"></td>
    <td><input aria-label="Item ${index + 1} discount amount in rupees" data-field="discount_amount" type="number" step="0.01" min="0" value="${esc(item.discount_amount)}"></td>
    <td class="line-gst">${money(itemGst(item))}</td><td class="line-total">${money(itemTotal(item))}</td>
    <td class="remove-cell"><button class="btn danger small icon" data-remove-item="${index}" aria-label="Remove item ${index + 1}">×</button></td></tr>`;
}

function updateItemInput(event) {
  const input = event.target.closest("[data-field]");
  if (!input) return;
  const index = Number(input.closest("[data-item-index]").dataset.itemIndex);
  const field = input.dataset.field;
  state.billItems[index][input.dataset.field] = input.value;
  let selectedProduct = false;
  if (input.dataset.field === "description") {
    const product = state.products.find(entry => entry.description === input.value);
    if (product) {
      selectedProduct = true;
      state.billItems[index].hsn_sac = product.hsn_sac;
      state.billItems[index].rate = product.default_rate;
      const row = input.closest("tr");
      row.querySelector('[data-field="hsn_sac"]').value = product.hsn_sac;
      row.querySelector('[data-field="rate"]').value = product.default_rate;
    }
  }
  const amount = input.closest("tr").querySelector(".line-total");
  amount.textContent = money(itemTotal(state.billItems[index]));
  input.closest("tr").querySelector(".line-gst").textContent = money(itemGst(state.billItems[index]));
  updateTotals();
  refreshPreview();
  if (["quantity", "rate", "discount_amount"].includes(field) || selectedProduct) {
    showCalculationPopup();
  }
}

function showCalculationPopup() {
  const popup = pageContent().querySelector("#calculation-popup");
  if (!popup) return;
  const totals = billTotals();
  popup.innerHTML = `<div class="calculation-popup-head"><strong id="calculation-popup-title">Invoice Calculation</strong>
      <button class="btn outline small" type="button" data-close-calculation aria-label="Close calculation popup">Close</button></div>
    <div class="table-wrap"><table class="calculation-table"><thead><tr><th>Item</th><th>Rate × Qty</th><th>Gross</th>
      <th>Discount</th><th>Taxable</th><th>GST 18%</th><th>Line Total</th></tr></thead><tbody>
      ${state.billItems.map((item, index) => `<tr><td>${esc(item.description || `Item ${index + 1}`)}</td>
        <td>${money(item.rate)} × ${esc(item.quantity)}</td><td>${money(itemGross(item))}</td>
        <td>${money(itemDiscount(item))}</td><td>${money(itemNet(item))}</td>
        <td>${money(itemGst(item))}</td><td>${money(itemTotal(item))}</td></tr>`).join("")}</tbody></table></div>
    <div class="calculation-popup-totals"><span>Subtotal (after discounts): <b>${money(totals.subtotal)}</b></span>
      <span>Total GST: <b>${money(totals.gstTotal)}</b></span>
      <span>Grand Total: <b>${money(totals.grandTotal)}</b></span></div>`;
  popup.hidden = false;
}

function updateTotals() {
  const totals = billTotals();
  const subtotal = pageContent().querySelector("#subtotal");
  const grand = pageContent().querySelector("#grand-total");
  const words = pageContent().querySelector("#amount-words");
  if (subtotal) subtotal.textContent = money(totals.subtotal);
  const gst = pageContent().querySelector("#gst-total");
  if (gst) gst.textContent = money(totals.gstTotal);
  if (grand) grand.textContent = money(totals.grandTotal);
  if (words) words.textContent = amountWordsClient(totals.grandTotal);
}
function refreshBillEditor() {
  const rows = pageContent().querySelector("#item-rows");
  if (rows) rows.innerHTML = state.billItems.map(itemRow).join("");
  updateTotals();
  refreshPreview();
}
function refreshPreview() {
  const paper = pageContent()?.querySelector("#paper-wrap");
  if (paper) paper.innerHTML = previewMarkup();
}

async function saveInvoice() {
  const alert = pageContent().querySelector("#bill-alert");
  alert.classList.remove("show");
  const payload = {
    customer_name: pageContent().querySelector("#customer-name").value,
    customer_address: pageContent().querySelector("#customer-address").value,
    customer_phone: pageContent().querySelector("#customer-phone").value,
    invoice_date: pageContent().querySelector("#invoice-date").value,
    payment_terms: pageContent().querySelector("#payment-terms").value,
    notes: pageContent().querySelector("#invoice-notes").value,
    items: state.billItems
  };
  try {
    const invoice = await api("/api/invoices", { method: "POST", body: JSON.stringify(payload) });
    state.invoice = invoice;
    state.settings.next_sequence += 1;
    showToast(`Invoice ${invoice.invoice_no} saved.`);
    await openInvoice(invoice.id);
  } catch (error) {
    alert.textContent = error.message;
    alert.classList.add("show");
  }
}

function printDraft() {
  const paper = pageContent().querySelector(".invoice-paper");
  paper.classList.add("print-target");
  window.print();
  paper.classList.remove("print-target");
}

async function navigate(page) {
  state.page = page;
  state.invoice = null;
  state.search = "";
  renderShell();
  await loadPage();
}

function renderInvoices() {
  pageContent().innerHTML = `<div class="page-heading"><div><h1>Invoices</h1><p>Saved invoices can be revisited, printed or shared again.</p></div>
    <button class="btn" id="invoices-new">＋ New Bill</button></div>
    <section class="panel"><div class="toolbar" style="margin-bottom:15px">
      <input class="search-input" id="invoice-search" type="search" placeholder="Search invoice or customer" value="${esc(state.search)}" aria-label="Search invoices">
      <input class="search-input" id="filter-from" type="date" aria-label="From date">
      <input class="search-input" id="filter-to" type="date" aria-label="To date">
      <button class="btn outline small" id="invoice-filter">Filter</button></div>
      <div id="invoice-table">${invoiceTable(state.invoices)}</div></section>`;
  pageContent().querySelector("#invoices-new").onclick = beginNewBill;
  pageContent().querySelector("#invoice-search").addEventListener("keydown", event => {
    if (event.key === "Enter") filterInvoices();
  });
  pageContent().querySelector("#invoice-filter").onclick = filterInvoices;
  bindInvoiceOpen();
}
async function filterInvoices() {
  const search = pageContent().querySelector("#invoice-search").value;
  const from = pageContent().querySelector("#filter-from").value;
  const to = pageContent().querySelector("#filter-to").value;
  const params = new URLSearchParams({ search, from, to });
  try {
    const rows = await api(`/api/invoices?${params}`);
    state.invoices = rows;
    pageContent().querySelector("#invoice-table").innerHTML = invoiceTable(rows);
    bindInvoiceOpen();
  } catch (error) { showToast(error.message, "error"); }
}
function bindInvoiceOpen() {
  pageContent().querySelectorAll("[data-open-invoice]").forEach(button => {
    button.addEventListener("click", () => openInvoice(button.dataset.openInvoice));
  });
}

async function openInvoice(id) {
  try {
    state.invoice = await api(`/api/invoices/${id}`);
    state.page = "invoices";
    renderShell();
    renderInvoiceDetail();
  } catch (error) { showToast(error.message, "error"); }
}

function renderInvoiceDetail() {
  const invoice = state.invoice;
  pageContent().innerHTML = `<div class="page-heading"><div><h1>${esc(invoice.invoice_no)}</h1><p>Issued invoice · ${shortDate(invoice.invoice_date)} · ${esc(invoice.customer_name)}</p></div>
    <div class="toolbar"><button class="btn outline" id="back-invoices">← Invoice list</button><button class="btn" id="detail-print">▣ Print Invoice</button>
    <button class="btn green" id="detail-whatsapp">WhatsApp</button><button class="btn amber" id="detail-email">Gmail</button></div></div>
    <section class="preview-panel"><div class="section-head">Invoice Preview</div><div class="paper-wrap print-target" id="paper-wrap">${previewMarkup(invoice)}</div></section>`;
  pageContent().querySelector("#back-invoices").onclick = () => navigate("invoices");
  pageContent().querySelector("#detail-print").onclick = () => printSavedInvoice();
  pageContent().querySelector("#detail-whatsapp").onclick = () => shareInvoice("whatsapp");
  pageContent().querySelector("#detail-email").onclick = () => shareInvoice("email");
}

async function logActivity(invoiceId, eventType) {
  await api(`/api/invoices/${invoiceId}/activity`, { method: "POST", body: JSON.stringify({ event_type: eventType }) });
}
async function printSavedInvoice() {
  try {
    await logActivity(state.invoice.id, "printed");
    window.print();
  } catch (error) { showToast(error.message, "error"); }
}
async function shareInvoice(channel) {
  const invoice = state.invoice;
  const customer = state.customers.find(item => item.name === invoice.customer_name);
  if (channel === "whatsapp") {
    let phone = String(invoice.customer_phone || customer?.phone || "").replace(/\D/g, "");
    if (phone.length === 10) phone = `91${phone}`;
    else if (phone.length === 11 && phone.startsWith("0")) phone = `91${phone.slice(1)}`;
    if (phone.length < 8 || phone.length > 15) {
      showToast("Add a valid customer phone number before opening WhatsApp.", "error");
      return;
    }
    const message = `Hello ${invoice.customer_name}, invoice ${invoice.invoice_no} from ${state.settings.business_name}. Subtotal: ${money(invoice.subtotal)}, GST (18%): ${money(invoice.gst_total)}, Grand Total: ${money(invoice.grand_total)}.`;
    const shareUrl = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
    const shareWindow = window.open(shareUrl, "_blank");
    try {
      await logActivity(invoice.id, "whatsapp_opened");
      showToast(shareWindow ? "WhatsApp opened with the invoice details. Review and send the message, then attach the invoice PDF if needed." : "Allow pop-ups to open WhatsApp. Review and send the prepared message.");
    } catch (error) { showToast(error.message, "error"); }
  } else {
    const email = invoice.customer_email || customer?.email || "";
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showToast("Add a valid customer email address before opening Gmail.", "error");
      return;
    }
    const subject = `Invoice ${invoice.invoice_no} – ${state.settings.business_name}`;
    const body = `Hello ${invoice.customer_name},\n\nPlease find invoice ${invoice.invoice_no} for ${money(invoice.grand_total)}. Attach the downloaded invoice PDF before sending.\n\nThank you,\n${state.settings.business_name}`;
    const composeUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(email)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    const composeWindow = window.open(composeUrl, "_blank");
    try {
      await logActivity(invoice.id, "email_opened");
      showToast(composeWindow ? "Gmail compose opened. Attach the downloaded invoice PDF before sending." : "Allow pop-ups to open Gmail. Attach the downloaded invoice PDF before sending.");
    } catch (error) { showToast(error.message, "error"); }
  }
}

function renderCustomers() {
  pageContent().innerHTML = `<div class="page-heading"><div><h1>Customers</h1><p>Manage saved customer billing and contact details.</p></div></div>
    <section class="panel"><h2 class="panel-title">Add Customer</h2>
      <form id="customer-form" class="form-grid three">
        <div class="field"><label>Name *</label><input name="name" required maxlength="200"></div>
        <div class="field"><label>Phone</label><input name="phone" type="tel" maxlength="40"></div>
        <div class="field"><label>Email</label><input name="email" type="email" maxlength="254"></div>
        <div class="field wide"><label>Billing address *</label><textarea name="address" required maxlength="1000"></textarea></div>
        <div><button class="btn" type="submit">＋ Save Customer</button></div>
      </form></section>
    <section class="panel"><h2 class="panel-title">Customer List</h2>${state.customers.length ? `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Address</th><th>Phone</th><th>Email</th></tr></thead><tbody>
      ${state.customers.map(c => `<tr><td>${esc(c.name)}</td><td>${esc(c.address)}</td><td>${esc(c.phone)}</td><td>${esc(c.email)}</td></tr>`).join("")}
      </tbody></table></div>` : `<div class="empty">No customers saved yet.</div>`}</section>`;
  pageContent().querySelector("#customer-form").addEventListener("submit", async event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    try {
      await api("/api/customers", { method: "POST", body: JSON.stringify(data) });
      state.customers = await api("/api/customers");
      showToast("Customer saved.");
      renderCustomers();
    } catch (error) { showToast(error.message, "error"); }
  });
}

function renderProducts() {
  pageContent().innerHTML = `<div class="page-heading"><div><h1>Products</h1><p>Save common products and service rates for quicker billing.</p></div></div>
    <section class="panel"><h2 class="panel-title">Add Product / Service</h2>
      <form id="product-form" class="form-grid three">
        <div class="field"><label>Description *</label><input name="description" required maxlength="300"></div>
        <div class="field"><label>HSN / SAC</label><input name="hsn_sac" maxlength="80"></div>
        <div class="field"><label>Default rate (₹)</label><input name="default_rate" type="number" min="0" step="0.01" value="0" required></div>
        <div><button class="btn" type="submit">＋ Save Product</button></div>
      </form></section>
    <section class="panel"><h2 class="panel-title">Product List</h2>${state.products.length ? `<div class="table-wrap"><table><thead><tr><th>Description</th><th>HSN / SAC</th><th>Default Rate</th></tr></thead><tbody>
      ${state.products.map(p => `<tr><td>${esc(p.description)}</td><td>${esc(p.hsn_sac)}</td><td>${money(p.default_rate)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">No products saved yet.</div>`}</section>`;
  pageContent().querySelector("#product-form").addEventListener("submit", async event => {
    event.preventDefault();
    try {
      await api("/api/products", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) });
      state.products = await api("/api/products");
      showToast("Product saved.");
      renderProducts();
    } catch (error) { showToast(error.message, "error"); }
  });
}

function renderReports() {
  pageContent().innerHTML = `<div class="page-heading"><div><h1>Reports</h1><p>Issued invoice register and sales summary.</p></div></div>
    <section class="panel"><div class="toolbar">
      <div class="field"><label for="report-from">From</label><input class="search-input" id="report-from" type="date"></div>
      <div class="field"><label for="report-to">To</label><input class="search-input" id="report-to" type="date"></div>
      <button class="btn" id="run-report">Run report</button><button class="btn outline" id="export-report">Export CSV</button>
    </div><div id="report-result" style="margin-top:18px"><div class="empty">Choose a date range or run the report for all issued invoices.</div></div></section>`;
  let report = null;
  pageContent().querySelector("#run-report").onclick = async () => {
    const params = new URLSearchParams({ from: pageContent().querySelector("#report-from").value, to: pageContent().querySelector("#report-to").value });
    try {
      report = await api(`/api/reports?${params}`);
      pageContent().querySelector("#report-result").innerHTML = `<div class="cards">
        <article class="stat-card"><span class="stat-label">Issued invoices</span><strong class="stat-value">${report.count}</strong></article>
        <article class="stat-card"><span class="stat-label">Sales</span><strong class="stat-value">${money(report.sales)}</strong></article></div>${invoiceTable(report.invoices)}`;
      bindInvoiceOpen();
    } catch (error) { showToast(error.message, "error"); }
  };
  pageContent().querySelector("#export-report").onclick = () => {
    if (!report) { showToast("Run a report before exporting.", "error"); return; }
    const csv = [["Invoice No","Date","Customer","Grand Total","Status"], ...report.invoices.map(i => [i.invoice_no,i.invoice_date,i.customer_name,i.grand_total,i.status])]
      .map(row => row.map(cell => `"${String(cell).replaceAll('"','""')}"`).join(",")).join("\r\n");
    downloadBlob(csv, "invoice-register.csv", "text/csv;charset=utf-8");
  };
}

function renderSettings() {
  const settings = state.settings || {};
  pageContent().innerHTML = `<div class="page-heading"><div><h1>Settings</h1><p>Business identity, invoice series, password and data reset.</p></div></div>
    <section class="panel"><h2 class="panel-title">Invoice & Business Details</h2>
      <form id="settings-form" class="form-grid two">
        <div class="field"><label>Business name *</label><input name="business_name" required value="${esc(settings.business_name)}"></div>
        <div class="field"><label>Tagline</label><input name="tagline" value="${esc(settings.tagline)}"></div>
        <div class="field wide"><label>Business address *</label><textarea name="address" required>${esc(settings.address)}</textarea></div>
        <div class="field"><label>Invoice prefix (3 letters)</label><input name="prefix" required maxlength="3" value="${esc(settings.prefix)}"></div>
        <div class="field"><label>Next sequence</label><input readonly value="${esc(settings.prefix)}${String(settings.next_sequence).padStart(3,"0")}"></div>
        <div class="field"><label>Default payment terms</label><input name="payment_terms" value="${esc(settings.payment_terms)}"></div>
        <div class="field"><label>Bank account number</label><input name="account_number" value="${esc(settings.account_number)}"></div>
        <div class="field"><label>IFSC</label><input name="ifsc" value="${esc(settings.ifsc)}"></div>
        <div class="field wide"><label>Approved payment QR image</label><input id="qr-upload" type="file" accept="image/png,image/jpeg,image/webp">
          <span class="file-hint">${settings.qr_data ? "QR image configured. Choose another image to replace it, or remove it below." : "No QR is configured. The invoice will show a placeholder until you add the owner-approved image."}</span>
          ${settings.qr_data ? `<button type="button" class="btn danger small" id="remove-qr">Remove QR image</button>` : ""}</div>
        <div class="wide"><button class="btn" type="submit">Save Settings</button></div>
      </form></section>
    <section class="panel settings-section"><h2 class="panel-title">Change Administrator Password</h2>
      <p class="muted">The initial password is temporary. Set a private password of at least 8 characters before storing real customer information.</p>
      <form id="password-form" class="form-grid three">
        <div class="field"><label>Current password</label><input name="current_password" type="password" autocomplete="current-password" required></div>
        <div class="field"><label>New password</label><input name="new_password" type="password" autocomplete="new-password" minlength="8" required></div>
        <div><button class="btn navy" type="submit">Update Password</button></div>
      </form></section>
    <section class="panel danger-zone settings-section"><h2 class="panel-title">Reset All App Data</h2>
      <div class="warning-box">This permanently removes all invoices, customers and products; resets invoice numbering; and restores default business settings. The administrator account remains. Admin password and confirmation are required.</div>
      <div style="margin-top:15px"><button class="btn danger" id="reset-data">Reset All Data</button></div></section>`;
  if (window.mcaDownloadBackup) {
    const backupPanel = document.createElement("section");
    backupPanel.className = "panel settings-section";
    backupPanel.innerHTML = `<h2 class="panel-title">Browser Data Backup</h2>
      <p class="muted">Download your invoices, customers, products and settings as a JSON backup for safekeeping. The backup does not include your password.</p>
      <button class="btn outline" id="download-backup">Download Backup</button>`;
    pageContent().insertBefore(backupPanel, pageContent().querySelector(".danger-zone"));
    backupPanel.querySelector("#download-backup").onclick = window.mcaDownloadBackup;
  }
  pageContent().querySelector("#settings-form").addEventListener("submit", async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const data = Object.fromEntries(form);
    const file = pageContent().querySelector("#qr-upload").files[0];
    if (file) {
      if (file.size > 1_800_000) { showToast("Payment QR image must be smaller than 1.8 MB.", "error"); return; }
      data.qr_data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error("Could not read payment QR image."));
        reader.readAsDataURL(file);
      });
    } else data.qr_data = settings.qr_data || "";
    try {
      state.settings = await api("/api/settings", { method: "PUT", body: JSON.stringify(data) });
      showToast("Settings saved.");
      renderShell();
      renderSettings();
    } catch (error) { showToast(error.message, "error"); }
  });
  pageContent().querySelector("#password-form").addEventListener("submit", async event => {
    event.preventDefault();
    try {
      const result = await api("/api/password", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) });
      event.currentTarget.reset();
      showToast(result.message);
    } catch (error) { showToast(error.message, "error"); }
  });
  pageContent().querySelector("#reset-data").onclick = () => deleteSelectedData({ scope: "all", from: "", to: "" });
  const removeQr = pageContent().querySelector("#remove-qr");
  if (removeQr) removeQr.onclick = () => {
    settings.qr_data = "";
    renderSettings();
    showToast("QR removal will be saved when you click Save Settings.");
  };
}

function downloadBlob(content, filename, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function logout() {
  try { await api("/api/session", { method: "DELETE", body: "{}" }); }
  catch { /* Local view still returns to sign in if the session has expired. */ }
  state.user = null;
  state.csrf = "";
  state.invoice = null;
  loginView();
}

window.addEventListener("afterprint", () => {
  document.querySelectorAll(".print-target").forEach(element => element.classList.remove("print-target"));
});
start();
