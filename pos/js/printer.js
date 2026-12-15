// Bluetooth (BLE) thermal printer over Web Bluetooth, ESC/POS.
//
// Most cheap thermal printers cannot print Arabic text from their built-in
// fonts, so every receipt is drawn on a canvas and sent as a 1-bit raster
// image (GS v 0). That prints Arabic correctly on any ESC/POS printer.

// Write services used by common BLE receipt printers.
const SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000fee7-0000-1000-8000-00805f9b34fb',
  '0000ae30-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000ff80-0000-1000-8000-00805f9b34fb',
];

const LS_KEY = 'pos-printer-id';
let device = null;
let ch = null;
const listeners = new Set();

// Inside the Android app (Capacitor) Bluetooth goes through the native plugin.
const BLE = () => (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()
  && window.Capacitor.Plugins && window.Capacitor.Plugins.BluetoothLe) || null;
export const isNativeApp = () => !!BLE();
let nat = null; // { deviceId, name, service, characteristic, noResp, connected }

export const supported = () => !!BLE() || !!(navigator.bluetooth && navigator.bluetooth.requestDevice);
export const isConnected = () => (BLE() ? !!(nat && nat.connected && nat.characteristic) : !!(device && device.gatt && device.gatt.connected && ch));
export const deviceName = () => (BLE() ? (nat && nat.name) || '' : (device && device.name) || '');
export function onChange(fn) { listeners.add(fn); }
const emit = () => listeners.forEach((f) => f());

async function findWritable(server) {
  const services = await server.getPrimaryServices();
  // prefer the known printer services, then anything writable
  services.sort((a, b) => (SERVICES.includes(b.uuid) ? 1 : 0) - (SERVICES.includes(a.uuid) ? 1 : 0));
  for (const s of services) {
    let chars = [];
    try { chars = await s.getCharacteristics(); } catch { continue; }
    const c = chars.find((x) => x.properties.writeWithoutResponse) || chars.find((x) => x.properties.write);
    if (c) return c;
  }
  throw new Error('no writable characteristic');
}

async function attach(dev) {
  device = dev;
  device.addEventListener('gattserverdisconnected', () => { ch = null; emit(); });
  const server = await device.gatt.connect();
  ch = await findWritable(server);
  try { localStorage.setItem(LS_KEY, device.id); } catch {}
  emit();
}

/* ---------- native (Android app) ---------- */
let natReady = false;
async function natInit() {
  if (natReady) return;
  await BLE().initialize({ androidNeverForLocation: true });
  natReady = true;
}
async function natAttach(deviceId, name) {
  const P = BLE();
  await natInit();
  const key = `disconnected|${deviceId}`;
  try { await P.addListener(key, () => { if (nat) nat.connected = false; emit(); }); } catch {}
  await P.connect({ deviceId, timeout: 12000 });
  const { services } = await P.getServices({ deviceId });
  services.sort((a, b) => (SERVICES.includes(b.uuid) ? 1 : 0) - (SERVICES.includes(a.uuid) ? 1 : 0));
  let pick = null;
  for (const sv of services) {
    const c = sv.characteristics.find((x) => x.properties.writeWithoutResponse) || sv.characteristics.find((x) => x.properties.write);
    if (c) { pick = { service: sv.uuid, characteristic: c.uuid, noResp: !!c.properties.writeWithoutResponse }; break; }
  }
  if (!pick) { try { await P.disconnect({ deviceId }); } catch {} throw new Error('no writable characteristic'); }
  let mtu = 23;
  try { mtu = (await P.getMtu({ deviceId })).value || 23; } catch {}
  chunk = Math.max(20, Math.min(240, mtu - 3));
  nat = { deviceId, name: name || '', connected: true, ...pick };
  try { localStorage.setItem(LS_KEY, deviceId); localStorage.setItem(LS_KEY + '-name', nat.name); } catch {}
  emit();
}
const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');

// Must be called from a tap (browser rule for Bluetooth).
export async function connect() {
  if (BLE()) {
    await natInit();
    let dev;
    try { dev = await BLE().requestDevice({ optionalServices: SERVICES }); }
    catch (e) { const err = new Error('cancel'); err.name = /cancel/i.test(String(e && e.message)) ? 'NotFoundError' : 'Error'; throw err; }
    await natAttach(dev.deviceId, dev.name);
    return;
  }
  const dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES });
  await attach(dev);
}

// Reconnect silently to the printer used last time, where the browser allows it.
export async function reconnect() {
  if (isConnected()) return true;
  if (BLE()) {
    try {
      const id = (nat && nat.deviceId) || localStorage.getItem(LS_KEY);
      if (!id) return false;
      await natAttach(id, (nat && nat.name) || localStorage.getItem(LS_KEY + '-name') || '');
      return true;
    } catch { return false; }
  }
  try {
    if (device) { await attach(device); return true; }
    if (!navigator.bluetooth || !navigator.bluetooth.getDevices) return false;
    const id = localStorage.getItem(LS_KEY);
    const dev = (await navigator.bluetooth.getDevices()).find((d) => d.id === id);
    if (!dev) return false;
    await attach(dev);
    return true;
  } catch {
    return false;
  }
}

