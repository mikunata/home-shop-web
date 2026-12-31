'use strict';

const state = {
  mode: 'server', // 'server' (Node + data/*.csv) | 'local' (GitHub Pages / browser localStorage + CSV import/export)
  products: [],
  transactions: [],
  cart: new Map(), // product_id -> qty
  posCategory: 'all',
  posSearch: '',
  manageSearch: '',
  manageCategory: 'all',
  historySearch: '',
  historyDate: '',
  historyMethod: 'all',
  paymentMethod: 'cash',
  discountType: 'amount',
  discountValue: 0,
  cashReceived: '',
  pendingConfirm: null,
};

const PAYMENT_LABELS = {
  cash: 'เงินสด',
  transfer: 'โอนเงิน',
  qr: 'QR Code',
};

// --- Browser LocalStorage CSV Fallback (for GitHub Pages static hosting) ---
const LS_KEYS = {
  products: 'home_shop_pos_products_v1',
  productsCsvRaw: 'home_shop_pos_products_csv_raw_v1',
  transactions: 'home_shop_pos_transactions_v1',
  items: 'home_shop_pos_transaction_items_v1',
};

const PRODUCT_HEADERS = ['id', 'sku', 'name', 'category', 'cost', 'price', 'stock', 'unit', 'updated_at'];
const TRANSACTION_HEADERS = [
  'id',
  'receipt_no',
  'created_at',
  'subtotal',
  'discount_type',
  'discount_value',
  'discount_amount',
  'total',
  'payment_method',
  'cash_received',
  'change_amount',
  'item_count',
  'note',
  'status',
];
const TRANSACTION_ITEM_HEADERS = [
  'id',
  'transaction_id',
  'receipt_no',
  'product_id',
  'sku',
  'name',
  'price',
  'qty',
  'line_total',
];

