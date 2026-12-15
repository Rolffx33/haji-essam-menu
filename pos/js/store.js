// Encrypted local storage.
//
// Everything the app keeps (orders, debts, open tables, menu, settings) is
// stored in IndexedDB encrypted with AES-GCM-256. The data key is random and
// is itself wrapped with a key derived from the owner's PIN (PBKDF2-SHA256,
// 310k iterations). Without the PIN the stored data cannot be read, and the
// data key only lives in memory while the app is unlocked.

const DB_NAME = 'haji-pos';
const ITER = 310000;
const enc = new TextEncoder();
const dec = new TextDecoder();

let dbp = null;
let dataKey = null;

function openDb() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore('meta');
      db.createObjectStore('state');
      const o = db.createObjectStore('orders', { keyPath: 'id' });
      o.createIndex('day', 'day');
      o.createIndex('debt', 'debt');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbp;
}

function tx(store, mode, fn) {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then((v) => { out = v; });
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

/* ---------- keys ---------- */

async function kekFromPin(pin, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['wrapKey', 'unwrapKey']);
}

async function wrapWithPin(key, pin) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const kek = await kekFromPin(pin, salt);
  const wrapped = new Uint8Array(await crypto.subtle.wrapKey('raw', key, kek, { name: 'AES-GCM', iv }));
  return { salt, iv, wrapped, v: 1 };
}

async function unwrapWithPin(meta, pin, extractable = false) {
  const kek = await kekFromPin(pin, meta.salt);
  return crypto.subtle.unwrapKey('raw', meta.wrapped, kek, { name: 'AES-GCM', iv: meta.iv },
    { name: 'AES-GCM', length: 256 }, extractable, ['encrypt', 'decrypt']);
}

export async function isSetUp() {
  return !!(await tx('meta', 'readonly', (s) => req(s.get('key'))));
}

export async function setup(pin) {
  if (await isSetUp()) throw new Error('already set up');
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const meta = await wrapWithPin(key, pin);
  await tx('meta', 'readwrite', (s) => s.put(meta, 'key'));
  dataKey = await unwrapWithPin(meta, pin);
}

export async function unlock(pin) {
  const meta = await tx('meta', 'readonly', (s) => req(s.get('key')));
  try {
    dataKey = await unwrapWithPin(meta, pin);
    return true;
  } catch {
    return false;
  }
}

export async function changePin(oldPin, newPin) {
  const meta = await tx('meta', 'readonly', (s) => req(s.get('key')));
  let key;
  try { key = await unwrapWithPin(meta, oldPin, true); } catch { return false; }
  const next = await wrapWithPin(key, newPin);
  await tx('meta', 'readwrite', (s) => s.put(next, 'key'));
  return true;
}

export function lock() { dataKey = null; }
export const isUnlocked = () => !!dataKey;

/* ---------- sealed values ---------- */

async function seal(value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, dataKey, enc.encode(JSON.stringify(value))));
  return { iv, ct };
}
async function open(box) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.iv }, dataKey, box.ct);
  return JSON.parse(dec.decode(pt));
}

/* ---------- state (settings, menu, open tables, counters) ---------- */

export async function getState(name, fallback) {
  const box = await tx('state', 'readonly', (s) => req(s.get(name)));
  return box ? open(box) : fallback;
}
export async function setState(name, value) {
  const box = await seal(value);
  await tx('state', 'readwrite', (s) => s.put(box, name));
}

/* ---------- orders ---------- */

// Only the day and whether a debt is still open are stored in the clear,
// so the archive can be listed by day and open debts found quickly.
export async function putOrder(order) {
  const box = await seal(order);
  const rec = { id: order.id, day: order.day, debt: order.debt && !order.debt.paid ? 1 : 0, box };
  await tx('orders', 'readwrite', (s) => s.put(rec));
}

async function openAll(recs) {
  const out = [];
  for (const r of recs) out.push(await open(r.box));
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

export async function ordersByDay(day) {
  const recs = await tx('orders', 'readonly', (s) => req(s.index('day').getAll(day)));
  return openAll(recs);
}
export async function openDebts() {
  const recs = await tx('orders', 'readonly', (s) => req(s.index('debt').getAll(1)));
  return openAll(recs);
}
export async function getOrder(id) {
  const r = await tx('orders', 'readonly', (s) => req(s.get(id)));
  return r ? open(r.box) : null;
}
export async function days() {
  const out = [];
  await tx('orders', 'readonly', (s) => new Promise((resolve) => {
    const c = s.index('day').openKeyCursor(null, 'prevunique');
    c.onsuccess = () => { const cur = c.result; if (!cur) return resolve(); out.push(cur.key); cur.continue(); };
  }));
  return out;
}

/* ---------- backup ---------- */

const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const boxOut = (b) => ({ iv: b64(b.iv), ct: b64Big(b.ct) });
const boxIn = (b) => ({ iv: unb64(b.iv), ct: unb64(b.ct) });
function b64Big(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}

// The backup stays encrypted: it can only be restored with the same PIN.
export async function exportBackup() {
  const meta = await tx('meta', 'readonly', (s) => req(s.get('key')));
  const stateKeys = await tx('state', 'readonly', (s) => req(s.getAllKeys()));
  const stateVals = await tx('state', 'readonly', (s) => req(s.getAll()));
  const orders = await tx('orders', 'readonly', (s) => req(s.getAll()));
  return JSON.stringify({
    app: 'haji-pos', v: 1, at: Date.now(),
    meta: { salt: b64(meta.salt), iv: b64(meta.iv), wrapped: b64(meta.wrapped), v: meta.v },
    state: stateKeys.map((k, i) => [k, boxOut(stateVals[i])]),
    orders: orders.map((o) => ({ id: o.id, day: o.day, debt: o.debt, box: boxOut(o.box) })),
  });
}

export async function importBackup(text, pin) {
  const data = JSON.parse(text);
  if (data.app !== 'haji-pos') throw new Error('not a backup');
  const meta = { salt: unb64(data.meta.salt), iv: unb64(data.meta.iv), wrapped: unb64(data.meta.wrapped), v: data.meta.v };
  let key;
  try { key = await unwrapWithPin(meta, pin); } catch { return false; }
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const t = db.transaction(['meta', 'state', 'orders'], 'readwrite');
    t.objectStore('meta').put(meta, 'key');
    const st = t.objectStore('state'); st.clear();
    for (const [k, b] of data.state) st.put(boxIn(b), k);
    const os = t.objectStore('orders'); os.clear();
    for (const o of data.orders) os.put({ id: o.id, day: o.day, debt: o.debt, box: boxIn(o.box) });
    t.oncomplete = resolve; t.onerror = () => reject(t.error);
  });
  dataKey = key;
  return true;
}
