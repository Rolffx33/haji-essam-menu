// Draws receipts on a canvas, sized for the printer's paper (50mm = 376 dots, 58mm = 384, 80mm = 576).
import { money, fmtTime, fmtDate } from './util.js';

// keep phone numbers / codes left-to-right inside Arabic lines
const iso = (t) => `\u2066${t}\u2069`;

const FONT = 'Plex, Tahoma, sans-serif';
const RUQAA = 'Ruqaa, serif';

// Sadu band around the receipt (1-bit tile, 32 dots = 4mm wide)
let BAND = null;
async function loadBand() {
  if (BAND) return;
  const im = new Image();
  im.src = 'img/receipt-band.png';
  await im.decode();
  BAND = im;
}
const BW = 32, BGAP = 6;
const framed = (settings) => settings.frame !== false && !!BAND;
function start(settings) {
  const W = dots(settings.paper);
  return framed(settings) ? pen(W - 2 * (BW + BGAP), W) : pen(W);
}
function finish(p, settings) {
  const c = p.done();
  if (!framed(settings)) return c;
  const W = c.width + 2 * (BW + BGAP);
  const H = c.height + 2 * (BW + BGAP);
  const out = document.createElement('canvas');
  out.width = W; out.height = H;
  const g = out.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  g.drawImage(c, BW + BGAP, BW + BGAP);
  // sides: the band repeated downwards (right side mirrored)
  for (let y = 0; y < H; y += BAND.height) {
    g.drawImage(BAND, 0, y);
    g.save(); g.translate(W, y); g.scale(-1, 1); g.drawImage(BAND, 0, 0); g.restore();
  }
  // top and bottom: the band turned sideways, between the two sides
  g.save();
  g.beginPath(); g.rect(BW, 0, W - 2 * BW, H); g.clip();
  for (let x = BW; x < W - BW; x += BAND.height) {
    g.save(); g.translate(x, BW); g.rotate(-Math.PI / 2); g.drawImage(BAND, 0, 0); g.restore();
    g.save(); g.translate(x + BAND.height, H - BW); g.rotate(Math.PI / 2); g.drawImage(BAND, 0, 0); g.restore();
  }
  g.restore();
  return out;
}

export async function fontsReady() {
  try { await loadBand(); } catch {}
  try {
    await Promise.all([
      document.fonts.load(`700 40px ${RUQAA}`, 'حجي'),
      document.fonts.load(`400 20px ${FONT}`, 'كباب 0123'),
      document.fonts.load(`700 20px ${FONT}`, 'كباب 0123'),
    ]);
  } catch {}
}

