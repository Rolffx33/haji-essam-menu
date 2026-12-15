// Small helpers. The DOM is only ever built with textContent / attributes,
// never innerHTML with user text, so typed names and notes cannot inject code.

export const money = (n) => `${Math.round(Number(n) || 0).toLocaleString('en-US')} د.ع`;
export const num = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');

const pad = (n) => String(n).padStart(2, '0');
export function dayKey(t = Date.now()) {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function fmtDate(t) {
  const d = new Date(t);
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
}
export function fmtTime(t) {
  const d = new Date(t);
  let h = d.getHours();
  const ap = h < 12 ? 'ص' : 'م';
  h = h % 12 || 12;
  return `${h}:${pad(d.getMinutes())} ${ap}`;
}
// "HH:MM" from a time input -> timestamp today (or tomorrow if already past by > 1h)
export function timeToday(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  if (d.getTime() < Date.now() - 3600e3) d.setDate(d.getDate() + 1);
  return d.getTime();
}
export const uid = () => {
  const a = crypto.getRandomValues(new Uint8Array(9));
  return Date.now().toString(36) + Array.from(a, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 10);
};

// h('div.card', {onclick}, children...)
export function h(sel, props, ...kids) {
  const [tag, ...cls] = sel.split('.');
  const el = document.createElement(tag || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'text') el.textContent = v;
      else if (k === 'html') el.innerHTML = v; // static, trusted markup only (icons)
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const k of kids.flat(Infinity)) {
    if (k === null || k === undefined || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
  return el;
}

export const $ = (s, r = document) => r.querySelector(s);

// only digits, + and spaces; capped length
export const cleanPhone = (s) => String(s || '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[^\d+ ]/g, '').slice(0, 20).trim();
export const cleanText = (s, max = 80) => String(s || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
