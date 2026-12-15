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

export const supported = () => !!(navigator.bluetooth && navigator.bluetooth.requestDevice);
export const isConnected = () => !!(device && device.gatt && device.gatt.connected && ch);
export const deviceName = () => (device && device.name) || '';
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

// Must be called from a tap (browser rule for Bluetooth).
export async function connect() {
  const dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES });
  await attach(dev);
}

// Reconnect silently to the printer used last time, where the browser allows it.
export async function reconnect() {
  if (isConnected()) return true;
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
  try { device && device.gatt.disconnect(); } catch {}
  device = null; ch = null;
  try { localStorage.removeItem(LS_KEY); } catch {}
  emit();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function send(bytes) {
  const noResp = ch.properties.writeWithoutResponse;
  const size = noResp ? 120 : 180;
  for (let i = 0, n = 0; i < bytes.length; i += size, n++) {
    const part = bytes.subarray(i, i + size);
    if (noResp && ch.writeValueWithoutResponse) {
      await ch.writeValueWithoutResponse(part);
      if (n % 8 === 7) await sleep(12); // give small printers time to empty their buffer
    } else if (ch.writeValueWithResponse) {
      await ch.writeValueWithResponse(part);
    } else {
      await ch.writeValue(part);
    }
  }
}

// canvas -> ESC/POS bytes (init, raster bands, feed, cut)
export function rasterize(canvas) {
  const w = canvas.width, h = canvas.height;
  const bw = Math.ceil(w / 8);
  const px = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  const chunks = [Uint8Array.of(0x1b, 0x40)]; // ESC @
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
  chunks.push(Uint8Array.of(0x1b, 0x64, 0x04)); // feed 4 lines
  chunks.push(Uint8Array.of(0x1d, 0x56, 0x42, 0x00)); // cut (ignored by printers without a cutter)
  const len = chunks.reduce((a, c) => a + c.length, 0);
  const all = new Uint8Array(len);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.length; }
  return all;
}

export async function printCanvas(canvas) {
  if (!isConnected()) throw new Error('not connected');
  await send(rasterize(canvas));
}