function pen(width, scaleWidth = width) {
  const c = document.createElement('canvas');
  c.width = width; c.height = 4000;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#000'; g.strokeStyle = '#000';
  g.textBaseline = 'alphabetic';
  g.direction = 'rtl';
  const W = width, M = Math.round(width * 0.015); // margin
  const s = scaleWidth / 384; // scale from the 58mm layout (text keeps its size inside the frame)
  let y = Math.round(10 * s);

  // thermal heads print thin strokes faintly: body text is never lighter than semi-bold
  const font = (px, weight = 400, fam = FONT) => {
    const w = fam === FONT ? (weight >= 600 ? 700 : 600) : weight;
    g.font = `${w} ${Math.round(px * s)}px ${fam}`;
  };
  // large text: +60%, never under 25px (58mm scale)
  const Z = (px) => Math.max(25, Math.round(px * 1.6));
  // shrink a size until the text fits the given width
  const fit = (text, px, weight, max, fam) => {
    for (; px > 14; px--) { font(px, weight, fam); if (g.measureText(text).width <= max) break; }
    return px;
  };
  const api = {
    g, W, M, s,
    get y() { return y; },
    gap(px) { y += Math.round(px * s); },
    center(text, px, weight, fam) {
      if (!fam || fam === FONT) px = Z(px);
      px = fit(text, px, weight, W - 2 * M, fam);
      g.textAlign = 'center';
      y += Math.round(px * s * 1.05);
      g.fillText(text, W / 2, y);
      y += Math.round(px * s * 0.35);
    },
    // label on the right, value on the left
    row(label, value, px = 20, weight = 400, valueWeight = weight, ltr = false) {
      const want = Z(px);
      px = want;
      for (; px > 14; px--) {
        font(px, weight); const a = g.measureText(label).width;
        font(px, valueWeight); if (a + g.measureText(value).width + 14 * s <= W - 2 * M) break;
      }
      if (px < want * (ltr ? 0.88 : 0.72)) {
        // too long for one line: label, then the value under it at full size
        px = fit(label, want, weight, W - 2 * M);
        y += Math.round(px * s * 1.15);
        g.textAlign = 'right'; g.fillText(label, W - M, y);
        px = fit(value, want, valueWeight, W - 2 * M);
        y += Math.round(px * s * 1.2);
        g.textAlign = ltr ? 'left' : 'right';
        if (ltr) g.direction = 'ltr';
        g.fillText(value, ltr ? M : W - M, y);
        g.direction = 'rtl';
        y += Math.round(px * s * 0.3);
        return;
      }
      font(px, weight);
      y += Math.round(px * s * 1.15);
      g.textAlign = 'right'; g.fillText(label, W - M, y);
      font(px, valueWeight);
      g.textAlign = 'left'; if (ltr) g.direction = 'ltr';
      g.fillText(value, M, y);
      g.direction = 'rtl';
      y += Math.round(px * s * 0.3);
    },
    wrap(text, px = 20, weight = 400, align = 'right') {
      px = Z(px);
      font(px, weight);
      g.textAlign = align;
      const x = align === 'center' ? W / 2 : W - M;
      const max = W - 2 * M;
      let line = '';
      const lines = [];
      for (const word of String(text).split(/\s+/)) {
        const t = line ? line + ' ' + word : word;
        if (g.measureText(t).width > max && line) { lines.push(line); line = word; } else line = t;
      }
      if (line) lines.push(line);
      for (const l of lines) { y += Math.round(px * s * 1.2); g.fillText(l, x, y); }
      y += Math.round(px * s * 0.3);
    },
    // white text on a black bar
    bar(text, px = 22) {
      px = fit(text, Z(px), 700, W - 2 * M - 16 * s);
      const h = Math.round(px * s * 1.6);
      y += Math.round(4 * s);
      g.fillRect(M, y, W - 2 * M, h);
      g.fillStyle = '#fff'; g.textAlign = 'center';
      g.fillText(text, W / 2, y + h * 0.7);
      g.fillStyle = '#000';
      y += h + Math.round(4 * s);
    },
    line(dashed = false, weight = 2) {
      y += Math.round(8 * s);
      g.lineWidth = Math.max(1, Math.round(weight * s));
      g.setLineDash(dashed ? [6 * s, 5 * s] : []);
      g.beginPath(); g.moveTo(M, y); g.lineTo(W - M, y); g.stroke();
      g.setLineDash([]);
      y += Math.round(6 * s);
    },
    ornament() {
      y += Math.round(10 * s);
      const cx = W / 2, r = 7 * s;
      g.lineWidth = Math.max(1, Math.round(1.5 * s));
      g.beginPath(); g.moveTo(M + 20 * s, y); g.lineTo(cx - r - 10 * s, y);
      g.moveTo(cx + r + 10 * s, y); g.lineTo(W - M - 20 * s, y); g.stroke();
      g.beginPath(); g.moveTo(cx, y - r); g.lineTo(cx + r, y); g.lineTo(cx, y + r); g.lineTo(cx - r, y); g.closePath(); g.fill();
      for (const dx of [-r - 5 * s, r + 5 * s]) { g.beginPath(); g.arc(cx + dx, y, 2 * s, 0, 7); g.fill(); }
      y += Math.round(10 * s);
    },
    // one line per item: "2 نص كباب" on the right, its amount on the left
    // with pictures: picture on the right, "2 نص كباب" and the amount on two lines beside it
    itemsPictured(lines, imgs) {
      for (const l of lines) {
        const amt = money(l.amount ?? l.price * l.qty);
        const img = imgs.get(l.id);
        const T = Math.round(Math.min(150 * s, W * 0.4)), gp = Math.round(12 * s);
        const x = img ? W - M - T - gp : W - M;
        const room = x - M;
        const top = y + Math.round(10 * s);
        let label = `${l.qty} ${l.name}`;
        const px = fit(label, 34, 700, room);
        while (g.measureText(label).width > room && label.length > 3) label = label.slice(0, -1);
        const h1 = Math.round(px * s * 1.25), h2 = Math.round(32 * s * 1.2);
        const rowH = Math.max(img ? T : 0, h1 + h2 + Math.round(6 * s));
        const t0 = top + Math.round((rowH - h1 - h2) / 2);
        if (img) api.thumb(img, W - M - T, top, T);
        g.textAlign = 'right'; g.fillText(label, x, t0 + Math.round(px * s));
        font(32, 700);
        g.direction = 'ltr'; g.textAlign = 'right'; g.fillText(amt, x, t0 + h1 + Math.round(32 * s)); g.direction = 'rtl';
        y = top + rowH + Math.round(6 * s);
      }
    },
    // a dish picture, turned into black dots (Floyd–Steinberg) so a thermal head can print it
    thumb(img, x, y0, size) {
      const t = document.createElement('canvas');
      t.width = size; t.height = size;
      const tg = t.getContext('2d');
      tg.fillStyle = '#fff'; tg.fillRect(0, 0, size, size);
      const b = bounds(img);
      const k = Math.min(size / b.w, size / b.h);
      const w = b.w * k, hh = b.h * k;
      tg.clearRect(0, 0, size, size);
      tg.drawImage(img, b.x, b.y, b.w, b.h, (size - w) / 2, (size - hh) / 2, w, hh);
      const d = tg.getImageData(0, 0, size, size), a = d.data;
      const n = size * size;
      // grey levels; the transparent background and the faint paint splash stay white
      const L = new Float32Array(n), bg = new Uint8Array(n);
      const hist = [];
      for (let i = 0; i < n; i++) {
        const v = a[i * 4] * 0.299 + a[i * 4 + 1] * 0.587 + a[i * 4 + 2] * 0.114;
        if (a[i * 4 + 3] < 200 || v > 238) { bg[i] = 1; L[i] = 255; } else { L[i] = v; hist.push(v); }
      }
      // stretch the dish's own range (5%..97%) to full black..white, then lift the mid-tones,
      // because thermal dots spread and darken the print
      hist.sort((p, q) => p - q);
      const lo = hist.length ? hist[Math.floor(hist.length * 0.05)] : 0;
      const hi = hist.length ? hist[Math.floor(hist.length * 0.97)] : 255;
      for (let i = 0; i < n; i++) {
        if (bg[i]) continue;
        const t = Math.min(1, Math.max(0, (L[i] - lo) / Math.max(1, hi - lo)));
        L[i] = 255 * Math.pow(t, 0.7);
      }
      // sharpen edges so shapes read at small size
      const B = new Float32Array(n);
      for (let yy = 0; yy < size; yy++) for (let xx = 0; xx < size; xx++) {
        let t = 0, c = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const X = xx + dx, Y = yy + dy;
          if (X >= 0 && Y >= 0 && X < size && Y < size) { t += L[Y * size + X]; c++; }
        }
        B[yy * size + xx] = t / c;
      }
      for (let i = 0; i < n; i++) if (!bg[i]) L[i] = L[i] + 0.9 * (L[i] - B[i]);
      // Atkinson dithering: crisp and light, suits thermal printers
      for (let yy = 0; yy < size; yy++) for (let xx = 0; xx < size; xx++) {
        const i = yy * size + xx, old = L[i], nv = old < 128 ? 0 : 255, e = (old - nv) / 8;
        L[i] = nv;
        if (bg[i]) continue;
        const add = (X, Y) => { if (X >= 0 && X < size && Y < size) { const k = Y * size + X; if (!bg[k]) L[k] += e; } };
        add(xx + 1, yy); add(xx + 2, yy); add(xx - 1, yy + 1); add(xx, yy + 1); add(xx + 1, yy + 1); add(xx, yy + 2);
      }
      for (let i = 0; i < n; i++) { a[i * 4] = a[i * 4 + 1] = a[i * 4 + 2] = L[i]; a[i * 4 + 3] = 255; }
      g.putImageData(d, Math.round(x), Math.round(y0));
    },
    items(lines, imgs) {
      if (imgs && imgs.size) return api.itemsPictured(lines, imgs);
      font(25, 700);
      y += Math.round(25 * s * 1.2);
      g.textAlign = 'right'; g.fillText('الصنف', W - M, y);
      g.textAlign = 'left'; g.fillText('المبلغ', M, y);
      y += Math.round(4 * s);
      api.line(true, 1);
      for (const l of lines) {
        const amt = money(l.amount ?? l.price * l.qty);
        const img = imgs && imgs.get(l.id);
        const T = img ? Math.round(80 * s) : 0, gapT = img ? Math.round(10 * s) : 0;
        font(30, 700);
        const room = W - 2 * M - g.measureText(amt).width - 16 * s - T - gapT;
        let label = `${l.qty} ${l.name}`;
        const px = fit(label, 36, 700, room);
        while (g.measureText(label).width > room && label.length > 3) label = label.slice(0, -1);
        const top = y + Math.round(8 * s);
        const rowH = Math.max(T, Math.round(36 * s * 1.25));
        if (img) api.thumb(img, W - M - T, top, T);
        // text sits on the middle of the picture
        const base = top + Math.round(rowH / 2 + px * s * 0.35);
        g.textAlign = 'right'; g.fillText(label, W - M - T - gapT, base);
        font(30, 700);
        g.direction = 'ltr'; g.textAlign = 'left'; g.fillText(amt, M, base); g.direction = 'rtl';
        y = top + rowH + Math.round(4 * s);
      }
    },
    done() {
      y += Math.round(30 * s);
      const out = document.createElement('canvas');
      out.width = W; out.height = y;
      out.getContext('2d').drawImage(c, 0, 0);
      return out;
    },
  };
  return api;
}

