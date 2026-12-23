// Draws receipts on a canvas, sized for the printer's paper (50mm = 376 dots, 58mm = 384, 80mm = 576).
import { money, fmtTime, fmtDate } from './util.js';

// keep phone numbers / codes left-to-right inside Arabic lines
const iso = (t) => `\u2066${t}\u2069`;

const FONT = 'Plex, Tahoma, sans-serif';
const RUQAA = 'Ruqaa, serif';

export async function fontsReady() {
  try {
    await Promise.all([
      document.fonts.load(`700 40px ${RUQAA}`, 'حجي'),
      document.fonts.load(`400 20px ${FONT}`, 'كباب 0123'),
      document.fonts.load(`700 20px ${FONT}`, 'كباب 0123'),
    ]);
  } catch {}
}

function pen(width) {
  const c = document.createElement('canvas');
  c.width = width; c.height = 4000;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#000'; g.strokeStyle = '#000';
  g.textBaseline = 'alphabetic';
  g.direction = 'rtl';
  const W = width, M = Math.round(width * 0.015); // margin
  const s = width / 384; // scale from the 58mm layout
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
      px = Z(px);
      for (; px > 14; px--) {
        font(px, weight); const a = g.measureText(label).width;
        font(px, valueWeight); if (a + g.measureText(value).width + 14 * s <= W - 2 * M) break;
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
        const T = Math.round(118 * s), gp = Math.round(12 * s);
        const x = img ? W - M - T - gp : W - M;
        const room = x - M;
        const top = y + Math.round(10 * s);
        let label = `${l.qty} ${l.name}`;
        const px = fit(label, 34, 700, room);
        while (g.measureText(label).width > room && label.length > 3) label = label.slice(0, -1);
        const h1 = Math.round(px * s * 1.25), h2 = Math.round(32 * s * 1.2);
        const rowH = Math.max(img ? T : 0, h1 + h2 + Math.round(6 * s));
        const t0 = top + Math.round((rowH - h1 - h2) / 2);
        if (img && img.icon) api.icon(img.icon, img.n || 1, W - M - T, top, T);
        else if (img) api.thumb(img, W - M - T, top, T);
        g.textAlign = 'right'; g.fillText(label, x, t0 + Math.round(px * s));
        font(32, 700);
        g.direction = 'ltr'; g.textAlign = 'right'; g.fillText(amt, x, t0 + h1 + Math.round(32 * s)); g.direction = 'rtl';
        y = top + rowH + Math.round(6 * s);
      }
    },
    // Clear line drawings for the restaurant's own dishes: thick strokes that print sharp on thermal paper.
    icon(kind, n, x0, y0, S) {
      const lw = Math.max(2, Math.round(S * 0.045));
      g.save();
      g.translate(x0, y0);
      g.lineWidth = lw; g.lineCap = 'round'; g.lineJoin = 'round';
      g.strokeStyle = '#000'; g.fillStyle = '#000';
      // one kebab skewer: thin stick, thick black meat with white grill marks
      const skewer = (ax, ay, bx, by, thick) => {
        g.lineWidth = lw * 0.8;
        g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
        const mx = ax + (bx - ax) * 0.17, my = ay + (by - ay) * 0.17;
        const nx = ax + (bx - ax) * 0.88, ny = ay + (by - ay) * 0.88;
        g.lineWidth = thick; g.beginPath(); g.moveTo(mx, my); g.lineTo(nx, ny); g.stroke();
        g.strokeStyle = '#fff'; g.lineWidth = Math.max(1, lw * 0.5);
        const len = Math.hypot(nx - mx, ny - my), ux = (nx - mx) / len, uy = (ny - my) / len;
        for (let t = 0.18; t < 0.95; t += 0.2) {
          const cx = mx + (nx - mx) * t, cy = my + (ny - my) * t;
          g.beginPath();
          g.moveTo(cx - uy * thick * 0.42 - ux * thick * 0.15, cy + ux * thick * 0.42 - uy * thick * 0.15);
          g.lineTo(cx + uy * thick * 0.42 + ux * thick * 0.15, cy - ux * thick * 0.42 + uy * thick * 0.15);
          g.stroke();
        }
        g.strokeStyle = '#000'; g.lineWidth = lw;
      };
      const row = (k, cx, cy, w, h, thick) => {
        for (let i = 0; i < k; i++) {
          const yy = cy - h / 2 + (k === 1 ? h / 2 : (h * i) / (k - 1));
          skewer(cx - w / 2, yy + thick * 0.35, cx + w / 2, yy - thick * 0.35, thick);
        }
      };
      if (kind === 'skewer') {
        skewer(S * 0.1, S * 0.9, S * 0.9, S * 0.1, S * 0.2);
      } else if (kind === 'plate') {
        g.beginPath(); g.ellipse(S / 2, S / 2, S * 0.47, S * 0.36, 0, 0, Math.PI * 2); g.stroke();
        g.lineWidth = lw * 0.6;
        g.beginPath(); g.ellipse(S / 2, S / 2, S * 0.39, S * 0.28, 0, 0, Math.PI * 2); g.stroke();
        g.lineWidth = lw;
        row(n, S / 2, S / 2, S * 0.64, S * (n > 3 ? 0.33 : n > 2 ? 0.27 : 0.17), S * (n > 3 ? 0.062 : n > 2 ? 0.072 : 0.09));
      } else if (kind === 'tray') {
        const x = S * 0.08, y = S * 0.2, w = S * 0.84, h = S * 0.6;
        g.beginPath(); g.roundRect(x, y, w, h, S * 0.08); g.stroke();
        g.beginPath(); g.moveTo(x - S * 0.06, S * 0.42); g.lineTo(x - S * 0.06, S * 0.58); g.stroke();
        g.beginPath(); g.moveTo(x + w + S * 0.06, S * 0.42); g.lineTo(x + w + S * 0.06, S * 0.58); g.stroke();
        row(n, S / 2, S / 2, S * 0.7, S * 0.38, S * (n > 4 ? 0.06 : 0.075));
      } else if (kind === 'cup') {
        g.beginPath();
        g.moveTo(S * 0.26, S * 0.18); g.lineTo(S * 0.33, S * 0.9); g.lineTo(S * 0.67, S * 0.9); g.lineTo(S * 0.74, S * 0.18);
        g.stroke();
        g.beginPath(); g.ellipse(S / 2, S * 0.18, S * 0.24, S * 0.05, 0, 0, Math.PI * 2); g.stroke();
        g.lineWidth = lw * 0.7;
        g.beginPath(); g.moveTo(S * 0.285, S * 0.36); g.quadraticCurveTo(S / 2, S * 0.42, S * 0.715, S * 0.36); g.stroke();
        g.lineWidth = lw;
        g.beginPath(); g.moveTo(S * 0.56, S * 0.62); g.lineTo(S * 0.66, S * 0.02); g.lineTo(S * 0.8, S * 0.02); g.stroke();
        for (const [bx, by] of [[0.42, 0.55], [0.5, 0.72], [0.44, 0.8]]) { g.beginPath(); g.arc(S * bx, S * by, S * 0.025, 0, 7); g.fill(); }
      }
      g.restore();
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
      // grey levels; background and faint watercolour edges count as white
      const L = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const v = a[i * 4] * 0.299 + a[i * 4 + 1] * 0.587 + a[i * 4 + 2] * 0.114;
        L[i] = a[i * 4 + 3] < 230 || v > 235 ? 255 : v;
      }
      // where the picture is solid (not the soft paint splash around the dish)
      const solid = new Uint8Array(n);
      for (let i = 0; i < n; i++) solid[i] = a[i * 4 + 3] >= 230 && L[i] < 235 ? 1 : 0;
      const inside = (X, Y) => {
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const Xx = X + dx, Yy = Y + dy;
          if (Xx < 0 || Yy < 0 || Xx >= size || Yy >= size || !solid[Yy * size + Xx]) return false;
        }
        return true;
      };
      // soften, so outlines follow shapes and not paint grain
      const B = new Float32Array(n);
      for (let yy = 0; yy < size; yy++) for (let xx = 0; xx < size; xx++) {
        let t = 0, c = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const X = xx + dx, Y = yy + dy;
          if (X >= 0 && Y >= 0 && X < size && Y < size) { t += L[Y * size + X]; c++; }
        }
        B[yy * size + xx] = t / c;
      }
      // line drawing: clear outlines (edges) + light, even shading (ordered dots) on dark parts only
      const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
      const at = (X, Y) => B[Math.min(size - 1, Math.max(0, Y)) * size + Math.min(size - 1, Math.max(0, X))];
      for (let yy = 0; yy < size; yy++) for (let xx = 0; xx < size; xx++) {
        const gx = at(xx + 1, yy - 1) + 2 * at(xx + 1, yy) + at(xx + 1, yy + 1) - at(xx - 1, yy - 1) - 2 * at(xx - 1, yy) - at(xx - 1, yy + 1);
        const gy = at(xx - 1, yy + 1) + 2 * at(xx, yy + 1) + at(xx + 1, yy + 1) - at(xx - 1, yy - 1) - 2 * at(xx, yy - 1) - at(xx + 1, yy - 1);
        const edge = Math.hypot(gx, gy) > 150 && inside(xx, yy);
        const dark = (255 - B[yy * size + xx]) / 255; // 0 white .. 1 black
        const shade = Math.max(0, dark - 0.45) * 0.9; // only the darker half, at most ~half the dots
        const dot = shade * 16 > bayer[(yy & 3) * 4 + (xx & 3)] + 0.5;
        const v = edge || dot ? 0 : 255;
        const i = yy * size + xx;
        a[i * 4] = a[i * 4 + 1] = a[i * 4 + 2] = v; a[i * 4 + 3] = 255;
      }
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
        if (img && img.icon) api.icon(img.icon, img.n || 1, W - M - T, top, T);
        else if (img) api.thumb(img, W - M - T, top, T);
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
  if (settings.tagline) p.center(settings.tagline, 17, 400);
  p.ornament();
}