async function loadInitialProductsFromCSV() {
  try {
    const res = await fetch(`./data/products.csv?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('CSV not found');
    const text = await res.text();
    const prevRaw = localStorage.getItem(LS_KEYS.productsCsvRaw);
    const hasLocal = localStorage.getItem(LS_KEYS.products) !== null;

    // Reload from CSV on first load OR whenever the deployed products.csv file has changed
    if (!hasLocal || prevRaw !== text) {
      const rows = parseCSVBrowser(text)
        .filter((row) => String(row.name || '').trim())
        .map((row, idx) => ({
          id: row.id || 'P' + String(idx + 1).padStart(3, '0'),
          sku: String(row.sku || '').trim(),
          name: String(row.name || '').trim(),
          category: String(row.category || 'ทั่วไป').trim() || 'ทั่วไป',
          cost: Number(row.cost) || 0,
          price: Number(row.price) || 0,
          stock: Math.max(0, Math.floor(Number(row.stock) || 0)),
          unit: String(row.unit || 'ชิ้น').trim() || 'ชิ้น',
          updated_at: row.updated_at || new Date().toISOString(),
        }));
      lsWrite(LS_KEYS.products, rows);
      localStorage.setItem(LS_KEYS.productsCsvRaw, text);
    }
  } catch {
    if (localStorage.getItem(LS_KEYS.products) === null) {
      lsWrite(LS_KEYS.products, []);
    }
  }
}

function parseCSVBrowser(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field);
      field = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field);
      field = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.some((c) => c !== '')) rows.push(row);
  }
  if (rows.length === 0) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((values) => {
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = values[idx] !== undefined ? values[idx] : '';
    });
    return obj;
  });
}

function stringifyCSVBrowser(headers, rows) {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [headers.map(esc).join(',')];
  for (const r of rows) {
    lines.push(headers.map((h) => esc(r[h])).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

function downloadCSVFile(filename, headers, rows) {
  const blob = new Blob([stringifyCSVBrowser(headers, rows)], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function lsRead(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function lsWrite(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function lsNextProductId(products) {
  let max = 0;
  for (const p of products) {
    const m = /^P(\d+)$/.exec(p.id || '');
    if (m) max = Math.max(max, Number(m[1]));
  }
  return 'P' + String(max + 1).padStart(3, '0');
}

function lsGenerateReceiptNo(transactions) {
  const now = new Date();
  const prefix = `INV${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-`;
  let maxSeq = 0;
  for (const t of transactions) {
    if (t.receipt_no && t.receipt_no.startsWith(prefix)) {
      const seq = Number(t.receipt_no.slice(prefix.length));
      if (!Number.isNaN(seq)) maxSeq = Math.max(maxSeq, seq);
    }
  }
  return prefix + String(maxSeq + 1).padStart(4, '0');
}

function localApi(url, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const body = options.body ? JSON.parse(options.body) : {};

  if (!localStorage.getItem(LS_KEYS.products)) {
    lsWrite(LS_KEYS.products, []);
  }

  // Products
  if (url === '/api/products' && method === 'GET') {
    return { products: lsRead(LS_KEYS.products, []) };
  }
  if (url === '/api/products' && method === 'POST') {
    const name = String(body.name || '').trim();
    const price = Number(body.price);
    if (!name) throw new Error('กรุณาระบุชื่อสินค้า');
    if (Number.isNaN(price) || price < 0) throw new Error('ราคาขายไม่ถูกต้อง');
    const products = lsRead(LS_KEYS.products, []);
    const sku = String(body.sku || '').trim() || `SKU${Date.now().toString().slice(-6)}`;
    if (products.some((p) => p.sku && p.sku === sku)) {
      throw new Error(`รหัสสินค้า "${sku}" มีอยู่แล้วในระบบ`);
    }
    const product = {
      id: lsNextProductId(products),
      sku,
      name,
      category: String(body.category || 'ทั่วไป').trim() || 'ทั่วไป',
      cost: roundMoney(Math.max(0, Number(body.cost) || 0)),
      price: roundMoney(price),
      stock: Math.max(0, Math.floor(Number(body.stock) || 0)),
      unit: String(body.unit || 'ชิ้น').trim() || 'ชิ้น',
      updated_at: new Date().toISOString(),
    };
    products.push(product);
    lsWrite(LS_KEYS.products, products);
    return { product };
  }
  const prodMatch = /^\/api\/products\/([^/]+)$/.exec(url);
  if (prodMatch && method === 'PUT') {
    const id = decodeURIComponent(prodMatch[1]);
    const products = lsRead(LS_KEYS.products, []);
    const idx = products.findIndex((p) => p.id === id);
    if (idx === -1) throw new Error('ไม่พบสินค้าที่ต้องการแก้ไข');
    const existing = products[idx];
    const name = body.name !== undefined ? String(body.name).trim() : existing.name;
    const sku = body.sku !== undefined ? String(body.sku).trim() : existing.sku;
    const price = body.price !== undefined ? Number(body.price) : existing.price;
    if (!name) throw new Error('กรุณาระบุชื่อสินค้า');
    if (Number.isNaN(price) || price < 0) throw new Error('ราคาขายไม่ถูกต้อง');
    if (sku && products.some((p, i) => i !== idx && p.sku === sku)) {
      throw new Error(`รหัสสินค้า "${sku}" ซ้ำกับสินค้าอื่น`);
    }
    const updated = {
      ...existing,
      sku: sku || existing.sku,
      name,
      category: body.category !== undefined ? (String(body.category).trim() || 'ทั่วไป') : existing.category,
      cost: body.cost !== undefined ? roundMoney(Math.max(0, Number(body.cost) || 0)) : existing.cost,
      price: roundMoney(price),
      stock: body.stock !== undefined ? Math.max(0, Math.floor(Number(body.stock) || 0)) : existing.stock,
      unit: body.unit !== undefined ? (String(body.unit).trim() || 'ชิ้น') : existing.unit,
      updated_at: new Date().toISOString(),
    };
    products[idx] = updated;
    lsWrite(LS_KEYS.products, products);
    return { product: updated };
  }
  if (prodMatch && method === 'DELETE') {
    const id = decodeURIComponent(prodMatch[1]);
    const products = lsRead(LS_KEYS.products, []);
    const idx = products.findIndex((p) => p.id === id);
    if (idx === -1) throw new Error('ไม่พบสินค้าที่ต้องการลบ');
    const [deleted] = products.splice(idx, 1);
    lsWrite(LS_KEYS.products, products);
    return { deleted };
  }
  if (url === '/api/products/import-csv' && method === 'POST') {
    const parsed = parseCSVBrowser(body.csv || '');
    if (parsed.length === 0) throw new Error('ไม่พบข้อมูลสินค้าในไฟล์ CSV');
    const existing = body.mode === 'replace' ? [] : lsRead(LS_KEYS.products, []);
    const now = new Date().toISOString();
    let added = 0;
    let updated = 0;
    for (const row of parsed) {
      const name = String(row.name || '').trim();
      if (!name) continue;
      const sku = String(row.sku || '').trim();
      const matchIdx = existing.findIndex((p) => (row.id && p.id === row.id) || (sku && p.sku === sku));
      const payload = {
        sku,
        name,
        category: String(row.category || 'ทั่วไป').trim() || 'ทั่วไป',
        cost: roundMoney(Math.max(0, Number(row.cost) || 0)),
        price: roundMoney(Math.max(0, Number(row.price) || 0)),
        stock: Math.max(0, Math.floor(Number(row.stock) || 0)),
        unit: String(row.unit || 'ชิ้น').trim() || 'ชิ้น',
        updated_at: now,
      };
      if (matchIdx !== -1) {
        existing[matchIdx] = { ...existing[matchIdx], ...payload, sku: sku || existing[matchIdx].sku };
        updated++;
      } else {
        existing.push({
          id: row.id && !existing.some((p) => p.id === row.id) ? row.id : lsNextProductId(existing),
          ...payload,
          sku: sku || `SKU${Date.now().toString().slice(-5)}${added}`,
        });
        added++;
      }
    }
    lsWrite(LS_KEYS.products, existing);
    return { added, updated, total: existing.length, products: existing };
  }

  // Transactions
  if (url === '/api/transactions' && method === 'GET') {
    const transactions = lsRead(LS_KEYS.transactions, []);
    const items = lsRead(LS_KEYS.items, []);
    const byTx = new Map();
    for (const item of items) {
      if (!byTx.has(item.transaction_id)) byTx.set(item.transaction_id, []);
      byTx.get(item.transaction_id).push(item);
    }
    const enriched = transactions
      .map((t) => ({ ...t, items: byTx.get(t.id) || [] }))
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
    return { transactions: enriched };
  }
  if (url === '/api/checkout' && method === 'POST') {
    const cartItems = Array.isArray(body.items) ? body.items : [];
    if (cartItems.length === 0) throw new Error('ไม่มีสินค้าในตะกร้า');
    const products = lsRead(LS_KEYS.products, []);
    const pMap = new Map(products.map((p) => [p.id, p]));
    const normalized = [];
    let subtotal = 0;
    let totalQty = 0;
    for (const entry of cartItems) {
      const qty = Math.floor(Number(entry.qty));
      const product = pMap.get(entry.product_id);
      if (!product) throw new Error('ไม่พบสินค้า');
      if (qty <= 0) throw new Error('จำนวนสินค้าต้องมากกว่า 0');
      if (product.stock < qty) throw new Error(`สินค้า "${product.name}" มีสต็อกไม่เพียงพอ`);
      const lineTotal = roundMoney(product.price * qty);
      subtotal = roundMoney(subtotal + lineTotal);
      totalQty += qty;
      normalized.push({ product, qty, lineTotal });
    }
    const discountType = body.discount_type === 'percent' ? 'percent' : 'amount';
    const discountValue = Math.max(0, Number(body.discount_value) || 0);
    const discountAmount =
      discountType === 'percent'
        ? roundMoney((subtotal * Math.min(100, discountValue)) / 100)
        : roundMoney(Math.min(subtotal, discountValue));
    const total = roundMoney(Math.max(0, subtotal - discountAmount));
    const paymentMethod = ['cash', 'transfer', 'qr'].includes(body.payment_method) ? body.payment_method : 'cash';
    let cashReceived = total;
    let changeAmount = 0;
    if (paymentMethod === 'cash') {
      cashReceived = roundMoney(Number(body.cash_received));
      if (Number.isNaN(cashReceived) || cashReceived < total) throw new Error('จำนวนเงินที่รับน้อยกว่ายอดสุทธิ');
      changeAmount = roundMoney(cashReceived - total);
    }
    const now = new Date().toISOString();
    const transactions = lsRead(LS_KEYS.transactions, []);
    const txId = 'TX-' + Math.random().toString(36).slice(2, 10).toUpperCase();
    const receiptNo = lsGenerateReceiptNo(transactions);
    const tx = {
      id: txId,
      receipt_no: receiptNo,
      created_at: now,
      subtotal,
      discount_type: discountType,
      discount_value: discountValue,
      discount_amount: discountAmount,
      total,
      payment_method: paymentMethod,
      cash_received: cashReceived,
      change_amount: changeAmount,
      item_count: totalQty,
      note: String(body.note || '').trim(),
      status: 'completed',
    };
    const txItems = lsRead(LS_KEYS.items, []);
    const newItems = normalized.map(({ product, qty, lineTotal }, idx) => ({
      id: `${txId}-${idx + 1}`,
      transaction_id: txId,
      receipt_no: receiptNo,
      product_id: product.id,
      sku: product.sku,
      name: product.name,
      price: product.price,
      qty,
      line_total: lineTotal,
    }));
    for (const { product, qty } of normalized) {
      product.stock = Math.max(0, product.stock - qty);
      product.updated_at = now;
    }
    lsWrite(LS_KEYS.products, products);
    transactions.push(tx);
    lsWrite(LS_KEYS.transactions, transactions);
    txItems.push(...newItems);
    lsWrite(LS_KEYS.items, txItems);
    return { transaction: { ...tx, items: newItems }, products };
  }
  const voidMatch = /^\/api\/transactions\/([^/]+)\/void$/.exec(url);
  if (voidMatch && method === 'POST') {
    const txId = decodeURIComponent(voidMatch[1]);
    const transactions = lsRead(LS_KEYS.transactions, []);
    const tx = transactions.find((t) => t.id === txId);
    if (!tx) throw new Error('ไม่พบบิลนี้');
    if (tx.status === 'voided') throw new Error('บิลนี้ถูกยกเลิกไปแล้ว');
    tx.status = 'voided';
    lsWrite(LS_KEYS.transactions, transactions);
    const items = lsRead(LS_KEYS.items, []).filter((i) => i.transaction_id === txId);
    const products = lsRead(LS_KEYS.products, []);
    const now = new Date().toISOString();
    for (const item of items) {
      const p = products.find((x) => x.id === item.product_id);
      if (p) {
        p.stock += item.qty;
        p.updated_at = now;
      }
    }
    lsWrite(LS_KEYS.products, products);
    return { transaction: { ...tx, items }, products };
  }

  throw new Error('ไม่พบคำสั่ง API ที่ร้องขอ');
}

function updateModeBadge() {
  const pill = document.getElementById('sync-status-pill');
  const text = document.getElementById('sync-status-text');
  if (!pill || !text) return;
  if (state.mode === 'local') {
    text.textContent = 'Browser CSV';
    pill.title = 'โหมด Static (GitHub Pages): ข้อมูลเก็บในเบราว์เซอร์ สามารถนำเข้า/ส่งออกไฟล์ CSV ได้ตลอดเวลา';
  } else {
    text.textContent = 'CSV Sync';
    pill.title = 'ข้อมูลทั้งหมดถูกบันทึกลงไฟล์ .csv ในโฟลเดอร์ data/';
  }
}

// --- Helpers ---
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMoney(num) {
  const n = Number(num) || 0;
  return '฿' + n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatDateTime(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('th-TH', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getLocalDateKey(iso) {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function roundMoney(num) {
  return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3200);
}

async function api(url, options = {}) {
  if (state.mode === 'local') {
    return localApi(url, options);
  }
  const fetchUrl = url.startsWith('/api/') ? `.${url}` : url;
  const res = await fetch(fetchUrl, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error('NO_API_BACKEND');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `เกิดข้อผิดพลาด (${res.status})`);
  }
  return data;
}

function getCategories() {
  const set = new Set();
  for (const p of state.products) {
    if (p.category) set.add(p.category);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'th'));
}

function openModal(id) {
  const dlg = document.getElementById(id);
  if (dlg && !dlg.open) dlg.showModal();
}

function closeModal(id) {
  const dlg = document.getElementById(id);
  if (dlg && dlg.open) dlg.close();
}

function askConfirm(title, message, onConfirm, okLabel = 'ยืนยัน') {
  document.getElementById('confirm-title').textContent = title;
  document.getElementById('confirm-message').textContent = message;
  document.getElementById('confirm-ok-btn').textContent = okLabel;
  state.pendingConfirm = onConfirm;
  openModal('confirm-modal');
}

// --- Data Loading ---
async function loadProducts() {
  const data = await api('/api/products');
  state.products = data.products || [];
  // Drop cart entries for deleted products or clamp to stock
  for (const [pid, qty] of state.cart.entries()) {
    const p = state.products.find((item) => item.id === pid);
    if (!p || p.stock <= 0) {
      state.cart.delete(pid);
    } else if (qty > p.stock) {
      state.cart.set(pid, p.stock);
    }
  }
  renderAllProductsUI();
}

async function loadTransactions() {
  const data = await api('/api/transactions');
  state.transactions = data.transactions || [];
  renderHistory();
}

function renderAllProductsUI() {
  document.getElementById('nav-product-count').textContent = state.products.length;
  renderCategoryControls();
  renderPosGrid();
  renderCart();
  renderManageTable();
}

// --- Categories ---
function renderCategoryControls() {
  const cats = getCategories();

  // POS chips
  const chipsEl = document.getElementById('pos-categories');
  const allChip = `<button type="button" class="chip ${state.posCategory === 'all' ? 'active' : ''}" data-cat="all">ทั้งหมด (${state.products.length})</button>`;
  const catChips = cats
    .map((c) => {
      const count = state.products.filter((p) => p.category === c).length;
      const active = state.posCategory === c ? 'active' : '';
      return `<button type="button" class="chip ${active}" data-cat="${escapeHtml(c)}">${escapeHtml(c)} (${count})</button>`;
    })
    .join('');
  chipsEl.innerHTML = allChip + catChips;

  // Manage filter select
  const sel = document.getElementById('manage-category-filter');
  const prev = state.manageCategory;
  sel.innerHTML =
    `<option value="all">ทุกหมวดหมู่</option>` +
    cats.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  sel.value = cats.includes(prev) ? prev : 'all';
  state.manageCategory = sel.value;

  // Datalist suggestions
  const dl = document.getElementById('category-suggestions');
  dl.innerHTML = cats.map((c) => `<option value="${escapeHtml(c)}"></option>`).join('');
}

// --- POS View ---
function getCartTotals() {
  let subtotal = 0;
  let itemCount = 0;
  const rows = [];
  for (const [pid, qty] of state.cart.entries()) {
    const product = state.products.find((p) => p.id === pid);
    if (!product) continue;
    const lineTotal = roundMoney(product.price * qty);
    subtotal = roundMoney(subtotal + lineTotal);
    itemCount += qty;
    rows.push({ product, qty, lineTotal });
  }

  let discountAmount = 0;
  const dv = Math.max(0, Number(state.discountValue) || 0);
  if (state.discountType === 'percent') {
    discountAmount = roundMoney((subtotal * Math.min(100, dv)) / 100);
  } else {
    discountAmount = roundMoney(Math.min(subtotal, dv));
  }
  const total = roundMoney(Math.max(0, subtotal - discountAmount));
  return { rows, itemCount, subtotal, discountAmount, total };
}

function renderPosGrid() {
  const grid = document.getElementById('pos-product-grid');
  const q = state.posSearch.trim().toLowerCase();

  const filtered = state.products.filter((p) => {
    const matchCat = state.posCategory === 'all' || p.category === state.posCategory;
    const matchQ =
      !q ||
      p.name.toLowerCase().includes(q) ||
      p.sku.toLowerCase().includes(q) ||
      p.id.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q);
    return matchCat && matchQ;
  });

  if (filtered.length === 0) {
    grid.innerHTML = `<div class="panel" style="grid-column: 1/-1; padding: 40px; text-align: center; color: var(--text-muted);">ไม่พบสินค้าที่ค้นหา</div>`;
    return;
  }

  grid.innerHTML = filtered
    .map((p) => {
      const inCartQty = state.cart.get(p.id) || 0;
      const isOut = p.stock <= 0;
      const stockClass = isOut ? 'out' : p.stock <= 5 ? 'low' : '';
      const stockText = isOut ? 'สินค้าหมด' : `เหลือ ${p.stock} ${escapeHtml(p.unit)}`;
      return `
        <button type="button" class="product-card ${inCartQty > 0 ? 'in-cart' : ''}" data-add-id="${escapeHtml(p.id)}" ${isOut ? 'disabled' : ''}>
          <div class="pc-top">
            <span class="pc-cat">${escapeHtml(p.category)}</span>
            ${inCartQty > 0 ? `<span class="pc-qty-badge num">${inCartQty}</span>` : ''}
          </div>
          <div class="pc-name">${escapeHtml(p.name)}</div>
          <div class="pc-sku">${escapeHtml(p.sku)}</div>
          <div class="pc-bottom">
            <span class="pc-price num">${formatMoney(p.price)}</span>
            <span class="pc-stock ${stockClass}">${stockText}</span>
          </div>
        </button>
      `;
    })
    .join('');
}

function addToCart(productId, delta = 1) {
  const product = state.products.find((p) => p.id === productId);
  if (!product) return;
  const current = state.cart.get(productId) || 0;
  const next = current + delta;
  if (next > product.stock) {
    showToast(`"${product.name}" มีสต็อกคงเหลือ ${product.stock} ${product.unit}`, 'error');
    return;
  }
  if (next <= 0) {
    state.cart.delete(productId);
  } else {
    state.cart.set(productId, next);
  }
  renderPosGrid();
  renderCart();
}

function renderCart() {
  const { rows, itemCount, subtotal, discountAmount, total } = getCartTotals();

  document.getElementById('cart-item-summary').textContent = `${rows.length} รายการ (${itemCount} ชิ้น)`;
  const listEl = document.getElementById('cart-items');

  if (rows.length === 0) {
    listEl.innerHTML = `<div class="cart-empty">ยังไม่มีสินค้าในตะกร้า<br><span class="small">คลิกที่สินค้าด้านซ้ายเพื่อเริ่มคิดเงิน</span></div>`;
  } else {
    listEl.innerHTML = rows
      .map(
        ({ product, qty, lineTotal }) => `
        <div class="cart-item">
          <div>
            <div class="ci-name">${escapeHtml(product.name)}</div>
            <div class="ci-price num">${formatMoney(product.price)} / ${escapeHtml(product.unit)}</div>
          </div>
          <div class="ci-total num">${formatMoney(lineTotal)}</div>
          <div class="ci-controls">
            <div class="qty-stepper">
              <button type="button" data-qty-dec="${escapeHtml(product.id)}" aria-label="ลดจำนวน">-</button>
              <input type="number" class="num" min="1" max="${product.stock}" value="${qty}" data-qty-input="${escapeHtml(product.id)}" aria-label="จำนวนสินค้า" />
              <button type="button" data-qty-inc="${escapeHtml(product.id)}" aria-label="เพิ่มจำนวน">+</button>
            </div>
            <button type="button" class="btn-link danger" data-remove-cart="${escapeHtml(product.id)}">ลบ</button>
          </div>
        </div>
      `
      )
      .join('');
  }

  document.getElementById('cart-subtotal').textContent = formatMoney(subtotal);
  const discRow = document.getElementById('cart-discount-row');
  discRow.hidden = discountAmount <= 0;
  document.getElementById('cart-discount').textContent = `-${formatMoney(discountAmount)}`;
  document.getElementById('cart-total').textContent = formatMoney(total);
  document.getElementById('checkout-btn-total').textContent = formatMoney(total);

  // Payment method cash box
  const cashBox = document.getElementById('cash-box');
  cashBox.hidden = state.paymentMethod !== 'cash';

  const changeDisplay = document.getElementById('change-display');
  const changeEl = document.getElementById('cash-change');
  let canCheckout = rows.length > 0;

  if (state.paymentMethod === 'cash') {
    const received = state.cashReceived === '' ? NaN : Number(state.cashReceived);
    if (rows.length === 0 || Number.isNaN(received)) {
      changeEl.textContent = '฿0.00';
      changeDisplay.className = 'change-row';
      if (state.cashReceived === '') canCheckout = false;
    } else {
      const diff = roundMoney(received - total);
      changeEl.textContent = formatMoney(diff);
      if (diff < 0) {
        changeDisplay.className = 'change-row negative';
        canCheckout = false;
      } else {
        changeDisplay.className = 'change-row positive';
      }
    }
  }

  document.getElementById('checkout-btn').disabled = !canCheckout;
}

async function handleCheckout() {
  const { rows, total } = getCartTotals();
  if (rows.length === 0) return;

  const payload = {
    items: rows.map((r) => ({ product_id: r.product.id, qty: r.qty })),
    discount_type: state.discountType,
    discount_value: Number(state.discountValue) || 0,
    payment_method: state.paymentMethod,
    cash_received: state.paymentMethod === 'cash' ? Number(state.cashReceived) : total,
    note: document.getElementById('order-note').value.trim(),
  };

  const btn = document.getElementById('checkout-btn');
  btn.disabled = true;

  try {
    const data = await api('/api/checkout', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    state.products = data.products;
    state.cart.clear();
    state.discountValue = 0;
    state.cashReceived = '';
    document.getElementById('discount-value').value = '0';
    document.getElementById('cash-received').value = '';
    document.getElementById('order-note').value = '';

    renderAllProductsUI();
    await loadTransactions();
    showToast(`บันทึกการขายสำเร็จ (${data.transaction.receipt_no})`, 'success');
    showReceipt(data.transaction);
  } catch (err) {
    showToast(err.message, 'error');
    btn.disabled = false;
  }
}

// --- Receipt Modal ---
function showReceipt(tx) {
  const itemsHtml = (tx.items || [])
    .map(
      (i) => `
      <tr>
        <td>
          <div>${escapeHtml(i.name)}</div>
          <div class="small muted num">${i.qty} x ${formatMoney(i.price)}</div>
        </td>
        <td class="num" style="text-align:right; white-space:nowrap;">${formatMoney(i.line_total)}</td>
      </tr>
    `
    )
    .join('');

  const voidBanner = tx.status === 'voided' ? `<div class="receipt-void-banner">บิลนี้ถูกยกเลิกแล้ว (VOIDED)</div>` : '';

  document.getElementById('receipt-content').innerHTML = `
    <div class="receipt">
      ${voidBanner}
      <div class="receipt-head">
        <h4>Home Shop POS</h4>
        <div class="small muted">ใบเสร็จรับเงินอย่างย่อ</div>
      </div>
      <div class="receipt-meta"><span>เลขที่บิล</span><span class="num">${escapeHtml(tx.receipt_no)}</span></div>
      <div class="receipt-meta"><span>วันที่</span><span>${escapeHtml(formatDateTime(tx.created_at))}</span></div>
      <div class="receipt-meta"><span>ชำระโดย</span><span>${escapeHtml(PAYMENT_LABELS[tx.payment_method] || tx.payment_method)}</span></div>
      <table class="receipt-items">
        <tbody>${itemsHtml}</tbody>
      </table>
      <div class="receipt-totals">
        <div class="r-row"><span>รวม (${tx.item_count} ชิ้น)</span><span class="num">${formatMoney(tx.subtotal)}</span></div>
        ${tx.discount_amount > 0 ? `<div class="r-row" style="color:var(--danger);"><span>ส่วนลด</span><span class="num">-${formatMoney(tx.discount_amount)}</span></div>` : ''}
        <div class="r-row r-total"><span>ยอดสุทธิ</span><span class="num">${formatMoney(tx.total)}</span></div>
        ${
          tx.payment_method === 'cash'
            ? `<div class="r-row"><span>รับเงิน</span><span class="num">${formatMoney(tx.cash_received)}</span></div>
               <div class="r-row"><span>เงินทอน</span><span class="num">${formatMoney(tx.change_amount)}</span></div>`
            : ''
        }
      </div>
      ${tx.note ? `<div class="small muted" style="margin-top:8px;">หมายเหตุ: ${escapeHtml(tx.note)}</div>` : ''}
      <div class="receipt-foot">ขอบคุณที่อุดหนุนครับ/ค่ะ 🙏</div>
    </div>
  `;
  openModal('receipt-modal');
}

// --- Products Management View ---
function renderManageTable() {
  const tbody = document.getElementById('manage-products-tbody');
  const q = state.manageSearch.trim().toLowerCase();

  const filtered = state.products.filter((p) => {
    const matchCat = state.manageCategory === 'all' || p.category === state.manageCategory;
    const matchQ =
      !q ||
      p.name.toLowerCase().includes(q) ||
      p.sku.toLowerCase().includes(q) ||
      p.id.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q);
    return matchCat && matchQ;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="empty-row">ยังไม่มีรายการสินค้าที่ตรงกับเงื่อนไข</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map((p) => {
      const stockClass = p.stock <= 0 ? 'badge-danger' : p.stock <= 5 ? 'badge-warning' : 'badge-neutral';
      return `
        <tr>
          <td>
            <div style="font-weight:600;" class="num">${escapeHtml(p.sku)}</div>
            <div class="small muted">${escapeHtml(p.id)}</div>
          </td>
          <td style="font-weight:600;">${escapeHtml(p.name)}</td>
          <td><span class="badge badge-neutral">${escapeHtml(p.category)}</span></td>
          <td class="num-col">${formatMoney(p.cost)}</td>
          <td class="num-col" style="font-weight:700; color:var(--primary);">${formatMoney(p.price)}</td>
          <td class="center-col">
            <div class="stock-inline">
              <button type="button" class="stock-btn" data-stock-dec="${escapeHtml(p.id)}" aria-label="ลดสต็อก">-</button>
              <span class="badge ${stockClass} num" style="min-width:36px;">${p.stock}</span>
              <button type="button" class="stock-btn" data-stock-inc="${escapeHtml(p.id)}" aria-label="เพิ่มสต็อก">+</button>
            </div>
          </td>
          <td>${escapeHtml(p.unit)}</td>
          <td class="actions-col">
            <button type="button" class="btn btn-secondary btn-sm" data-edit-product="${escapeHtml(p.id)}">แก้ไข</button>
            <button type="button" class="btn-link danger" data-delete-product="${escapeHtml(p.id)}">ลบ</button>
          </td>
        </tr>
      `;
    })
    .join('');
}

function openProductModal(product = null) {
  const isEdit = Boolean(product);
  document.getElementById('product-modal-title').textContent = isEdit ? 'แก้ไขสินค้า' : 'เพิ่มสินค้าใหม่';
  document.getElementById('pf-id').value = isEdit ? product.id : '';
  document.getElementById('pf-name').value = isEdit ? product.name : '';
  document.getElementById('pf-sku').value = isEdit ? product.sku : '';
  document.getElementById('pf-category').value = isEdit ? product.category : '';
  document.getElementById('pf-cost').value = isEdit ? product.cost : 0;
  document.getElementById('pf-price').value = isEdit ? product.price : '';
  document.getElementById('pf-stock').value = isEdit ? product.stock : 0;
  document.getElementById('pf-unit').value = isEdit ? product.unit : 'ชิ้น';
  openModal('product-modal');
  setTimeout(() => document.getElementById('pf-name').focus(), 50);
}

async function handleSaveProduct(e) {
  e.preventDefault();
  const id = document.getElementById('pf-id').value.trim();
  const payload = {
    name: document.getElementById('pf-name').value.trim(),
    sku: document.getElementById('pf-sku').value.trim(),
    category: document.getElementById('pf-category').value.trim() || 'ทั่วไป',
    cost: Number(document.getElementById('pf-cost').value) || 0,
    price: Number(document.getElementById('pf-price').value),
    stock: Math.floor(Number(document.getElementById('pf-stock').value) || 0),
    unit: document.getElementById('pf-unit').value.trim() || 'ชิ้น',
  };

  try {
    if (id) {
      await api(`/api/products/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      showToast('แก้ไขข้อมูลสินค้าเรียบร้อย', 'success');
    } else {
      await api('/api/products', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showToast('เพิ่มสินค้าใหม่เรียบร้อย', 'success');
    }
    closeModal('product-modal');
    await loadProducts();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function adjustStock(productId, delta) {
  const product = state.products.find((p) => p.id === productId);
  if (!product) return;
  const newStock = Math.max(0, product.stock + delta);
  if (newStock === product.stock) return;
  try {
    await api(`/api/products/${encodeURIComponent(productId)}`, {
      method: 'PUT',
      body: JSON.stringify({ stock: newStock }),
    });
    await loadProducts();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function deleteProduct(productId) {
  const product = state.products.find((p) => p.id === productId);
  if (!product) return;
  askConfirm(
    'ยืนยันการลบสินค้า',
    `ต้องการลบสินค้า "${product.name}" ออกจากฐานข้อมูลหรือไม่?`,
    async () => {
      try {
        await api(`/api/products/${encodeURIComponent(productId)}`, { method: 'DELETE' });
        showToast(`ลบ "${product.name}" แล้ว`, 'success');
        await loadProducts();
      } catch (err) {
        showToast(err.message, 'error');
      }
    },
    'ลบสินค้า'
  );
}

async function handleImportCSV(e) {
  e.preventDefault();
  const fileInput = document.getElementById('import-file');
  const file = fileInput.files && fileInput.files[0];
  if (!file) return;

  try {
    const csvText = await file.text();
    const mode = document.getElementById('import-mode').value;
    const data = await api('/api/products/import-csv', {
      method: 'POST',
      body: JSON.stringify({ csv: csvText, mode }),
    });
    closeModal('import-modal');
    fileInput.value = '';
    showToast(`นำเข้าสำเร็จ: เพิ่ม ${data.added} รายการ, อัปเดต ${data.updated} รายการ`, 'success');
    await loadProducts();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// --- Transaction History View ---
function renderHistory() {
  const todayKey = getLocalDateKey();
  let todaySales = 0;
  let todayBills = 0;
  let todayItems = 0;
  let totalSales = 0;

  for (const t of state.transactions) {
    if (t.status === 'voided') continue;
    totalSales = roundMoney(totalSales + t.total);
    if (getLocalDateKey(t.created_at) === todayKey) {
      todaySales = roundMoney(todaySales + t.total);
      todayBills += 1;
      todayItems += t.item_count;
    }
  }

  document.getElementById('kpi-today-sales').textContent = formatMoney(todaySales);
  document.getElementById('kpi-today-bills').textContent = todayBills.toLocaleString('th-TH');
  document.getElementById('kpi-today-items').textContent = `${todayItems.toLocaleString('th-TH')} ชิ้น`;
  document.getElementById('kpi-total-sales').textContent = formatMoney(totalSales);

  const q = state.historySearch.trim().toLowerCase();
  const filtered = state.transactions.filter((t) => {
    const matchMethod = state.historyMethod === 'all' || t.payment_method === state.historyMethod;
    const matchDate = !state.historyDate || getLocalDateKey(t.created_at) === state.historyDate;
    const matchQ =
      !q ||
      t.receipt_no.toLowerCase().includes(q) ||
      (t.note || '').toLowerCase().includes(q) ||
      (t.items || []).some((i) => i.name.toLowerCase().includes(q));
    return matchMethod && matchDate && matchQ;
  });

  const tbody = document.getElementById('history-tbody');
  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="empty-row">ยังไม่มีประวัติการขายที่ตรงกับเงื่อนไข</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map((t) => {
      const isVoided = t.status === 'voided';
      const statusBadge = isVoided
        ? `<span class="badge badge-danger">ยกเลิกแล้ว</span>`
        : `<span class="badge badge-success">สำเร็จ</span>`;
      return `
        <tr style="${isVoided ? 'opacity:0.65;' : ''}">
          <td style="font-weight:600;" class="num">${escapeHtml(t.receipt_no)}</td>
          <td>${escapeHtml(formatDateTime(t.created_at))}</td>
          <td class="center-col num">${t.item_count}</td>
          <td>${escapeHtml(PAYMENT_LABELS[t.payment_method] || t.payment_method)}</td>
          <td class="num-col">${t.discount_amount > 0 ? '-' + formatMoney(t.discount_amount) : '-'}</td>
          <td class="num-col" style="font-weight:700;">${formatMoney(t.total)}</td>
          <td class="center-col">${statusBadge}</td>
          <td class="actions-col">
            <button type="button" class="btn btn-secondary btn-sm" data-view-tx="${escapeHtml(t.id)}">ใบเสร็จ</button>
            ${
              !isVoided
                ? `<button type="button" class="btn-link danger" data-void-tx="${escapeHtml(t.id)}">ยกเลิกบิล</button>`
                : ''
            }
          </td>
        </tr>
      `;
    })
    .join('');
}

function voidTransaction(txId) {
  const tx = state.transactions.find((t) => t.id === txId);
  if (!tx) return;
  askConfirm(
    'ยืนยันการยกเลิกบิล',
    `ต้องการยกเลิกบิล ${tx.receipt_no} ยอด ${formatMoney(tx.total)} และคืนสต็อกสินค้ากลับเข้าคลังหรือไม่?`,
    async () => {
      try {
        await api(`/api/transactions/${encodeURIComponent(txId)}/void`, { method: 'POST' });
        showToast(`ยกเลิกบิล ${tx.receipt_no} และคืนสต็อกแล้ว`, 'success');
        await Promise.all([loadProducts(), loadTransactions()]);
      } catch (err) {
        showToast(err.message, 'error');
      }
    },
    'ยกเลิกบิล'
  );
}

// --- Event Binding ---
function bindEvents() {
  // Navigation tabs
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      document.querySelectorAll('.nav-tab').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${target}`));
      if (target === 'history') loadTransactions().catch(() => {});
    });
  });

  // Intercept CSV export links in browser/static mode (GitHub Pages)
  document.querySelectorAll('[data-export-csv]').forEach((link) => {
    link.addEventListener('click', (e) => {
      if (state.mode !== 'local') return;
      e.preventDefault();
      const table = link.dataset.exportCsv;
      if (table === 'products') {
        downloadCSVFile('products.csv', PRODUCT_HEADERS, lsRead(LS_KEYS.products, []));
      } else if (table === 'transactions') {
        downloadCSVFile('transactions.csv', TRANSACTION_HEADERS, lsRead(LS_KEYS.transactions, []));
      } else if (table === 'transaction_items') {
        downloadCSVFile('transaction_items.csv', TRANSACTION_ITEM_HEADERS, lsRead(LS_KEYS.items, []));
      }
    });
  });

  // Close modal buttons
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });

  // Confirm modal
  document.getElementById('confirm-ok-btn').addEventListener('click', async () => {
    const fn = state.pendingConfirm;
    state.pendingConfirm = null;
    closeModal('confirm-modal');
    if (fn) await fn();
  });

  // POS search (Enter adds exact SKU/ID match)
  const posSearch = document.getElementById('pos-search');
  posSearch.addEventListener('input', (e) => {
    state.posSearch = e.target.value;
    renderPosGrid();
  });
  posSearch.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const q = state.posSearch.trim().toLowerCase();
    if (!q) return;
    const exact = state.products.find((p) => p.sku.toLowerCase() === q || p.id.toLowerCase() === q);
    if (exact && exact.stock > 0) {
      e.preventDefault();
      addToCart(exact.id, 1);
      state.posSearch = '';
      posSearch.value = '';
      renderPosGrid();
      showToast(`เพิ่ม "${exact.name}" ลงตะกร้าแล้ว`, 'success');
    }
  });

  // POS categories
  document.getElementById('pos-categories').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-cat]');
    if (!chip) return;
    state.posCategory = chip.dataset.cat;
    renderCategoryControls();
    renderPosGrid();
  });

  // POS product grid
  document.getElementById('pos-product-grid').addEventListener('click', (e) => {
    const card = e.target.closest('[data-add-id]');
    if (!card || card.disabled) return;
    addToCart(card.dataset.addId, 1);
  });

  // Quick add from POS
  document.getElementById('pos-quick-add-btn').addEventListener('click', () => openProductModal(null));

  // Cart interactions
  const cartItemsEl = document.getElementById('cart-items');
  cartItemsEl.addEventListener('click', (e) => {
    const inc = e.target.closest('[data-qty-inc]');
    const dec = e.target.closest('[data-qty-dec]');
    const rem = e.target.closest('[data-remove-cart]');
    if (inc) addToCart(inc.dataset.qtyInc, 1);
    if (dec) addToCart(dec.dataset.qtyDec, -1);
    if (rem) {
      state.cart.delete(rem.dataset.removeCart);
      renderPosGrid();
      renderCart();
    }
  });
  cartItemsEl.addEventListener('change', (e) => {
    const input = e.target.closest('[data-qty-input]');
    if (!input) return;
    const pid = input.dataset.qtyInput;
    const product = state.products.find((p) => p.id === pid);
    if (!product) return;
    const val = Math.floor(Number(input.value) || 0);
    if (val <= 0) {
      state.cart.delete(pid);
    } else if (val > product.stock) {
      state.cart.set(pid, product.stock);
      showToast(`"${product.name}" คงเหลือ ${product.stock} ${product.unit}`, 'error');
    } else {
      state.cart.set(pid, val);
    }
    renderPosGrid();
    renderCart();
  });

  document.getElementById('cart-clear-btn').addEventListener('click', () => {
    if (state.cart.size === 0) return;
    state.cart.clear();
    renderPosGrid();
    renderCart();
  });

  document.getElementById('discount-value').addEventListener('input', (e) => {
    state.discountValue = Math.max(0, Number(e.target.value) || 0);
    renderCart();
  });
  document.getElementById('discount-type').addEventListener('change', (e) => {
    state.discountType = e.target.value;
    renderCart();
  });

  document.querySelectorAll('.pay-method').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.paymentMethod = btn.dataset.method;
      document.querySelectorAll('.pay-method').forEach((b) => b.classList.toggle('active', b === btn));
      renderCart();
    });
  });

  document.getElementById('cash-received').addEventListener('input', (e) => {
    state.cashReceived = e.target.value;
    renderCart();
  });

  document.querySelectorAll('.quick-cash [data-cash]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const { total } = getCartTotals();
      const val = btn.dataset.cash === 'exact' ? total : Number(btn.dataset.cash);
      state.cashReceived = String(val);
      document.getElementById('cash-received').value = state.cashReceived;
      renderCart();
    });
  });

  document.getElementById('checkout-btn').addEventListener('click', handleCheckout);
  document.getElementById('print-receipt-btn').addEventListener('click', () => window.print());

  // Products management
  document.getElementById('open-add-product-btn').addEventListener('click', () => openProductModal(null));
  document.getElementById('open-import-btn').addEventListener('click', () => openModal('import-modal'));
  document.getElementById('product-form').addEventListener('submit', handleSaveProduct);
  document.getElementById('import-form').addEventListener('submit', handleImportCSV);

  document.getElementById('manage-search').addEventListener('input', (e) => {
    state.manageSearch = e.target.value;
    renderManageTable();
  });
  document.getElementById('manage-category-filter').addEventListener('change', (e) => {
    state.manageCategory = e.target.value;
    renderManageTable();
  });

  document.getElementById('manage-products-tbody').addEventListener('click', (e) => {
    const editBtn = e.target.closest('[data-edit-product]');
    const delBtn = e.target.closest('[data-delete-product]');
    const incBtn = e.target.closest('[data-stock-inc]');
    const decBtn = e.target.closest('[data-stock-dec]');
    if (editBtn) {
      const p = state.products.find((item) => item.id === editBtn.dataset.editProduct);
      if (p) openProductModal(p);
    }
    if (delBtn) deleteProduct(delBtn.dataset.deleteProduct);
    if (incBtn) adjustStock(incBtn.dataset.stockInc, 1);
    if (decBtn) adjustStock(decBtn.dataset.stockDec, -1);
  });

  // History
  document.getElementById('history-search').addEventListener('input', (e) => {
    state.historySearch = e.target.value;
    renderHistory();
  });
  document.getElementById('history-date').addEventListener('change', (e) => {
    state.historyDate = e.target.value;
    renderHistory();
  });
  document.getElementById('history-method').addEventListener('change', (e) => {
    state.historyMethod = e.target.value;
    renderHistory();
  });
  document.getElementById('history-reset-filter').addEventListener('click', () => {
    state.historySearch = '';
    state.historyDate = '';
    state.historyMethod = 'all';
    document.getElementById('history-search').value = '';
    document.getElementById('history-date').value = '';
    document.getElementById('history-method').value = 'all';
    renderHistory();
  });

  document.getElementById('history-tbody').addEventListener('click', (e) => {
    const viewBtn = e.target.closest('[data-view-tx]');
    const voidBtn = e.target.closest('[data-void-tx]');
    if (viewBtn) {
      const tx = state.transactions.find((t) => t.id === viewBtn.dataset.viewTx);
      if (tx) showReceipt(tx);
    }
    if (voidBtn) voidTransaction(voidBtn.dataset.voidTx);
  });
}

// --- Boot ---
(async function init() {
  bindEvents();
  try {
    await loadProducts();
    await loadTransactions();
    state.mode = 'server';
    updateModeBadge();
  } catch {
    // Automatically fall back to browser/CSV mode when hosted as static files (e.g. GitHub Pages)
    state.mode = 'local';
    updateModeBadge();
    await loadInitialProductsFromCSV();
    await Promise.all([loadProducts(), loadTransactions()]);
  }
})();