// printable width in dots (8 dots per mm): 50mm roll -> 47mm, 58mm -> 48mm, 80mm -> 72mm
const dots = (paper) => ({ 50: 376, 58: 384, 80: 576 }[Number(paper)] || 384);

function header(p, settings) {
  p.center(settings.name, 62, 700, RUQAA);
  if (settings.tagline) p.center(settings.tagline, 19, 400);
  p.ornament();
}

function footer(p, settings) {
  p.line(true, 1);
  if (settings.footer) p.center(settings.footer, 19, 700);
  if (settings.phone) p.center(iso(settings.phone), 19, 700);
  if (settings.address) p.wrap(settings.address, 16, 600, 'center');
}

// Restaurant name, then the order (what was ordered and the total), then the details.
// the visible part of a picture (its alpha box), cached per image
const boxCache = new WeakMap();
function bounds(img) {
  if (boxCache.has(img)) return boxCache.get(img);
  const c = document.createElement('canvas');
  const k = Math.min(1, 160 / Math.max(img.width, img.height));
  c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
  const g = c.getContext('2d'); g.drawImage(img, 0, 0, c.width, c.height);
  const a = g.getImageData(0, 0, c.width, c.height).data;
  let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
    if (a[(y * c.width + x) * 4 + 3] > 200) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  const b = x1 < 0 ? { x: 0, y: 0, w: img.width, h: img.height }
    : { x: x0 / k, y: y0 / k, w: (x1 - x0 + 1) / k, h: (y1 - y0 + 1) / k };
  boxCache.set(img, b);
  return b;
}