function footer(p, settings) {
  p.line(true, 1);
  if (settings.footer) p.center(settings.footer, 19, 600);
  if (settings.phone) p.center(iso(settings.phone), 18, 400);
  if (settings.address) p.wrap(settings.address, 15, 400, 'center');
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
// Built-in drawings for the restaurant's dishes (by menu id); other items use their photo.
const ICONS = {
  shish: { icon: 'skewer' }, shishkilo: { icon: 'skewer' },
  nus: { icon: 'plate', n: 2 }, muhayyar: { icon: 'plate', n: 3 }, nafar: { icon: 'plate', n: 4 },
  nuskilo: { icon: 'tray', n: 4 }, kilo: { icon: 'tray', n: 6 },
  laban: { icon: 'cup' },
};
export async function loadImages(lines, srcOf) {
  const out = new Map();
  await Promise.all(lines.map(async (l) => {
    if (ICONS[l.id]) { out.set(l.id, ICONS[l.id]); return; }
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
  const p = pen(dots(settings.paper));
  header(p, settings);
  if (order.mode === 'hall') p.bar(`صالة · طاولة ${order.table}`, 24);
  else p.bar(`سفري · ${order.fulfil === 'delivery' ? 'دلفري' : 'استلام من المطعم'}`, 23);
  p.row('رقم الطلب', iso(`#${order.no}`), 22, 700, 700);
  if (order.editedAt) p.row('طلب معدّل', fmtTime(order.editedAt), 18, 600, 700);

  p.line(false, 2);
  p.items(order.lines, imgs);
  p.line(false, 3);
  p.row('المجموع', money(order.total), 28, 700, 700, true);
  if (order.note) { p.gap(4); p.wrap(`ملاحظة: ${order.note}`, 20, 700); }

  p.line(true, 1);
  p.row('التاريخ', fmtDate(order.createdAt), 18);
  p.row('وقت الطلب', fmtTime(order.createdAt), 18);
  if (order.mode === 'takeaway') {
    if (order.customer && order.customer.phone) p.row('رقم الزبون', iso(order.customer.phone), 20, 400, 700);
    p.row('وقت التسليم', order.dueTime ? fmtTime(order.dueTime) : 'فوراً', 20, 400, 700);
    if (order.fulfil === 'delivery' && order.customer && order.customer.address) {
      p.wrap(`العنوان: ${order.customer.address}`, 18);
    }
  }
  if (order.debt) {
    p.gap(4);
    p.bar(`دين · ${order.debt.name}`, 21);
    if (order.debt.phone) p.row('هاتف المدين', iso(order.debt.phone), 17);
    p.row('تاريخ الدين', fmtDate(order.debt.date), 17);
  }

  footer(p, settings);
  return p.done();
}

export function renderSummary(day, stats, settings) {
  const p = pen(dots(settings.paper));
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
  return p.done();
}

export function renderTest(settings) {
  const p = pen(dots(settings.paper));
  header(p, settings);
  p.bar('تجربة الطابعة', 22);
  p.wrap('الطابعة متصلة وتعمل بشكل صحيح ✓', 20, 600, 'center');
  p.row('عرض الورق', iso(`${settings.paper}mm`), 18);
  return p.done();
}
