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
    // each item on two lines: name and ×qty, then unit price and amount
    items(lines) {
      font(25, 700);
      y += Math.round(25 * s * 1.2);
      g.textAlign = 'right'; g.fillText('الصنف', W - M, y);
      g.textAlign = 'left'; g.fillText('العدد · المبلغ', M, y);
      y += Math.round(4 * s);
      api.line(true, 1);
      for (const l of lines) {
        font(36, 700);
        y += Math.round(36 * s * 1.2);
        const qty = '×' + l.qty;
        g.direction = 'ltr'; g.textAlign = 'left'; g.fillText(qty, M, y); g.direction = 'rtl';
        const maxName = W - 2 * M - g.measureText(qty).width - 14 * s;
        let name = l.name;
        while (g.measureText(name).width > maxName && name.length > 2) name = name.slice(0, -1);
        g.textAlign = 'right'; g.fillText(name, W - M, y);
        font(33, 700);
        y += Math.round(33 * s * 1.25);
        g.direction = 'ltr'; g.textAlign = 'left';
        const amt = money(l.amount ?? l.price * l.qty);
        g.fillText(amt, M, y);
        const room = W - 2 * M - g.measureText(amt).width - 16 * s;
        g.direction = 'rtl';
        if (l.amount === undefined) {
          fit(`${money(l.price)} للواحد`, 26, 600, room);
          g.textAlign = 'right';
          g.fillText(`${money(l.price)} للواحد`, W - M, y);
        }
        y += Math.round(10 * s);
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

// The order comes first (what was ordered and the total), then the details,
// then the restaurant's name and contact at the end.
export function renderOrder(order, settings) {
  const p = pen(dots(settings.paper));
  if (order.mode === 'hall') p.bar(`صالة · طاولة ${order.table}`, 24);
  else p.bar(`سفري · ${order.fulfil === 'delivery' ? 'دلفري' : 'استلام من المطعم'}`, 23);
  p.row('رقم الطلب', iso(`#${order.no}`), 22, 700, 700);
  if (order.editedAt) p.row('طلب معدّل', fmtTime(order.editedAt), 18, 600, 700);

  p.line(false, 2);
  p.items(order.lines);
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

  p.gap(10);
  p.ornament();
  p.gap(14);
  p.center(settings.name, 50, 700, RUQAA);
  if (settings.tagline) p.center(settings.tagline, 17, 400);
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