// Load the dish pictures of an order: Map(item id -> loaded <img>). Missing ones are skipped.
const imgCache = new Map();
export async function loadImages(lines, srcOf) {
  const out = new Map();
  await Promise.all(lines.map(async (l) => {
    const src = srcOf(l.id);
    if (!src) return;
    try {
      if (!imgCache.has(src)) {
        const im = new Image();
        im.decoding = 'async';
        im.src = src;
        await im.decode();
        imgCache.set(src, im);
      }
      out.set(l.id, imgCache.get(src));
    } catch {}
  }));
  return out;
}

export function renderOrder(order, settings, imgs) {
  const p = start(settings);
  header(p, settings);
  if (order.mode === 'hall') p.bar(`صالة · طاولة ${order.table}`, 24);
  else p.bar(`سفري · ${order.fulfil === 'delivery' ? 'دلفري' : 'استلام من المطعم'}`, 23);
  p.row('رقم الطلب', iso(`#${order.no}`), 24, 700, 700);
  if (order.editedAt) p.row('طلب معدّل', fmtTime(order.editedAt), 21, 700, 700);

  p.line(false, 2);
  p.items(order.lines, imgs);
  p.line(false, 3);
  p.row('المجموع', money(order.total), 24, 700, 700, true);
  if (order.note) { p.gap(4); p.wrap(`ملاحظة: ${order.note}`, 22, 700); }

  p.line(true, 1);
  p.row('التاريخ', fmtDate(order.createdAt), 18, 600, 700);
  p.row('وقت الطلب', fmtTime(order.createdAt), 18, 600, 700);
  if (order.mode === 'takeaway') {
    if (order.customer && order.customer.phone) p.row('رقم الزبون', iso(order.customer.phone), 19, 600, 700);
    p.row('وقت التسليم', order.dueTime ? fmtTime(order.dueTime) : 'فوراً', 19, 600, 700);
    if (order.fulfil === 'delivery' && order.customer && order.customer.address) {
      p.wrap(`العنوان: ${order.customer.address}`, 18, 600);
    }
  }
  if (order.debt) {
    p.gap(4);
    p.bar(`دين · ${order.debt.name}`, 21);
    if (order.debt.phone) p.row('هاتف المدين', iso(order.debt.phone), 17, 600, 700);
    p.row('تاريخ الدين', fmtDate(order.debt.date), 17, 600, 700);
  }

  footer(p, settings);
  return finish(p, settings);
}