export function disconnect() {
  if (BLE() && nat) { BLE().disconnect({ deviceId: nat.deviceId }).catch(() => {}); nat = null; }
  try { device && device.gatt.disconnect(); } catch {}
  device = null; ch = null;
  try { localStorage.removeItem(LS_KEY); localStorage.removeItem(LS_KEY + '-name'); } catch {}
  emit();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Chunk size that worked last time; drops to 20 bytes (the BLE minimum) if a
// phone refuses larger writes.
let chunk = 120;

async function writePart(part, noResp) {
  if (BLE()) {
    const args = { deviceId: nat.deviceId, service: nat.service, characteristic: nat.characteristic, value: hex(part) };
    return nat.noResp ? BLE().writeWithoutResponse(args) : BLE().write(args);
  }
  if (noResp && ch.writeValueWithoutResponse) return ch.writeValueWithoutResponse(part);
  if (ch.writeValueWithResponse) return ch.writeValueWithResponse(part);
  return ch.writeValue(part);
}

async function send(bytes) {
  const noResp = BLE() ? nat.noResp : !!ch.properties.writeWithoutResponse;
  let i = 0, n = 0;
  while (i < bytes.length) {
    const part = bytes.subarray(i, i + chunk);
    try {
      await writePart(part, noResp);
    } catch (e) {
      if (chunk > 20) { chunk = 20; continue; } // retry this part smaller
      throw e;
    }
    i += part.length; n++;
    if (noResp && n % 6 === 0) await sleep(chunk > 20 ? 14 : 4); // let small printers empty their buffer
  }
}

/* ---------- printer families ---------- */
// Phomemo label/receipt printers (M110, M120, M220, M221, M02, T02, Q…) take the
// same raster image but want their own start/end commands. M22x heads are 72mm wide.
export function profile(name = deviceName()) {
  const n = String(name || '').toUpperCase();
  if (/^M2\d\d/.test(n)) return { kind: 'phomemo', head: 576, label: 'Phomemo M220/M221' };
  if (/^(M1\d\d|M0\d|T0\d|Q\d|D\d\d)/.test(n)) return { kind: 'phomemo', head: 384, label: 'Phomemo' };
  if (/^(B1|B21|B3|D11|D110|D101|B18|NIIMBOT)/.test(n)) return { kind: 'niimbot', head: 384, label: 'NIIMBOT' };
  return { kind: 'escpos', head: 0, label: 'ESC/POS' };
}

// Place the receipt on the printer's full head width, centred, plus the user's offset (mm).
function placeOnHead(canvas, head, offsetMm) {
  const off = Math.round((Number(offsetMm) || 0) * 8);
  let W = Math.max(head || canvas.width, canvas.width + Math.abs(off));
  W = Math.ceil(W / 8) * 8;
  if (W === canvas.width && !off) return canvas;
  const x = Math.max(0, Math.min(W - canvas.width, Math.round((W - canvas.width) / 2) + off));
  const c = document.createElement('canvas');
  c.width = W; c.height = canvas.height;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, c.height);
  g.drawImage(canvas, x, 0);
  return c;
}

// canvas -> ESC/POS bytes (init, raster bands, feed, cut)
export function rasterize(canvas, kind = 'escpos', opts = {}) {
  const w = canvas.width, h = canvas.height;
  const bw = Math.ceil(w / 8);
  const px = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  const chunks = [Uint8Array.of(0x1b, 0x40)]; // ESC @
  if (kind === 'phomemo') {
    chunks.push(Uint8Array.of(0x1b, 0x4e, 0x0d, 0x03)); // speed
    chunks.push(Uint8Array.of(0x1b, 0x4e, 0x04, Math.max(1, Math.min(15, opts.density || 10)))); // darkness
    chunks.push(Uint8Array.of(0x1f, 0x11, opts.media === 'label' ? 0x0a : 0x0b)); // 0x0a labels with gaps, 0x0b continuous roll
  }
  const BAND = 128;
  for (let y0 = 0; y0 < h; y0 += BAND) {
    const bh = Math.min(BAND, h - y0);
    const out = new Uint8Array(8 + bw * bh);
    out.set([0x1d, 0x76, 0x30, 0x00, bw & 255, bw >> 8, bh & 255, bh >> 8]);
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < w; x++) {
        const i = ((y0 + y) * w + x) * 4;
        const lum = px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
        if (px[i + 3] > 128 && lum < 140) out[8 + y * bw + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
    chunks.push(out);
  }
  if (kind === 'phomemo') {
    chunks.push(Uint8Array.of(0x1b, 0x64, 0x02));
    chunks.push(Uint8Array.of(0x1f, 0xf0, 0x05, 0x00, 0x1f, 0xf0, 0x03, 0x00)); // end of job / feed to tear
  } else {
    chunks.push(Uint8Array.of(0x1b, 0x64, 0x04)); // feed 4 lines
    chunks.push(Uint8Array.of(0x1d, 0x56, 0x42, 0x00)); // cut (ignored by printers without a cutter)
  }
  const len = chunks.reduce((a, c) => a + c.length, 0);
  const all = new Uint8Array(len);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.length; }
  return all;
}

export async function printCanvas(canvas, settings = {}) {
  if (!isConnected()) throw new Error('not connected');
  const prof = profile();
  if (prof.kind === 'niimbot') throw new Error('niimbot');
  const placed = placeOnHead(canvas, prof.head, settings.offset);
  await send(rasterize(placed, prof.kind, { media: settings.media, density: settings.density }));
}
