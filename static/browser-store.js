/* GitHub Pages adapter: stores records on this browser only; there is no server. */
(() => {
  const STORE_KEY = "mca-billing-store-v1";
  const SESSION_KEY = "mca-billing-session-v1";
  const defaults = {
    business_name: "MUSCLE CARS ACCESSORIES",
    address: "65, KR NAGAR, SEELANAICKENPATTI - SALEM - 636201",
    tagline: "Gear Up Your Ride",
    prefix: "MCA",
    next_sequence: 1,
    payment_terms: "",
    account_number: "",
    ifsc: "",
    qr_data: ""
  };
  const emptyData = () => ({
    customers: [], products: [], invoices: [],
    settings: { ...defaults },
    password: "12345",
    nextCustomerId: 1, nextProductId: 1, nextInvoiceId: 1
  });
  let state;
  try {
    state = JSON.parse(localStorage.getItem(STORE_KEY) || "null") || emptyData();
  } catch {
    state = emptyData();
  }
  state.settings = { ...defaults, ...(state.settings || {}) };
  state.customers ||= [];
  state.products ||= [];
  state.invoices ||= [];
  state.password ||= "12345";
  state.nextCustomerId ||= Math.max(0, ...state.customers.map(row => row.id)) + 1;
  state.nextProductId ||= Math.max(0, ...state.products.map(row => row.id)) + 1;
  state.nextInvoiceId ||= Math.max(0, ...state.invoices.map(row => row.id)) + 1;
  for (const invoice of state.invoices) {
    invoice.gst_total ??= "0.00";
    for (const item of invoice.items || []) {
      if (item.discount_amount === undefined) {
        const gross = Number(item.gross_amount ?? Number(item.quantity) * Number(item.rate));
        item.discount_amount = (gross * Number(item.discount_percent || 0) / 100).toFixed(2);
      }
      item.gst_percent ??= "0";
      item.gst_amount ??= "0.00";
    }
  }
  const LOCAL_STORAGE_ESTIMATE_BYTES = 5 * 1024 * 1024;
  const storageStatus = () => {
    const stored = localStorage.getItem(STORE_KEY) || "";
    const usedBytes = stored.length * 2;
    const remainingPercent = Math.max(0, Math.min(100,
      Math.floor((1 - usedBytes / LOCAL_STORAGE_ESTIMATE_BYTES) * 100)));
    return { usedBytes, quotaBytes: LOCAL_STORAGE_ESTIMATE_BYTES, remainingPercent };
  };
  window.mcaStorageStatus = storageStatus;
  const persist = () => {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
    window.dispatchEvent(new Event("mca-storage-change"));
  };
  window.mcaDownloadBackup = () => {
    const { password, ...backup } = state;
    const blob = new Blob([JSON.stringify({ format: "mca-billing-backup-v1", ...backup }, null, 2)], {
      type: "application/json"
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `muscle-cars-billing-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const session = () => {
    try { return JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null"); }
    catch { return null; }
  };
  const jsonResponse = (data, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
  const errorResponse = (message, status = 400) => jsonResponse({ error: message }, status);
  const clone = value => JSON.parse(JSON.stringify(value));
  const readBody = async request => {
    try { return JSON.parse(await request.text() || "{}"); }
    catch { return null; }
  };
  const amountWords = value => {
    const number = Math.round(Number(value) * 100);
    const rupees = Math.floor(number / 100);
    const paise = number % 100;
    const ones = ["Zero","One","Two","Three","Four","Five","Six","Seven","Eight","Nine"];
    const teens = ["Ten","Eleven","Twelve","Thirteen","Fourteen","Fifteen","Sixteen","Seventeen","Eighteen","Nineteen"];
    const tens = ["","","Twenty","Thirty","Forty","Fifty","Sixty","Seventy","Eighty","Ninety"];
    const under = n => {
      const parts = [];
      if (n >= 100) { parts.push(ones[Math.floor(n / 100)], "Hundred"); n %= 100; }
      if (n >= 20) { parts.push(tens[Math.floor(n / 10)]); n %= 10; }
      if (n >= 10) parts.push(teens[n - 10]); else if (n) parts.push(ones[n]);
      return parts.join(" ");
    };
    const words = n => {
      if (!n) return "Zero";
      const parts = [];
      for (const [divisor, label] of [[10000000,"Crore"],[100000,"Lakh"],[1000,"Thousand"],[1,""]]) {
        const group = Math.floor(n / divisor);
        n %= divisor;
        if (group) parts.push(`${under(group)} ${label}`.trim());
      }
      return parts.join(" ");
    };
    return `Rupees ${words(rupees)}${paise ? ` and ${words(paise)} Paise` : ""} Only`;
  };
  const dataScope = ({ scope = "all", from = "", to = "" }) => {
    if (scope === "all") return { scope, from: "", to: "" };
    if (scope !== "range") return { error: "Choose all data or an invoice date range." };
    const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
      new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
    if (!validDate(from) || !validDate(to)) return { error: "Enter a valid start and end date." };
    if (from > to) return { error: "The start date must be on or before the end date." };
    return { scope, from, to };
  };
  const validInvoice = body => {
    if (!String(body.customer_name || "").trim()) return "Customer name is required.";
    if (!String(body.customer_address || "").trim()) return "Billing address is required.";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(body.invoice_date || "") || Number.isNaN(Date.parse(`${body.invoice_date}T00:00:00`))) return "Invoice date must be a valid date.";
    if (!Array.isArray(body.items) || body.items.length === 0) return "Add at least one valid invoice item.";
    if (body.items.length > 100) return "An invoice can contain at most 100 items.";
    for (let i = 0; i < body.items.length; i++) {
      const item = body.items[i];
      if (!String(item.description || "").trim()) return `Item ${i + 1} description is required.`;
      const qty = Number(item.quantity), rate = Number(item.rate), discount = Number(item.discount_amount);
      if (!Number.isFinite(qty) || qty <= 0) return `Item ${i + 1} quantity is outside the allowed range.`;
      if (!Number.isFinite(rate) || rate < 0) return `Item ${i + 1} rate is outside the allowed range.`;
      if (!Number.isFinite(discount) || discount < 0) return `Item ${i + 1} discount is outside the allowed range.`;
      if (discount > qty * rate) return `Item ${i + 1} discount cannot exceed its amount.`;
    }
    return "";
  };
  const invoiceDetail = invoice => ({
    ...invoice,
    items: invoice.items.map(item => ({ ...item })),
    activity: invoice.activity.map(event => ({ ...event }))
  });
  const route = async request => {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();
    if (path === "/api/session" && method === "GET") {
      const active = session();
      return jsonResponse(active
        ? { user: { username: "admin", role: "admin" }, csrf_token: active.csrf_token }
        : { user: null });
    }
    if (path === "/api/login" && method === "POST") {
      const body = await readBody(request);
      if (!body || body.username !== "admin" || body.password !== state.password) return errorResponse("Incorrect username or password.", 401);
      const csrf = crypto.randomUUID();
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({ csrf_token: csrf }));
      return jsonResponse({ user: { username: "admin", role: "admin" }, csrf_token: csrf });
    }
    if (path.startsWith("/api/") && !session()) return errorResponse("Please sign in.", 401);
    if (path !== "/api/session" && method !== "GET") {
      const active = session();
      if (!active || active.csrf_token !== request.headers.get("X-CSRF-Token")) {
        return errorResponse("The request could not be verified. Refresh and try again.", 403);
      }
    }
    if (path === "/api/session" && method === "DELETE") {
      sessionStorage.removeItem(SESSION_KEY);
      return jsonResponse({ ok: true });
    }
    if (path === "/api/settings" && method === "GET") return jsonResponse(clone(state.settings));
    if (path === "/api/settings" && method === "PUT") {
      const body = await readBody(request);
      if (!body || !/^[A-Z]{3}$/.test(String(body.prefix || "").toUpperCase())) return errorResponse("Invoice prefix must be exactly three letters.");
      const oldQr = state.settings.qr_data;
      state.settings = {
        ...state.settings,
        business_name: String(body.business_name || "").trim(),
        address: String(body.address || "").trim(),
        tagline: String(body.tagline || "").trim(),
        prefix: String(body.prefix).toUpperCase(),
        payment_terms: String(body.payment_terms || "").trim(),
        account_number: String(body.account_number || "").trim(),
        ifsc: String(body.ifsc || "").trim(),
        qr_data: body.qr_data ?? oldQr
      };
      persist();
      return jsonResponse(clone(state.settings));
    }
    if (path === "/api/password" && method === "POST") {
      const body = await readBody(request);
      if (body.current_password !== state.password) return errorResponse("Current password is incorrect.");
      if (typeof body.new_password !== "string" || body.new_password.length < 8 || body.new_password.length > 128) {
        return errorResponse("New password must be between 8 and 128 characters.");
      }
      state.password = body.new_password;
      persist();
      return jsonResponse({ ok: true, message: "Password updated." });
    }
    if (path === "/api/reset" && method === "POST") {
      const body = await readBody(request);
      if (body.admin_password !== state.password) return errorResponse("Administrator password is incorrect.", 401);
      if (body.confirm !== "DELETE SELECTED DATA") return errorResponse("Deletion confirmation is required.");
      const { scope, from, to, error } = dataScope(body);
      if (error) return errorResponse(error);
      let deleted;
      if (scope === "all") {
        deleted = state.invoices.length;
        const password = state.password;
        state = emptyData();
        state.password = password;
      } else {
        const before = state.invoices.length;
        state.invoices = state.invoices.filter(invoice =>
          invoice.invoice_date < from || invoice.invoice_date > to);
        deleted = before - state.invoices.length;
      }
      persist();
      return jsonResponse({ ok: true, deleted_invoices: deleted,
        message: scope === "all"
          ? "All invoices, customers, products and business settings were cleared. The administrator account remains."
          : `${deleted} invoices in the selected date range were deleted.` });
    }
    if (path === "/api/customers" && method === "GET") return jsonResponse(clone(state.customers));
    if (path === "/api/customers" && method === "POST") {
      const body = await readBody(request);
      if (!String(body.name || "").trim() || !String(body.address || "").trim()) return errorResponse("Customer name and address are required.");
      if (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) return errorResponse("Enter a valid email address.");
      const stamp = new Date().toISOString();
      const row = { id: state.nextCustomerId++, name: body.name.trim(), address: body.address.trim(),
        phone: String(body.phone || "").trim(), email: String(body.email || "").trim(), created_at: stamp, updated_at: stamp };
      state.customers.push(row); persist(); return jsonResponse(clone(row));
    }
    if (path === "/api/products" && method === "GET") return jsonResponse(clone(state.products));
    if (path === "/api/products" && method === "POST") {
      const body = await readBody(request);
      if (!String(body.description || "").trim() || !Number.isFinite(Number(body.default_rate)) || Number(body.default_rate) < 0) return errorResponse("Enter a valid product description and rate.");
      const stamp = new Date().toISOString();
      const row = { id: state.nextProductId++, description: body.description.trim(), hsn_sac: String(body.hsn_sac || "").trim(),
        default_rate: (Math.round(Number(body.default_rate) * 100) / 100).toFixed(2), created_at: stamp, updated_at: stamp };
      state.products.push(row); persist(); return jsonResponse(clone(row));
    }
    if (path === "/api/dashboard" && method === "GET") {
      const issued = state.invoices.filter(invoice => invoice.status === "Issued");
      const sales = issued.reduce((sum, invoice) => sum + Number(invoice.grand_total), 0);
      return jsonResponse({ invoice_count: issued.length, sales: sales.toFixed(2),
        customer_count: state.customers.length, recent: clone(state.invoices.slice(-8).reverse().map(({items, activity, ...row}) => row)) });
    }
    if (path === "/api/invoices" && method === "GET") {
      const search = (url.searchParams.get("search") || "").toLowerCase();
      const from = url.searchParams.get("from") || "";
      const to = url.searchParams.get("to") || "";
      return jsonResponse(clone(state.invoices.slice().reverse().filter(invoice =>
        (!search || invoice.invoice_no.toLowerCase().includes(search) || invoice.customer_name.toLowerCase().includes(search)) &&
        (!from || invoice.invoice_date >= from) && (!to || invoice.invoice_date <= to)
      ).map(({items, activity, ...row}) => row)));
    }
    if (path === "/api/export" && method === "GET") {
      const { scope, from, to, error } = dataScope({
        scope: url.searchParams.get("scope") || "all",
        from: url.searchParams.get("from") || "",
        to: url.searchParams.get("to") || ""
      });
      if (error) return errorResponse(error);
      const invoices = state.invoices.filter(invoice => scope !== "range" ||
        (invoice.invoice_date >= from && invoice.invoice_date <= to));
      const invoiceRows = invoices.map(({items, activity, ...invoice}) => ({...invoice}));
      const items = invoices.flatMap(invoice => invoice.items.map(({id, ...item}) => ({
        invoice_no: invoice.invoice_no, ...item
      })));
      const activity = invoices.flatMap(invoice => (invoice.activity || []).map(event => ({
        invoice_no: invoice.invoice_no, ...event
      })));
      return jsonResponse({
        scope, from, to, invoices: invoiceRows, items, activity,
        customers: clone(state.customers), products: clone(state.products),
        settings: clone(state.settings)
      });
    }
    if (path === "/api/invoices" && method === "POST") {
      const body = await readBody(request);
      const error = validInvoice(body || {});
      if (error) return errorResponse(error);
      const customer = body.customer_id ? state.customers.find(item => item.id === Number(body.customer_id)) : null;
      const totalDiscount = body.items.reduce((sum, item) => sum + Math.round(Number(item.discount_amount) * 100) / 100, 0);
      let gstTotal = 0;
      const items = body.items.map((item, index) => {
        const gross = Math.round(Number(item.quantity) * Number(item.rate) * 100) / 100;
        const discount = Math.round(Number(item.discount_amount) * 100) / 100;
        const net = Math.round((gross - discount) * 100) / 100;
        const gst = Math.round(net * 0.18 * 100) / 100;
        gstTotal += gst;
        return { id: index + 1, line_number: index + 1, description: item.description.trim(), hsn_sac: item.hsn_sac || "",
          quantity: String(item.quantity), rate: Number(item.rate).toFixed(2), discount_percent: "0",
          discount_amount: discount.toFixed(2), gst_percent: "18", gst_amount: gst.toFixed(2),
          gross_amount: gross.toFixed(2), net_amount: net.toFixed(2) };
      });
      const subtotal = items.reduce((sum, item) => sum + Number(item.net_amount), 0);
      gstTotal = Math.round(gstTotal * 100) / 100;
      const grandTotal = Math.round((subtotal + gstTotal) * 100) / 100;
      const sequence = state.settings.next_sequence++;
      const invoice = {
        id: state.nextInvoiceId++, invoice_no: `${state.settings.prefix}${String(sequence).padStart(3, "0")}`,
        sequence, invoice_date: body.invoice_date,
        customer_id: customer?.id || null, customer_name: body.customer_name.trim(),
        customer_address: body.customer_address.trim(), customer_phone: String(body.customer_phone || "").trim() || customer?.phone || "",
        customer_email: customer?.email || "", payment_terms: String(body.payment_terms || "").trim(),
        subtotal: subtotal.toFixed(2), discount_total: totalDiscount.toFixed(2), gst_total: gstTotal.toFixed(2),
        grand_total: grandTotal.toFixed(2), amount_words: amountWords(grandTotal), notes: String(body.notes || "").trim(), status: "Issued",
        created_at: new Date().toISOString(), items,
        activity: [{ event_type: "created", event_time: new Date().toISOString(), metadata: "{}" }]
      };
      state.invoices.push(invoice); persist(); return jsonResponse(invoice, 201);
    }
    if (path.startsWith("/api/invoices/")) {
      const parts = path.split("/").filter(Boolean);
      const invoice = state.invoices.find(row => row.id === Number(parts[2]));
      if (!invoice) return errorResponse("Invoice not found.", 404);
      if (parts.length === 3 && method === "GET") return jsonResponse(invoiceDetail(invoice));
      if (parts.length === 4 && parts[3] === "activity" && method === "POST") {
        const body = await readBody(request);
        if (!["printed", "whatsapp_opened", "email_opened"].includes(body.event_type)) return errorResponse("Unsupported invoice activity.");
        invoice.activity.push({ event_type: body.event_type, event_time: new Date().toISOString(), metadata: JSON.stringify({ channel: body.event_type }) });
        persist(); return jsonResponse({ ok: true });
      }
    }
    if (path === "/api/reports" && method === "GET") {
      const from = url.searchParams.get("from") || "";
      const to = url.searchParams.get("to") || "";
      const invoices = state.invoices.filter(invoice => invoice.status === "Issued" &&
        (!from || invoice.invoice_date >= from) && (!to || invoice.invoice_date <= to))
        .sort((a,b) => b.invoice_date.localeCompare(a.invoice_date) || b.id-a.id);
      return jsonResponse({ count: invoices.length, sales: invoices.reduce((sum, item) => sum + Number(item.grand_total), 0).toFixed(2),
        invoices: invoices.map(({items, activity, ...row}) => row) });
    }
    return errorResponse("Not found.", 404);
  };

  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname.startsWith("/api/")) return route(request).catch(() => errorResponse("Could not save local browser data."));
    return nativeFetch(input, init);
  };
})();