export function renderSummary(day, stats, settings) {
  const p = start(settings);
  header(p, settings);
  p.bar(`موجز اليوم · ${fmtDate(new Date(day + 'T12:00:00').getTime())}`, 22);
  p.row('عدد الطلبات', String(stats.count), 20, 400, 700);
  p.row('طلبات الصالة', `${stats.hallCount} · ${money(stats.hall)}`, 18);
  p.row('سفري استلام', `${stats.pickupCount} · ${money(stats.pickup)}`, 18);
  p.row('سفري دلفري', `${stats.deliveryCount} · ${money(stats.delivery)}`, 18);
  p.row('ديون اليوم', `${stats.debtCount} · ${money(stats.debt)}`, 18);
  p.line(false, 2);
  if (stats.items.length) p.items(stats.items);
  p.line(false, 3);
  p.row('إجمالي المبيعات', money(stats.total), 24, 700, 700, true);
  p.row('المقبوض نقداً', money(stats.total - stats.debt), 20, 600, 700, true);
  p.gap(6);
  p.center(`طُبع ${fmtDate(Date.now())} ${fmtTime(Date.now())}`, 14);
  return finish(p, settings);
}

export function renderTest(settings) {
  const p = start(settings);
  header(p, settings);
  p.bar('تجربة الطابعة', 22);
  p.wrap('الطابعة متصلة وتعمل بشكل صحيح ✓', 20, 600, 'center');
  p.row('عرض الورق', iso(`${settings.paper}mm`), 18);
  return finish(p, settings);
}
