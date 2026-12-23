import * as store from './store.js';
import * as printer from './printer.js';
import { renderOrder, renderSummary, renderTest, fontsReady, loadImages } from './receipt.js';
import { DEFAULT_MENU, DEFAULT_SETTINGS, TABLES, MENU_ADDITIONS } from './data.js';
import { I, ORNAMENT, DIAMOND } from './icons.js';
import { h, $, money, num, dayKey, fmtDate, fmtTime, timeToday, uid, cleanPhone, cleanText } from './util.js';

/* ============================================================
   state
   ============================================================ */
const S = {
  edit: null, // { order, mode, d, prices, extra } while an archived order is being edited
  settings: { ...DEFAULT_SETTINGS },
  menu: DEFAULT_MENU,
  drafts: { hall: {}, takeaway: null },
  counter: { day: '', n: 0 },
  cat: 'all',
  archiveDay: dayKey(),
  archiveTab: 'day',
  archiveKind: 'all', // all | hall | pickup | delivery
  sheetOpen: false,
  selecting: false,
  selected: new Set(),
};

const emptyTakeaway = () => ({ lines: [], phone: '', due: 'now', dueAt: '', fulfil: 'pickup', address: '', debt: false, debtName: '', debtPhone: '', note: '' });

async function loadAll() {
  S.settings = { ...DEFAULT_SETTINGS, ...(await store.getState('settings', {})) };
  S.menu = await store.getState('menu', DEFAULT_MENU);
  // add new default items once to a saved menu (an item the owner later deletes stays deleted)
  const rev = await store.getState('menuRev', 1);
  const add = MENU_ADDITIONS.filter((m) => m.rev > rev);
  if (add.length) {
    for (const m of add) {
      if (S.menu.items.some((it) => it.id === m.id)) continue;
      const item = DEFAULT_MENU.items.find((it) => it.id === m.id);
      if (!item) continue;
      const at = S.menu.items.findIndex((it) => it.id === m.after);
      S.menu.items.splice(at < 0 ? S.menu.items.length : at + 1, 0, { ...item });
    }
    await store.setState('menu', S.menu);
    await store.setState('menuRev', Math.max(...add.map((m) => m.rev)));
  }
  S.drafts = await store.getState('drafts', { hall: {}, takeaway: null });
  if (!S.drafts.takeaway) S.drafts.takeaway = emptyTakeaway();
  S.counter = await store.getState('counter', { day: '', n: 0 });
}

let saveTimer = null;
function saveDrafts() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => store.setState('drafts', S.drafts).catch(() => toast('تعذّر حفظ الطلب المفتوح', 'err')), 250);
}

const editing = () => !!S.edit && route().name === 'edit';
const itemById = (id) => S.menu.items.find((i) => i.id === id) || (editing() ? S.edit.extra[id] : undefined);
// an edited order keeps the prices it was sold at; newly added items take today's price
const priceOf = (item, mode) => {
  if (editing() && S.edit.prices[item.id] !== undefined) return S.edit.prices[item.id];
  return Number(item[mode === 'hall' ? 'hall' : 'takeaway']) || 0;
};

function draftFor(mode, table) {
  if (table === EDIT) return S.edit.d;
  if (mode === 'takeaway') return S.drafts.takeaway;
  if (!S.drafts.hall[table]) S.drafts.hall[table] = { lines: [], openedAt: 0, note: '' };
  return S.drafts.hall[table];
}
function linesTotal(lines, mode) {
  return lines.reduce((a, l) => { const it = itemById(l.id); return a + (it ? priceOf(it, mode) * l.qty : 0); }, 0);
}
const linesCount = (lines) => lines.reduce((a, l) => a + l.qty, 0);

/* ============================================================
   shell: top bar, toast, modal
   ============================================================ */
const app = $('#app');
const view = $('#view');

function topbar() {
  const r = route();
  const crumbs = { home: '', hall: 'الصالة', takeaway: 'السفري', archive: 'الأرشيف', settings: 'الإعدادات' };
  let crumb = crumbs[r.name] || '';
  if (r.name === 'hall' && r.table) crumb = `الصالة · طاولة ${r.table}`;
  const bar = $('#top');
  bar.replaceChildren(
    h('div.top-start', null,
      r.name !== 'home' ? h('button.icon-btn', { 'aria-label': 'رجوع', html: I.back, onclick: goBack }) : null,
      h('a.brand', { href: '#/home' }, h('span.brand-name', { text: S.settings.name }), h('span.brand-sub', { text: 'نظام الكاشير' })),
      crumb ? h('span.crumb', null, h('i.crumb-dia'), crumb) : null),
    h('div.top-end', null,
      h('button.printer-pill' + (printer.isConnected() ? '.on' : ''), {
        onclick: () => go('#/settings'), title: 'الطابعة',
      }, h('span.dot'), h('span', { html: I.print }), h('span.pill-label', { text: printer.isConnected() ? 'الطابعة متصلة' : 'غير متصلة' })),
      h('button.icon-btn' + (r.name === 'archive' ? '.active' : ''), { 'aria-label': 'الأرشيف', title: 'الأرشيف', html: I.archive, onclick: () => go('#/archive') }),
      h('button.icon-btn' + (r.name === 'settings' ? '.active' : ''), { 'aria-label': 'الإعدادات', title: 'الإعدادات', html: I.settings, onclick: () => go('#/settings') }),
      h('button.icon-btn', { 'aria-label': 'قفل', title: 'قفل', html: I.lock, onclick: lockNow })),
  );
}
printer.onChange(() => { if (store.isUnlocked()) topbar(); if (route().name === 'settings') render(); });

let toastTimer;
function toast(msg, kind = 'ok', action) {
  const t = $('#toast');
  t.className = `toast show ${kind}`;
  t.replaceChildren(h('span', { text: msg }));
  if (action) t.append(h('button', { text: action.label, onclick: () => { t.className = 'toast'; action.run(); } }));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, action ? 9000 : 3200);
}

let modalClose = null;
function modal(content, { cls = '', onClose } = {}) {
  closeModal();
  const root = $('#modal-root');
  const box = h('div.modal' + (cls ? '.' + cls : ''), { role: 'dialog', 'aria-modal': 'true' },
    h('button.modal-x', { 'aria-label': 'إغلاق', html: I.close, onclick: closeModal }), content);
  const wrap = h('div.modal-wrap', { onclick: (e) => { if (e.target === wrap) closeModal(); } }, box);
  root.replaceChildren(wrap);
  requestAnimationFrame(() => wrap.classList.add('in'));
  modalClose = onClose || null;
  const first = box.querySelector('[autofocus]');
  if (first) setTimeout(() => first.focus(), 60);
  return box;
}
function closeModal() {
  const root = $('#modal-root');
  if (root.firstChild) { root.replaceChildren(); if (modalClose) modalClose(); modalClose = null; }
}
function confirmBox(title, text, okLabel, danger = false) {
  return new Promise((resolve) => {
    let done = false;
    const fin = (v) => { if (!done) { done = true; resolve(v); } };
    modal(h('div.confirm', null,
      h('h3', { text: title }), h('p', { text }),
      h('div.row-btns', null,
        h('button.btn' + (danger ? '.danger' : '.gold'), { text: okLabel, onclick: () => { fin(true); closeModal(); } }),
        h('button.btn.ghost', { text: 'تراجع', onclick: () => { fin(false); closeModal(); } }))),
    { cls: 'small', onClose: () => fin(false) });
  });
}

/* ============================================================
   router
   ============================================================ */
function route() {
  const p = (location.hash || '#/home').slice(2).split('/');
  const name = ['home', 'hall', 'takeaway', 'archive', 'settings', 'edit'].includes(p[0]) ? p[0] : 'home';
  const table = name === 'hall' && TABLES.includes(p[1]) ? p[1] : null;
  return { name, table };
}
const go = (hash) => { if (location.hash !== hash) location.hash = hash; else render(); };
function goBack() {
  const r = route();
  if (r.name === 'hall' && r.table) go('#/hall'); else if (r.name === 'edit') go('#/archive'); else go('#/home');
}
window.addEventListener('hashchange', () => { closeModal(); S.sheetOpen = false; S.selecting = false; S.selected.clear(); render(); });

function render() {
  if (!store.isUnlocked()) return;
  topbar();
  const r = route();
  const key = location.hash;
  const keep = key === lastKey ? { v: view.scrollTop, l: ($('.panel-scroll') || {}).scrollTop || 0, m: ($('.menu-col') || {}).scrollTop || 0 } : null;
  lastKey = key;
  app.dataset.view = r.name;
  view.replaceChildren();
  if (r.name === 'home') viewHome();
  else if (r.name === 'hall' && !r.table) viewTables();
  else if (r.name === 'hall') viewOrder('hall', r.table);
  else if (r.name === 'takeaway') viewOrder('takeaway');
  else if (r.name === 'archive') viewArchive();
  else if (r.name === 'edit') { if (S.edit) viewOrder(S.edit.mode, EDIT); else { go('#/archive'); return; } }
  else if (r.name === 'settings') viewSettings();
  view.scrollTop = keep ? keep.v : 0;
  if (keep) { const l = $('.panel-scroll'); if (l) l.scrollTop = keep.l; const m = $('.menu-col'); if (m) m.scrollTop = keep.m; }
}
let lastKey = '';

/* ============================================================
   home
   ============================================================ */
function viewHome() {
  const open = Object.entries(S.drafts.hall).filter(([, d]) => d.lines.length).length;
  const tk = S.drafts.takeaway.lines.length;
  const card = (key, title, sub, img, badge) => h('a.mode-card', { href: `#/${key}` },
    h('img', { src: img, alt: '', loading: 'eager' }),
    h('span.mode-shade'),
    h('span.mode-band'),
    h('span.mode-body', null,
      h('span.mode-icon', { html: key === 'hall' ? I.table : I.bag }),
      h('span.mode-title', { text: title }),
      h('span.mode-sub', { text: sub }),
      badge ? h('span.mode-badge', { text: badge }) : null));
  const stats = h('div.home-stats', null, h('span.muted', { text: 'جارٍ حساب موجز اليوم…' }));
  view.append(h('section.home', null,
    h('div.home-head', null,
      h('h1.ruqaa', { text: S.settings.name }),
      h('div.orn', { html: ORNAMENT }),
      h('p.muted', { text: `${fmtDate(Date.now())} · اختر القسم` })),
    h('div.mode-grid', null,
      card('hall', 'صالة', '٩ طاولات · أسعار الصالة', 'img/scene-courtyard-480.webp', open ? `${open} طاولة مفتوحة` : ''),
      card('takeaway', 'سفري', 'دلفري أو استلام · أسعار السفري', 'img/scene-terrace-480.webp', tk ? 'طلب قيد التحضير' : '')),
    stats));
  store.ordersByDay(dayKey()).then((orders) => {
    const st = computeStats(orders);
    stats.replaceChildren(
      statTile('عدد الطلبات', num(st.count), false, I.receipt),
      h('a.stat.link', { href: '#/archive' }, h('span', { html: I.archive }), h('b', { text: 'الأرشيف' })));
  });
}
const statTile = (label, value, gold, icon) => h('div.stat' + (gold ? '.gold' : ''), null,
  icon ? h('i.stat-ic', { html: icon }) : null, h('span', { text: label }), h('b', { text: value }));

/* ============================================================
   tables
   ============================================================ */
function viewTables() {
  const grid = h('div.tables');
  for (const t of TABLES) {
    const d = S.drafts.hall[t];
    const busy = d && d.lines.length;
    grid.append(h('a.table' + (busy ? '.busy' : ''), { href: `#/hall/${t}` },
      h('span.table-dia', { html: DIAMOND }),
      h('span.table-name', { text: t }),
      h('span.table-state', { text: busy ? `${linesCount(d.lines)} صنف · ${money(linesTotal(d.lines, 'hall'))}` : 'فارغة' }),
      busy ? h('span.table-time', null, h('span', { html: I.clock }), fmtTime(d.openedAt)) : null));
  }
  view.append(h('section.page', null,
    h('div.page-title', null, h('h2', { text: 'اختر الطاولة' }), h('span.dash')),
    grid));
}

/* ============================================================
   order screen (hall + takeaway)
   ============================================================ */
function viewOrder(mode, table) {
  const d = draftFor(mode, table);
  const items = S.menu.items.filter((i) => i.on !== false);
  const cats = S.menu.categories.filter((c) => items.some((i) => i.cat === c.id));
  if (S.cat !== 'all' && !cats.some((c) => c.id === S.cat)) S.cat = 'all';

  const tabs = h('div.cat-tabs', { role: 'tablist' },
    [{ id: 'all', name: 'الكل' }, ...cats].map((c) => h('button.cat-tab' + (S.cat === c.id ? '.on' : ''), {
      role: 'tab', text: c.name, onclick: () => { S.cat = c.id; render(); },
    })));
  const grid = h('div.dishes');
  for (const it of items.filter((i) => S.cat === 'all' || i.cat === S.cat)) {
    const line = d.lines.find((l) => l.id === it.id);
    grid.append(h('button.dish' + (line ? '.in' : ''), { onclick: () => qtyModal(mode, table, it) },
      h('span.dish-img', null, it.img ? h('img', { src: it.img, alt: '', loading: 'lazy', decoding: 'async' }) : h('span.dish-ph', { html: DIAMOND })),
      line ? h('span.dish-qty', { text: line.qty }) : null,
      h('span.dish-name', { text: it.name }),
      it.en ? h('span.dish-en', { text: it.en }) : null,
      h('span.dish-price', { text: money(priceOf(it, mode)) })));
  }

  const panel = orderPanel(mode, table, d);
  const count = linesCount(d.lines);
  const sheetBar = h('button.sheet-bar', { onclick: () => { S.sheetOpen = true; app.classList.add('sheet'); } },
    h('span.sheet-count', { text: count }),
    h('span', { text: count ? 'عرض الطلب' : 'الطلب فارغ' }),
    h('b', { text: money(linesTotal(d.lines, mode)) }));

  app.classList.toggle('sheet', S.sheetOpen);
  view.append(h('section.order-screen', null,
    h('div.menu-col', null,
      h('div.page-title', null,
        h('h2', { text: table === EDIT ? `تعديل الطلب \u2066#${S.edit.order.no}\u2069` : mode === 'hall' ? `طاولة ${table}` : 'طلب سفري' }),
        h('span.dash'),
        h('span.price-note', { text: table === EDIT ? (mode === 'hall' ? `صالة · ${S.edit.order.table}` : 'سفري') : mode === 'hall' ? 'أسعار الصالة' : 'أسعار السفري' })),
      tabs, grid),
    panel,
    sheetBar));
}

function setQty(mode, table, id, qty) {
  const d = draftFor(mode, table);
  const i = d.lines.findIndex((l) => l.id === id);
  if (qty <= 0) { if (i >= 0) d.lines.splice(i, 1); }
  else if (i >= 0) d.lines[i].qty = qty;
  else d.lines.push({ id, qty });
  if (table === EDIT) return;
  if (mode === 'hall') {
    if (d.lines.length && !d.openedAt) d.openedAt = Date.now();
    if (!d.lines.length) delete S.drafts.hall[table];
  }
  saveDrafts();
}

function qtyModal(mode, table, it) {
  const d = draftFor(mode, table);
  const line = d.lines.find((l) => l.id === it.id);
  let q = line ? line.qty : 1;
  const price = priceOf(it, mode);
  const qEl = h('output.q', { text: q });
  const totalEl = h('b', { text: money(price * q) });
  const set = (v) => { q = Math.max(1, Math.min(99, v)); qEl.textContent = q; totalEl.textContent = money(price * q); chips.forEach((c, i) => c.classList.toggle('on', i + 1 === q)); };
  const chips = [1, 2, 3, 4, 5, 6].map((n) => h('button.chip', { text: n, onclick: () => set(n) }));
  const box = modal(h('div.qty', null,
    h('div.qty-img', null, it.img ? h('img', { src: it.img, alt: '' }) : h('span.dish-ph', { html: DIAMOND })),
    h('h3.qty-name', { text: it.name }),
    it.en ? h('p.qty-en', { text: it.en }) : null,
    h('p.qty-price', { text: `${money(price)} للواحد` }),
    h('div.stepper.big', null,
      h('button', { 'aria-label': 'زيادة', html: I.plus, onclick: () => set(q + 1) }),
      qEl,
      h('button', { 'aria-label': 'إنقاص', html: I.minus, onclick: () => set(q - 1) })),
    h('div.chips', null, chips),
    h('div.qty-total', null, h('span', { text: 'المجموع' }), totalEl),
    h('div.row-btns', null,
      h('button.btn.gold.wide', { text: line ? 'تحديث الطلب' : 'إضافة إلى الطلب', autofocus: true, onclick: () => { setQty(mode, table, it.id, q); closeModal(); render(); } }),
      line ? h('button.btn.ghost.danger-text', { html: I.trash, 'aria-label': 'حذف من الطلب', onclick: () => { setQty(mode, table, it.id, 0); closeModal(); render(); } }) : null)),
  { cls: 'sheet-modal' });
  set(q);
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); box.querySelector('.btn.gold').click(); }
    else if (e.key === '+' || e.key === 'ArrowUp') set(q + 1);
    else if (e.key === '-' || e.key === 'ArrowDown') set(q - 1);
    else if (/^[1-9]$/.test(e.key)) set(Number(e.key));
  });
}

function orderPanel(mode, table, d) {
  const total = linesTotal(d.lines, mode);
  const list = h('div.lines');
  if (!d.lines.length) {
    list.append(h('div.empty', null, h('span', { html: DIAMOND }), h('p', { text: 'اضغط على الأطباق لإضافتها إلى الطلب' })));
  }
  for (const l of d.lines) {
    const it = itemById(l.id);
    if (!it) continue;
    const p = priceOf(it, mode);
    list.append(h('div.line', null,
      h('button.line-main', { onclick: () => qtyModal(mode, table, it) },
        h('span.line-img', null, it.img ? h('img', { src: it.img, alt: '' }) : null),
        h('span.line-text', null, h('b', { text: it.name }), h('small', { text: `${money(p)} × ${l.qty}` }))),
      h('div.stepper', null,
        h('button', { 'aria-label': 'زيادة', html: I.plus, onclick: () => { setQty(mode, table, l.id, l.qty + 1); render(); } }),
        h('output', { text: l.qty }),
        h('button', { 'aria-label': 'إنقاص', html: I.minus, onclick: () => { setQty(mode, table, l.id, l.qty - 1); render(); } })),
      h('span.line-total', { text: num(p * l.qty) })));
  }

  const fields = mode === 'takeaway' ? takeawayFields(d) : null;
  const head = h('div.panel-head', null,
    h('button.sheet-close', { 'aria-label': 'إخفاء الطلب', html: I.close, onclick: () => { S.sheetOpen = false; app.classList.remove('sheet'); } }),
    h('h3', { text: table === EDIT ? `تعديل الطلب \u2066#${S.edit.order.no}\u2069` : mode === 'hall' ? `طلب الطاولة ${table}` : 'طلب السفري' }),
    table === EDIT ? h('span.muted', null, h('span', { html: I.clock }), ` طُبع ${fmtTime(S.edit.order.createdAt)}`) : null,
    mode === 'hall' && table !== EDIT && d.openedAt ? h('span.muted', null, h('span', { html: I.clock }), ` فُتحت ${fmtTime(d.openedAt)}`) : null,
    h('div.orn', { html: ORNAMENT }));

  const note = h('label.field.compact', null, h('span.f-ic', { html: I.note }),
    h('input', { type: 'text', placeholder: 'ملاحظة على الطلب (اختياري)', value: d.note || '', maxlength: 80,
      oninput: (e) => { d.note = cleanText(e.target.value); saveDrafts(); } }));

  return h('aside.panel', null, head,
    h('div.panel-scroll', null, list, h('div.panel-fields', null, fields, note)),
    h('div.panel-foot', null,
      h('div.total', null, h('span', { text: 'المجموع' }), h('b', { text: money(total) })),
      table === EDIT ? h('div.row-btns', null,
        h('button.btn.gold.wide.print-btn', { disabled: !d.lines.length, onclick: () => saveEdit(true) },
          h('span', { html: I.print }), 'حفظ التعديل وطباعة'),
        h('button.btn.ghost', { 'aria-label': 'حفظ بدون طباعة', title: 'حفظ بدون طباعة', html: I.check, disabled: !d.lines.length, onclick: () => saveEdit(false) }),
        h('button.btn.ghost', { 'aria-label': 'إلغاء التعديل', title: 'إلغاء التعديل', html: I.close, onclick: cancelEdit })) :
      h('div.row-btns', null,
        h('button.btn.gold.wide.print-btn', { disabled: !d.lines.length, onclick: () => finalize(mode, table) },
          h('span', { html: I.print }), 'طباعة وحفظ'),
        h('button.btn.ghost', { 'aria-label': 'مسح الطلب', title: 'مسح الطلب', html: I.erase, disabled: !d.lines.length, onclick: async () => {
          if (!(await confirmBox('مسح الطلب؟', 'ستُحذف كل الأصناف من هذا الطلب.', 'مسح', true))) return;
          if (mode === 'hall') delete S.drafts.hall[table]; else S.drafts.takeaway = emptyTakeaway();
          saveDrafts(); render();
        } }))));
}

function seg(options, value, onpick) {
  return h('div.seg', { role: 'radiogroup' }, options.map(([v, label, icon]) => h('button' + (v === value ? '.on' : ''), {
    role: 'radio', 'aria-checked': v === value ? 'true' : 'false', onclick: () => onpick(v),
  }, icon ? h('span', { html: icon }) : null, label)));
}

function takeawayFields(d) {
  const reRender = () => render();
  const phone = h('label.field', null, h('span.f-ic', { html: I.phone }),
    h('input', { type: 'tel', inputmode: 'tel', placeholder: 'رقم الزبون (اختياري)', value: d.phone, maxlength: 20, autocomplete: 'off',
      oninput: (e) => { d.phone = cleanPhone(e.target.value); saveDrafts(); } }));
  const time = h('div.field-group', null,
    h('span.fg-label', null, h('span', { html: I.clock }), 'وقت التسليم'),
    seg([['now', 'فوراً'], ['at', 'وقت محدد']], d.due, (v) => { d.due = v; if (v === 'at' && !d.dueAt) { const t = new Date(Date.now() + 30 * 60e3); d.dueAt = `${String(t.getHours()).padStart(2, '0')}:${String(Math.ceil(t.getMinutes() / 5) * 5 % 60).padStart(2, '0')}`; } saveDrafts(); reRender(); }),
    d.due === 'at' ? h('input.time', { type: 'time', value: d.dueAt, step: 300, oninput: (e) => { d.dueAt = e.target.value; saveDrafts(); } }) : null);
  const kind = h('div.field-group', null,
    h('span.fg-label', null, h('span', { html: d.fulfil === 'delivery' ? I.delivery : I.pickup }), 'نوع الطلب'),
    seg([['pickup', 'يستلم من المطعم', I.pickup], ['delivery', 'دلفري', I.delivery]], d.fulfil, (v) => { d.fulfil = v; saveDrafts(); reRender(); }),
    d.fulfil === 'delivery' ? h('label.field', null, h('span.f-ic', { html: I.pin }),
      h('input', { type: 'text', placeholder: 'عنوان التوصيل', value: d.address, maxlength: 120,
        oninput: (e) => { d.address = cleanText(e.target.value, 120); saveDrafts(); } })) : null);
  const debt = h('div.field-group.debt' + (d.debt ? '.on' : ''), null,
    h('label.switch', null,
      h('input', { type: 'checkbox', checked: d.debt, onchange: (e) => { d.debt = e.target.checked; if (d.debt && !d.debtPhone) d.debtPhone = d.phone; saveDrafts(); reRender(); } }),
      h('span.track'), h('span', { html: I.debt }), h('span', { text: 'تسجيل الطلب كدين' })),
    d.debt ? h('div.debt-fields', null,
      h('label.field', null, h('span.f-ic', { html: I.user }),
        h('input', { type: 'text', placeholder: 'اسم الزبون (مطلوب)', value: d.debtName, maxlength: 60,
          oninput: (e) => { d.debtName = cleanText(e.target.value, 60); saveDrafts(); } })),
      h('label.field', null, h('span.f-ic', { html: I.phone }),
        h('input', { type: 'tel', inputmode: 'tel', placeholder: 'رقم هاتف المدين', value: d.debtPhone, maxlength: 20,
          oninput: (e) => { d.debtPhone = cleanPhone(e.target.value); saveDrafts(); } })),
      h('p.muted.small', { text: `تاريخ الدين: ${fmtDate(Date.now())}` })) : null);
  return h('div.tk-fields', null, phone, time, kind, debt);
}

/* ============================================================
   print + archive an order
   ============================================================ */
let busy = false;

// Pick a printer. In the Android app: paired classic-Bluetooth printers (POS-5810, PT-210…)
// plus a BLE search. Elsewhere: the browser's BLE chooser. Resolves true when connected.
async function pickPrinter() {
  if (!printer.hasClassic()) {
    try { await printer.connect(); return true; }
    catch (e) { if (e && e.name !== 'NotFoundError') toast('تعذّر الاتصال بالطابعة', 'err'); return false; }
  }
  let list = [], err = '';
  try { list = await printer.listPaired(); }
  catch (e) {
    const c = e && (e.code || e.message || '');
    err = /OFF|off/.test(c) ? 'البلوتوث مطفأ. شغّله من إعدادات الهاتف ثم أعد المحاولة.'
      : /PERMISSION|denied/i.test(c) ? 'لم يُسمح للتطبيق باستخدام البلوتوث. اسمح بإذن «الأجهزة القريبة» من إعدادات التطبيق.'
      : 'تعذّر قراءة أجهزة البلوتوث.';
  }
  return new Promise((resolve) => {
    let done = false;
    const fin = (v) => { if (!done) { done = true; resolve(v); } };
    const status = h('p.muted.small', { text: '' });
    const go = async (btn, fn) => {
      if (btn.disabled) return;
      btn.disabled = true; status.textContent = 'جارٍ الاتصال…';
      try { await fn(); modalClose = null; closeModal(); toast('تم الاتصال بالطابعة'); fin(true); }
      catch (e) {
        btn.disabled = false;
        status.textContent = e && e.name === 'NotFoundError' ? '' : 'تعذّر الاتصال. تأكد أن الطابعة مشغّلة وقريبة ثم أعد المحاولة.';
      }
    };
    const items = list.map((d) => {
      const b = h('button.pick-dev', { type: 'button' },
        h('span', { html: I.print }),
        h('span.pick-name', null, h('b', { text: d.name || 'جهاز بدون اسم' }), h('small', { dir: 'ltr', text: d.address })));
      b.onclick = () => go(b, () => printer.connectClassic(d.address, d.name));
      return b;
    });
    const bleBtn = h('button.btn.ghost', { type: 'button' }, h('span', { html: I.bt }), 'بحث عن طابعة BLE');
    bleBtn.onclick = () => go(bleBtn, () => printer.connect());
    modal(h('div.confirm.picker', null,
      h('span.big-ic', { html: I.bt }),
      h('h3', { text: 'اختر الطابعة' }),
      err ? h('p.warn', { text: err }) : null,
      !err && !list.length ? h('p', { text: 'لا توجد أجهزة مقترنة. افتح إعدادات البلوتوث في الهاتف، شغّل الطابعة واقترن بها (الرمز غالباً 0000 أو 1234)، ثم ارجع إلى هنا.' }) : null,
      items.length ? h('div.pick-list', null, items) : null,
      status,
      h('div.col-btns', null, bleBtn)),
    { cls: 'small', onClose: () => fin(false) });
  });
}

async function ensurePrinter() {
  if (printer.isConnected()) return 'ble';
  if (await printer.reconnect()) return 'ble';
  return new Promise((resolve) => {
    let done = false;
    const fin = (v) => { if (!done) { done = true; resolve(v); } };
    const ble = printer.supported();
    modal(h('div.confirm', null,
      h('span.big-ic', { html: I.bt }),
      h('h3', { text: 'الطابعة غير متصلة' }),
      h('p', { text: ble ? 'شغّل الطابعة ثم اضغط «اتصال بالطابعة» واخترها من القائمة.' : 'هذا المتصفح لا يدعم البلوتوث. استخدم Chrome على أندرويد للطباعة المباشرة، أو اطبع عبر النظام.' }),
      h('div.col-btns', null,
        ble ? h('button.btn.gold', { onclick: async () => {
          if (printer.hasClassic()) { modalClose = null; fin(await pickPrinter() ? 'ble' : null); return; }
          if (await pickPrinter()) { fin('ble'); closeModal(); }
        } }, h('span', { html: I.bt }), 'اتصال بالطابعة') : null,
        printer.isNativeApp() ? null : h('button.btn.ghost', { text: 'طباعة عبر النظام', onclick: () => { fin('system'); closeModal(); } }),
        h('button.btn.ghost', { text: 'حفظ في الأرشيف بدون طباعة', onclick: () => { fin('none'); closeModal(); } }))),
    { cls: 'small', onClose: () => fin(null) });
  });
}

function validate(mode, d) {
  if (!d.lines.length) return 'الطلب فارغ';
  if (mode === 'takeaway') {
    if (d.due === 'at' && !/^\d{2}:\d{2}$/.test(d.dueAt)) return 'حدّد وقت التسليم';
    if (d.debt && !d.debtName) return 'اكتب اسم الزبون لتسجيل الدين';
  }
  return '';
}

async function finalize(mode, table) {
  if (busy) return;
  const d = draftFor(mode, table);
  const err = validate(mode, d);
  if (err) { toast(err, 'err'); return; }
  busy = true;
  try {
    const how = await ensurePrinter();
    if (!how) return;

    const now = Date.now();
    const day = dayKey(now);
    if (S.counter.day !== day) S.counter = { day, n: 0 };
    S.counter.n += 1;
    await store.setState('counter', S.counter);

    const lines = d.lines.map((l) => { const it = itemById(l.id); return it ? { id: it.id, name: it.name, price: priceOf(it, mode), qty: l.qty } : null; }).filter(Boolean);
    const order = {
      id: uid(), no: S.counter.n, day, createdAt: now, mode,
      table: mode === 'hall' ? table : null,
      lines, total: lines.reduce((a, l) => a + l.price * l.qty, 0),
      note: d.note || '',
    };
    if (mode === 'takeaway') {
      order.customer = { phone: d.phone, address: d.fulfil === 'delivery' ? d.address : '' };
      order.fulfil = d.fulfil;
      order.dueTime = d.due === 'at' ? timeToday(d.dueAt) : null;
      if (d.debt) order.debt = { name: d.debtName, phone: d.debtPhone || d.phone, date: now, paid: false, paidAt: null };
    }
    await store.putOrder(order);

    if (mode === 'hall') delete S.drafts.hall[table]; else S.drafts.takeaway = emptyTakeaway();
    await store.setState('drafts', S.drafts);
    S.sheetOpen = false; app.classList.remove('sheet');
    if (mode === 'hall') go('#/hall'); else render();

    await printOrder(order, how);
  } finally {
    busy = false;
  }
}

/* ---------- edit an order after printing ---------- */
const EDIT = '@edit';
const hhmm = (t) => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

function startEdit(o) {
  const prices = {}, extra = {};
  for (const l of o.lines) {
    prices[l.id] = l.price;
    if (!S.menu.items.some((i) => i.id === l.id)) extra[l.id] = { id: l.id, cat: '', name: l.name, en: '', img: '', hall: l.price, takeaway: l.price, on: false };
  }
  const d = { lines: o.lines.map((l) => ({ id: l.id, qty: l.qty })), note: o.note || '' };
  if (o.mode === 'takeaway') {
    Object.assign(d, {
      phone: (o.customer && o.customer.phone) || '', address: (o.customer && o.customer.address) || '',
      fulfil: o.fulfil || 'pickup', due: o.dueTime ? 'at' : 'now', dueAt: o.dueTime ? hhmm(o.dueTime) : '',
      debt: !!o.debt, debtName: o.debt ? o.debt.name : '', debtPhone: o.debt ? o.debt.phone || '' : '',
    });
  }
  S.edit = { order: o, mode: o.mode, d, prices, extra };
  closeModal();
  go('#/edit');
}

async function cancelEdit() {
  if (!S.edit) return;
  if (!(await confirmBox('إلغاء التعديل؟', 'يبقى الطلب كما كان قبل التعديل.', 'إلغاء التعديل', true))) return;
  S.edit = null; S.sheetOpen = false; app.classList.remove('sheet');
  go('#/archive');
}

async function saveEdit(print) {
  if (busy || !S.edit) return;
  const { order: o, mode, d } = S.edit;
  const err = validate(mode, d);
  if (err) { toast(err, 'err'); return; }
  busy = true;
  try {
    const how = print ? await ensurePrinter() : 'none';
    if (!how) return;
    const lines = d.lines.map((l) => { const it = itemById(l.id); return it ? { id: it.id, name: it.name, price: priceOf(it, mode), qty: l.qty } : null; }).filter(Boolean);
    const now = Date.now();
    o.lines = lines;
    o.total = lines.reduce((a, l) => a + l.price * l.qty, 0);
    o.note = d.note || '';
    if (mode === 'takeaway') {
      o.customer = { phone: d.phone, address: d.fulfil === 'delivery' ? d.address : '' };
      o.fulfil = d.fulfil;
      if (d.due !== 'at') o.dueTime = null;
      else if (!o.dueTime || hhmm(o.dueTime) !== d.dueAt) {
        // the chosen time on the order's own day (or the next morning, as when it was taken)
        const [hh, mm] = d.dueAt.split(':').map(Number);
        const t = new Date(o.createdAt); t.setHours(hh, mm, 0, 0);
        if (t.getTime() < o.createdAt - 3600e3) t.setDate(t.getDate() + 1);
        o.dueTime = t.getTime();
      }
      if (d.debt) {
        if (o.debt) { o.debt.name = d.debtName; o.debt.phone = d.debtPhone || d.phone; }
        else o.debt = { name: d.debtName, phone: d.debtPhone || d.phone, date: now, paid: false, paidAt: null };
      } else if (o.debt && !o.debt.paid) delete o.debt;
    }
    o.editedAt = now;
    o.edits = (o.edits || 0) + 1;
    await store.putOrder(o);
    S.edit = null; S.sheetOpen = false; app.classList.remove('sheet');
    go('#/archive');
    if (how === 'none') toast(`حُفظ تعديل الطلب #${o.no}`);
    else await printOrder(o, how);
  } finally {
    busy = false;
  }
}

async function printOrder(order, how) {
  await fontsReady();
  let imgs = null;
  if (S.settings.receiptImages !== false) {
    imgs = await loadImages(order.lines, (id) => { const it = S.menu.items.find((i) => i.id === id); return it && it.img; });
  }
  const canvas = renderOrder(order, S.settings, imgs);
  if (how === 'none') { toast(`حُفظ الطلب #${order.no} في الأرشيف`); return; }
  if (how === 'system') { systemPrint(canvas); toast(`حُفظ الطلب #${order.no} في الأرشيف`); return; }
  try {
    toast(`جارٍ طباعة الطلب #${order.no}…`, 'info');
    await printer.printCanvas(canvas, S.settings);
    toast(`تمت الطباعة · حُفظ الطلب #${order.no} في الأرشيف`);
  } catch (e) {
    if (e && e.message === 'niimbot') { toast('طابعة NIIMBOT غير مدعومة للوصولات. الطلب محفوظ في الأرشيف', 'err'); return; }
    toast(`لم تتم الطباعة. الطلب #${order.no} محفوظ في الأرشيف`, 'err', { label: 'إعادة الطباعة', run: () => reprint(order) });
  }
}

async function reprint(order) {
  const how = await ensurePrinter();
  if (how && how !== 'none') await printOrder(order, how);
}

function systemPrint(canvas) {
  const area = $('#print-area');
  area.replaceChildren(h('img', { src: canvas.toDataURL('image/png'), alt: '' }));
  document.documentElement.style.setProperty('--paper', `${S.settings.paper}mm`);
  setTimeout(() => window.print(), 50);
}

/* ============================================================
   archive
   ============================================================ */
function computeStats(orders) {
  const st = { count: 0, total: 0, hall: 0, hallCount: 0, take: 0, takeCount: 0, pickup: 0, pickupCount: 0, delivery: 0, deliveryCount: 0, debt: 0, debtCount: 0, items: [] };
  const per = new Map();
  for (const o of orders) {
    if (o.canceled) continue;
    st.count++; st.total += o.total;
    if (o.mode === 'hall') { st.hall += o.total; st.hallCount++; } else {
      st.take += o.total; st.takeCount++;
      if (o.fulfil === 'delivery') { st.delivery += o.total; st.deliveryCount++; } else { st.pickup += o.total; st.pickupCount++; }
    }
    if (o.debt) { st.debt += o.total; st.debtCount++; }
    for (const l of o.lines) {
      const p = per.get(l.name) || { name: l.name, qty: 0, amount: 0 };
      p.qty += l.qty; p.amount += l.price * l.qty; per.set(l.name, p);
    }
  }
  st.items = [...per.values()].sort((a, b) => b.amount - a.amount);
  return st;
}

function orderSummaryText(o) {
  return o.lines.map((l) => `${l.qty}× ${l.name}`).join('، ');
}
function modeTag(o) {
  if (o.mode === 'hall') return h('span.tag', null, h('span', { html: I.table }), `صالة ${o.table}`);
  return h('span.tag.tk', null, h('span', { html: o.fulfil === 'delivery' ? I.delivery : I.pickup }), o.fulfil === 'delivery' ? 'سفري · دلفري' : 'سفري · استلام');
}

const canMarkDebt = (o) => !o.debt && !o.canceled;

function orderCard(o, onChange) {
  const sel = S.selecting;
  const picked = S.selected.has(o.id);
  const onclick = () => {
    if (!sel) return orderModal(o, onChange);
    if (!canMarkDebt(o)) return toast(o.canceled ? 'الطلب ملغى' : 'هذا الطلب مسجّل كدين مسبقاً', 'err');
    if (picked) S.selected.delete(o.id); else S.selected.add(o.id);
    onChange();
  };
  return h('button.order-card' + (o.canceled ? '.canceled' : '') + (sel ? '.selectable' : '') + (picked ? '.picked' : '') + (sel && !canMarkDebt(o) ? '.locked' : ''), { onclick },
    sel ? h('span.oc-check', { html: picked ? I.check : '' }) : null,
    h('span.oc-no', null, h('span', { html: I.receipt }), h('b', { text: o.no })),
    h('span.oc-body', null,
      h('span.oc-top', null, modeTag(o), h('span.muted', { text: fmtTime(o.createdAt) }),
        o.debt ? h('span.tag.debt' + (o.debt.paid ? '.paid' : ''), { text: o.debt.paid ? 'دين مسدد' : `دين · ${o.debt.name}` }) : null,
        o.canceled ? h('span.tag.cancel', { text: 'ملغى' }) : null,
        o.editedAt ? h('span.tag.edited', { text: 'معدّل' }) : null),
      h('span.oc-items', { text: orderSummaryText(o) })),
    h('b.oc-total', { text: money(o.total) }));
}

function orderModal(o, onChange) {
  const rows = [
    ['رقم الطلب', `#${o.no}`],
    ['التاريخ', `${fmtDate(o.createdAt)} · ${fmtTime(o.createdAt)}`],
  ];
  if (o.editedAt) rows.push(['آخر تعديل', `${fmtDate(o.editedAt)} · ${fmtTime(o.editedAt)}`]);
  if (o.mode === 'takeaway') {
    rows.push(['نوع الطلب', o.fulfil === 'delivery' ? 'دلفري' : 'يستلم من المطعم']);
    if (o.customer.phone) rows.push(['رقم الزبون', o.customer.phone]);
    rows.push(['وقت التسليم', o.dueTime ? `${fmtDate(o.dueTime)} · ${fmtTime(o.dueTime)}` : 'فوراً']);
    if (o.customer.address) rows.push(['العنوان', o.customer.address]);
  }
  if (o.note) rows.push(['ملاحظة', o.note]);
  if (o.debt) {
    rows.push(['المدين', o.debt.name]);
    if (o.debt.phone) rows.push(['هاتف المدين', o.debt.phone]);
    rows.push(['تاريخ الدين', fmtDate(o.debt.date)]);
    rows.push(['الحالة', o.debt.paid ? `مسدد في ${fmtDate(o.debt.paidAt)}` : 'غير مسدد']);
  }
  const upd = async (fn, msg) => { fn(o); await store.putOrder(o); closeModal(); toast(msg); onChange && onChange(); };
  modal(h('div.order-detail', null,
    h('div.od-head', null, modeTag(o), h('h3', { text: `طلب #${o.no}` })),
    h('dl.kv', null, rows.map(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })])),
    h('div.od-lines', null, o.lines.map((l) => h('div.od-line', null,
      h('span', { text: `${l.qty}× ${l.name}` }), h('span.muted', { text: money(l.price) }), h('b', { text: num(l.price * l.qty) })))),
    h('div.total', null, h('span', { text: 'المجموع' }), h('b', { text: money(o.total) })),
    o.canceled ? h('p.warn', { text: 'هذا الطلب ملغى ولا يدخل في الحساب' }) : null,
    h('div.col-btns', null,
      h('button.btn.gold', { onclick: () => { closeModal(); reprint(o); } }, h('span', { html: I.print }), 'إعادة الطباعة'),
      !o.canceled ? h('button.btn.ghost', { onclick: () => startEdit(o) }, h('span', { html: I.note }), 'تعديل الطلب') : null,
      o.debt && !o.debt.paid && !o.canceled ? h('button.btn.ghost', { onclick: async () => {
        if (await confirmBox('تسديد الدين', `تأكيد استلام ${money(o.total)} من ${o.debt.name}؟`, 'تم التسديد')) {
          await upd((x) => { x.debt.paid = true; x.debt.paidAt = Date.now(); }, 'سُجّل تسديد الدين');
        }
      } }, h('span', { html: I.check }), 'تم تسديد الدين') : null,
      canMarkDebt(o) ? h('button.btn.ghost', { onclick: () => debtForm([o], onChange) }, h('span', { html: I.debt }), 'تسجيل الطلب كدين') : null,
      o.debt && !o.debt.paid && !o.canceled ? h('button.btn.ghost', { onclick: async () => {
        if (await confirmBox('إزالة الدين؟', 'يعود الطلب طلباً عادياً مدفوعاً.', 'إزالة الدين', true)) {
          await upd((x) => { delete x.debt; }, 'أُزيل الدين عن الطلب');
        }
      } }, h('span', { html: I.close }), 'إزالة علامة الدين') : null,
      !o.canceled ? h('button.btn.ghost.danger-text', { onclick: async () => {
        if (await confirmBox('إلغاء الطلب؟', 'يبقى الطلب في الأرشيف مع علامة «ملغى» ولا يدخل في مبيعات اليوم.', 'إلغاء الطلب', true)) {
          await upd((x) => { x.canceled = true; if (x.debt) x.debt.paid = true; }, 'أُلغي الطلب');
        }
      } }, h('span', { html: I.cancel }), 'إلغاء الطلب') : null)));
}

// mark one or more archived orders as debt (customer took the order and pays later)
function debtForm(orders, onDone) {
  const total = orders.reduce((a, o) => a + o.total, 0);
  const firstPhone = (orders.find((o) => o.customer && o.customer.phone) || {}).customer?.phone || '';
  const name = h('input', { type: 'text', maxlength: 60, placeholder: 'اسم الزبون', autofocus: true });
  const phone = h('input', { type: 'tel', inputmode: 'tel', maxlength: 20, placeholder: 'رقم الهاتف (اختياري)', value: firstPhone });
  const lab = (t, ic, el) => h('label.field', null, h('span.f-ic', { html: ic }), el);
  modal(h('div.form', null,
    h('span.big-ic.debt-big', { html: I.debt }),
    h('h3', { text: orders.length > 1 ? `تسجيل ${orders.length} طلبات كدين` : `تسجيل الطلب #${orders[0].no} كدين` }),
    h('div.debt-sum', null,
      orders.map((o) => h('span.tag', null, h('span', { html: I.receipt }), `${o.no}`)),
      h('b', { text: money(total) })),
    lab('الاسم', I.user, name), lab('الهاتف', I.phone, phone),
    h('p.muted.small', { text: `تاريخ الدين: ${fmtDate(Date.now())}` }),
    h('button.btn.gold.wide', { onclick: async () => {
      const n = cleanText(name.value, 60);
      if (!n) { toast('اكتب اسم الزبون', 'err'); name.focus(); return; }
      const ph = cleanPhone(phone.value);
      const now = Date.now();
      for (const o of orders) {
        o.debt = { name: n, phone: ph, date: now, paid: false, paidAt: null, later: true };
        await store.putOrder(o);
      }
      S.selecting = false; S.selected.clear();
      closeModal();
      toast(orders.length > 1 ? `سُجّلت ${orders.length} طلبات كدين على ${n}` : `سُجّل الطلب #${orders[0].no} كدين على ${n}`);
      onDone && onDone();
    } }, h('span', { html: I.check }), 'تسجيل الدين')), { cls: 'small' });
}

function viewArchive() {
  const body = h('div.archive-body');
  const tabs = h('div.cat-tabs', null,
    h('button.cat-tab' + (S.archiveTab === 'day' ? '.on' : ''), { text: 'موجز اليوم', onclick: () => { S.archiveTab = 'day'; render(); } }),
    h('button.cat-tab' + (S.archiveTab === 'debts' ? '.on' : ''), { text: 'الديون', onclick: () => { S.archiveTab = 'debts'; S.selecting = false; S.selected.clear(); render(); } }));
  view.append(h('section.page', null, h('div.page-title', null, h('h2', { text: 'الأرشيف' }), h('span.dash')), tabs, body));
  if (S.archiveTab === 'day') archiveDay(body); else archiveDebts(body);
}

// archive filter: hall / takeaway pickup / takeaway delivery
const KINDS = [
  { key: 'all', label: 'الكل', title: 'طلبات اليوم', icon: I.receipt, match: () => true },
  { key: 'hall', label: 'صالة', title: 'طلبات الصالة', icon: I.table, match: (o) => o.mode === 'hall' },
  { key: 'pickup', label: 'سفري استلام', title: 'سفري · الزبون يستلم', icon: I.pickup, match: (o) => o.mode === 'takeaway' && o.fulfil !== 'delivery' },
  { key: 'delivery', label: 'سفري دلفري', title: 'سفري · دلفري', icon: I.delivery, match: (o) => o.mode === 'takeaway' && o.fulfil === 'delivery' },
];

async function archiveDay(body) {
  const day = S.archiveDay;
  const shift = (n) => { const d = new Date(day + 'T12:00:00'); d.setDate(d.getDate() + n); S.archiveDay = dayKey(d.getTime()); render(); };
  const isToday = day === dayKey();
  const picker = h('div.day-picker', null,
    h('button.icon-btn', { 'aria-label': 'اليوم السابق', html: I.back, onclick: () => shift(-1) }),
    h('input', { type: 'date', value: day, max: dayKey(), onchange: (e) => { if (e.target.value) { S.archiveDay = e.target.value; render(); } } }),
    h('button.icon-btn', { 'aria-label': 'اليوم التالي', html: I.next, disabled: isToday, onclick: () => shift(1) }),
    !isToday ? h('button.btn.ghost.sm', { text: 'اليوم', onclick: () => { S.archiveDay = dayKey(); render(); } }) : null);
  body.append(picker);
  const orders = await store.ordersByDay(day);
  const st = computeStats(orders);
  const kind = KINDS.find((k) => k.key === S.archiveKind) || KINDS[0];
  const shown = orders.filter(kind.match);
  const put = (...k) => body.append(...k.filter((x) => x != null && x !== false));
  put(
    h('div.stats', null,
      statTile('إجمالي المبيعات', money(st.total), true, I.chart),
      statTile('عدد الطلبات', num(st.count), false, I.receipt),
      statTile(`الصالة · ${st.hallCount} طلب`, money(st.hall), false, I.table),
      statTile(`سفري استلام · ${st.pickupCount} طلب`, money(st.pickup), false, I.pickup),
      statTile(`سفري دلفري · ${st.deliveryCount} طلب`, money(st.delivery), false, I.delivery),
      statTile(`ديون · ${st.debtCount} طلب`, money(st.debt), false, I.debt),
      statTile('المقبوض نقداً', money(st.total - st.debt), false, I.cash)),
    st.items.length ? h('div.card.sold', null,
      h('h4', { text: 'الأصناف المباعة' }),
      st.items.map((it) => h('div.sold-row', null, h('span', { text: it.name }), h('span.muted', { text: `× ${it.qty}` }), h('b', { text: money(it.amount) })))) : null,
    h('div.row-btns.archive-actions', null,
      h('button.btn.gold', { disabled: !st.count, onclick: async () => {
        const how = await ensurePrinter();
        if (!how || how === 'none') return;
        await fontsReady();
        const c = renderSummary(day, st, S.settings);
        if (how === 'system') return systemPrint(c);
        try { await printer.printCanvas(c, S.settings); toast('طُبع موجز اليوم'); } catch { toast('تعذّرت الطباعة', 'err'); }
      } }, h('span', { html: I.print }), 'طباعة موجز اليوم')),
    orders.length ? h('div.kind-tabs', null, KINDS.map((k) => {
      const n = orders.filter(k.match).length;
      return h('button.kind-tab' + (S.archiveKind === k.key ? '.on' : ''), { type: 'button', 'aria-pressed': S.archiveKind === k.key ? 'true' : 'false',
        onclick: () => { S.archiveKind = k.key; render(); } },
        h('span.kt-ic', { html: k.icon }), h('span.kt-label', { text: k.label }), h('b.kt-n', { text: n }));
    })) : null,
    h('div.list-head', null,
      h('h4.list-title', null, h('span', { html: kind.icon }),
        !orders.length ? 'لا توجد طلبات في هذا اليوم' : shown.length ? kind.title : `لا توجد طلبات ${kind.label} في هذا اليوم`,
        shown.length ? h('span.count', { text: shown.length }) : null),
      shown.some(canMarkDebt) ? h('button.btn.sm' + (S.selecting ? '.gold' : '.ghost'), { onclick: () => { S.selecting = !S.selecting; S.selected.clear(); render(); } },
        h('span', { html: S.selecting ? I.close : I.select }), S.selecting ? 'إنهاء التحديد' : 'تحديد طلبات الدين') : null),
    S.selecting ? h('p.select-hint', null, h('span', { html: I.debt }), 'اضغط على الطلبات التي أخذها الزبون بالدين، ثم «تسجيل كدين».') : null,
    h('div.order-list', null, shown.map((o) => orderCard(o, render))));
  if (S.selecting) {
    const picked = shown.filter((o) => S.selected.has(o.id));
    body.append(h('div.select-bar', null,
      h('span.sb-count', { text: picked.length }),
      h('span.sb-text', null, h('b', { text: picked.length ? `${picked.length} طلب محدد` : 'لم تحدد أي طلب' }), h('small', { text: money(picked.reduce((a, o) => a + o.total, 0)) })),
      h('button.btn.gold', { disabled: !picked.length, onclick: () => debtForm(picked, render) }, h('span', { html: I.debt }), 'تسجيل كدين'),
      h('button.btn.ghost', { 'aria-label': 'إلغاء التحديد', html: I.close, onclick: () => { S.selecting = false; S.selected.clear(); render(); } })));
  }
}

async function archiveDebts(body) {
  const debts = (await store.openDebts()).filter((o) => !o.canceled);
  const total = debts.reduce((a, o) => a + o.total, 0);
  const search = h('label.field', null, h('span.f-ic', { html: I.search }),
    h('input', { type: 'search', placeholder: 'بحث بالاسم أو الرقم', oninput: (e) => {
      const q = e.target.value.trim();
      for (const c of list.children) c.hidden = q && !c.dataset.k.includes(q);
    } }));
  const list = h('div.order-list');
  for (const o of debts.sort((a, b) => a.debt.date - b.debt.date)) {
    const days = Math.floor((Date.now() - o.debt.date) / 864e5);
    const c = h('button.debt-card', { onclick: () => orderModal(o, render) },
      h('span.debt-ic', { html: I.debt }),
      h('span.oc-body', null,
        h('b', { text: o.debt.name }),
        h('span.muted', { text: [o.debt.phone, `${fmtDate(o.debt.date)}${days > 0 ? ` · منذ ${days} يوم` : ' · اليوم'}`, `طلب #${o.no}`].filter(Boolean).join(' · ') })),
      h('b.oc-total', { text: money(o.total) }));
    c.dataset.k = `${o.debt.name} ${o.debt.phone || ''}`;
    list.append(c);
  }
  body.append(
    h('div.stats', null, statTile('مجموع الديون غير المسددة', money(total), true, I.debt), statTile('عدد الديون', num(debts.length), false, I.receipt)),
    debts.length ? search : '',
    debts.length ? list : h('div.empty', null, h('span', { html: DIAMOND }), h('p', { text: 'لا توجد ديون غير مسددة' })));
}

/* ============================================================
   settings
   ============================================================ */
async function saveSettings() { await store.setState('settings', S.settings); }
async function saveMenu() { await store.setState('menu', S.menu); }

function viewSettings() {
  const ble = printer.supported();
  const on = printer.isConnected();
  const pcard = h('div.card', null,
    h('h4', null, h('span', { html: I.print }), 'الطابعة'),
    h('div.printer-state' + (on ? '.on' : ''), null, h('span.dot'), h('span', { text: on ? `متصلة: ${printer.deviceName() || 'طابعة بلوتوث'}` : 'غير متصلة' })),
    !ble ? h('p.warn', { text: 'هذا المتصفح لا يدعم البلوتوث. للطباعة المباشرة افتح التطبيق في Chrome على جهاز أندرويد. يمكنك الآن الطباعة عبر النظام.' }) : null,
    h('div.field-group', null, h('span.fg-label', { text: 'عرض ورق الطابعة' }),
      seg([[50, '50 ملم'], [58, '58 ملم'], [80, '80 ملم']], Number(S.settings.paper), async (v) => { S.settings.paper = v; await saveSettings(); render(); })),
    h('div.field-group', null, h('span.fg-label', { text: 'نوع الورق' }),
      seg([['roll', 'رول متصل'], ['label', 'ملصقات بفواصل']], S.settings.media, async (v) => { S.settings.media = v; await saveSettings(); render(); })),
    h('div.field-group', null, h('span.fg-label', { text: 'موضع الطباعة على الورق (إذا خرج الوصل مائلاً لجهة)' }),
      h('div.offset-row', null,
        h('button.btn.ghost.sm', { text: 'تحريك لليمين', onclick: async () => { S.settings.offset = Math.min(20, (Number(S.settings.offset) || 0) + 1); await saveSettings(); render(); } }),
        h('b.offset-val', { text: Number(S.settings.offset) ? `${Math.abs(S.settings.offset)} ملم ${S.settings.offset > 0 ? 'لليمين' : 'لليسار'}` : 'في المنتصف' }),
        h('button.btn.ghost.sm', { text: 'تحريك لليسار', onclick: async () => { S.settings.offset = Math.max(-20, (Number(S.settings.offset) || 0) - 1); await saveSettings(); render(); } }))),
    h('label.switch', null,
      h('input', { type: 'checkbox', checked: S.settings.frame !== false, onchange: async (e) => { S.settings.frame = e.target.checked; await saveSettings(); } }),
      h('span.track'), h('span', { html: I.image }), h('span', { text: 'إطار السدو حول الوصل' })),
    h('label.switch', null,
      h('input', { type: 'checkbox', checked: S.settings.receiptImages !== false, onchange: async (e) => { S.settings.receiptImages = e.target.checked; await saveSettings(); } }),
      h('span.track'), h('span', { html: I.image }), h('span', { text: 'صور الأصناف في الوصل' })),
    h('div.field-group', null, h('span.fg-label', { text: 'غمق الطباعة (طابعات Phomemo)' }),
      seg([[6, 'فاتح'], [10, 'عادي'], [14, 'غامق']], Number(S.settings.density) || 10, async (v) => { S.settings.density = v; await saveSettings(); render(); })),
    on ? h('p.muted.small', { text: `نوع الطابعة: ${printer.profile().label}` }) : null,
    on && printer.profile().kind === 'niimbot' ? h('p.warn', { text: 'طابعات NIIMBOT تستخدم نظاماً خاصاً بها ولا تطبع الوصولات من هذا التطبيق. استخدم طابعة Phomemo أو طابعة وصولات حرارية.' }) : null,
    h('div.row-btns.wrap', null,
      ble && !on ? h('button.btn.gold', { onclick: async () => { if (await pickPrinter() && !printer.hasClassic()) toast('تم الاتصال بالطابعة'); } }, h('span', { html: I.bt }), 'اتصال بطابعة بلوتوث') : null,
      on ? h('button.btn.ghost', { text: 'قطع الاتصال', onclick: () => printer.disconnect() }) : null,
      h('button.btn.ghost', { onclick: async () => {
        await fontsReady();
        const c = renderTest(S.settings);
        if (printer.isConnected()) { try { await printer.printCanvas(c, S.settings); toast('أُرسلت الورقة التجريبية'); } catch (e) { toast(e && e.message === 'niimbot' ? 'طابعات NIIMBOT غير مدعومة' : 'تعذّرت الطباعة', 'err'); } }
        else if (printer.isNativeApp()) toast('اتصل بالطابعة أولاً', 'err');
        else systemPrint(c);
      } }, h('span', { html: I.print }), 'طباعة تجريبية')));

  const info = h('div.card', null, h('h4', { text: 'معلومات الفاتورة' }),
    ...[['name', 'اسم المطعم', 30], ['tagline', 'العبارة تحت الاسم', 40], ['phone', 'رقم الهاتف', 20], ['address', 'العنوان', 80], ['footer', 'عبارة آخر الفاتورة', 40]].map(([k, label, max]) =>
      h('label.field.labeled', null, h('span.f-label', { text: label }),
        h('input', { type: 'text', value: S.settings[k], maxlength: max, dir: k === 'phone' ? 'ltr' : undefined, onchange: async (e) => { S.settings[k] = cleanText(e.target.value, max); await saveSettings(); toast('حُفظ'); topbar(); } }))));

  const menuList = h('div.menu-edit');
  for (const it of S.menu.items) {
    const priceInput = (key) => h('input', { type: 'number', inputmode: 'numeric', min: 0, step: 250, value: it[key], 'aria-label': key === 'hall' ? 'سعر الصالة' : 'سعر السفري',
      onchange: async (e) => { it[key] = Math.max(0, Math.min(10_000_000, Math.round(Number(e.target.value) || 0))); e.target.value = it[key]; await saveMenu(); toast('حُفظ السعر'); } });
    menuList.append(h('div.me-row' + (it.on === false ? '.off' : ''), null,
      h('span.line-img', null, it.img ? h('img', { src: it.img, alt: '' }) : null),
      h('span.me-name', null, h('b', { text: it.name }), h('small', { text: S.menu.categories.find((c) => c.id === it.cat)?.name || '' })),
      h('label.me-price', null, h('small', { text: 'صالة' }), priceInput('hall')),
      h('label.me-price', null, h('small', { text: 'سفري' }), priceInput('takeaway')),
      h('label.switch.mini', { title: 'متوفر' }, h('input', { type: 'checkbox', checked: it.on !== false, onchange: async (e) => { it.on = e.target.checked; await saveMenu(); render(); } }), h('span.track')),
      h('button.icon-btn.sm', { 'aria-label': 'حذف', html: I.trash, onclick: async () => {
        if (await confirmBox('حذف الصنف؟', `سيُحذف «${it.name}» من قائمة الكاشير.`, 'حذف', true)) {
          S.menu.items = S.menu.items.filter((x) => x !== it); await saveMenu(); render();
        }
      } })));
  }
  const menuCard = h('div.card.wide', null,
    h('h4', { text: 'الأطباق والأسعار' }),
    h('p.muted.small', { text: 'عدّل السعر واضغط خارج الخانة ليُحفظ. أطفئ المفتاح لإخفاء الصنف مؤقتاً.' }),
    menuList,
    h('button.btn.ghost', { onclick: addItemModal }, h('span', { html: I.plus }), 'إضافة صنف'));

  const lockSel = h('select', { onchange: async (e) => { S.settings.autoLock = Number(e.target.value); await saveSettings(); toast('حُفظ'); } },
    [[5, '5 دقائق'], [15, '15 دقيقة'], [30, '30 دقيقة'], [60, 'ساعة'], [0, 'بدون قفل تلقائي']].map(([v, l]) => h('option', { value: v, text: l, selected: Number(S.settings.autoLock) === v })));
  const sec = h('div.card', null,
    h('h4', null, h('span', { html: I.lock }), 'الحماية'),
    h('p.muted.small', { text: 'كل البيانات مشفّرة على هذا الجهاز (AES-256) ولا تُفتح إلا برمز الدخول. لا تُرسل أي بيانات إلى الإنترنت.' }),
    h('label.field.labeled', null, h('span.f-label', { text: 'القفل التلقائي بعد' }), lockSel),
    h('div.row-btns.wrap', null,
      h('button.btn.ghost', { text: 'تغيير رمز الدخول', onclick: changePinModal }),
      h('button.btn.ghost', { onclick: exportBackup }, h('span', { html: I.download }), 'نسخة احتياطية'),
      h('button.btn.ghost', { onclick: importBackupModal }, h('span', { html: I.upload }), 'استرجاع نسخة')));

  view.append(h('section.page.settings', null,
    h('div.page-title', null, h('h2', { text: 'الإعدادات' }), h('span.dash')),
    h('div.settings-grid', null, pcard, sec, info, menuCard)));
}

function addItemModal() {
  let img = '';
  const name = h('input', { type: 'text', maxlength: 40, placeholder: 'مثال: شاي', autofocus: true });
  const en = h('input', { type: 'text', maxlength: 40, placeholder: 'Tea', dir: 'ltr' });
  const cat = h('select', null, S.menu.categories.map((c) => h('option', { value: c.id, text: c.name })));
  const hall = h('input', { type: 'number', inputmode: 'numeric', min: 0, step: 250, placeholder: '0' });
  const take = h('input', { type: 'number', inputmode: 'numeric', min: 0, step: 250, placeholder: '0' });
  const prev = h('span.img-prev', { html: I.image });
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { img = await shrinkImage(f); prev.replaceChildren(h('img', { src: img, alt: '' })); } catch { toast('تعذّر قراءة الصورة', 'err'); }
  } });
  const lab = (t, el) => h('label.field.labeled', null, h('span.f-label', { text: t }), el);
  modal(h('div.form', null,
    h('h3', { text: 'إضافة صنف' }),
    h('button.img-pick', { type: 'button', onclick: () => file.click() }, prev, h('span', { text: 'صورة الصنف (اختياري)' })), file,
    lab('الاسم', name), lab('الاسم بالإنكليزي', en), lab('القسم', cat),
    h('div.two', null, lab('سعر الصالة', hall), lab('سعر السفري', take)),
    h('button.btn.gold.wide', { text: 'إضافة', onclick: async () => {
      const n = cleanText(name.value, 40);
      if (!n) { toast('اكتب اسم الصنف', 'err'); return; }
      const hp = Math.max(0, Math.round(Number(hall.value) || 0));
      const tp = Math.max(0, Math.round(Number(take.value) || hp));
      S.menu.items.push({ id: uid(), cat: cat.value, name: n, en: cleanText(en.value, 40), hall: hp, takeaway: tp, img, on: true });
      await saveMenu(); closeModal(); toast('أُضيف الصنف'); render();
    } })));
}

// downscale an uploaded photo to a small WebP data URL
function shrinkImage(file) {
  return new Promise((resolve, reject) => {
    if (!/^image\//.test(file.type) || file.size > 15e6) return reject(new Error('bad file'));
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      const s = Math.min(1, 360 / Math.max(im.width, im.height));
      const c = document.createElement('canvas');
      c.width = Math.round(im.width * s); c.height = Math.round(im.height * s);
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/webp', 0.8));
    };
    im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
    im.src = url;
  });
}

function pinInput(ph) {
  return h('input', { type: 'password', inputmode: 'numeric', pattern: '[0-9]*', maxlength: 8, placeholder: ph, autocomplete: 'off' });
}

function changePinModal() {
  const a = pinInput('الرمز الحالي'), b = pinInput('الرمز الجديد (4–8 أرقام)'), c = pinInput('تأكيد الرمز الجديد');
  a.autofocus = true;
  modal(h('div.form', null, h('h3', { text: 'تغيير رمز الدخول' }), a, b, c,
    h('button.btn.gold.wide', { text: 'حفظ', onclick: async () => {
      if (!/^\d{4,8}$/.test(b.value)) return toast('الرمز يجب أن يكون من 4 إلى 8 أرقام', 'err');
      if (b.value !== c.value) return toast('الرمزان غير متطابقين', 'err');
      if (await store.changePin(a.value, b.value)) { closeModal(); toast('تم تغيير رمز الدخول'); } else toast('الرمز الحالي غير صحيح', 'err');
    } })), { cls: 'small' });
}

async function exportBackup() {
  const data = await store.exportBackup();
  const P = window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() && window.Capacitor.Plugins;
  if (P && P.Filesystem && P.Share) {
    try {
      const name = `haji-pos-backup-${dayKey()}.json`;
      const r = await P.Filesystem.writeFile({ path: name, data, directory: 'CACHE', encoding: 'utf8' });
      await P.Share.share({ title: 'نسخة احتياطية', files: [r.uri], dialogTitle: 'احفظ النسخة الاحتياطية' });
      toast('جُهّزت النسخة الاحتياطية (مشفّرة برمز الدخول)');
    } catch (e) { if (!/cancel/i.test(String(e && e.message))) toast('تعذّر حفظ النسخة', 'err'); }
    return;
  }
  const a = h('a', { href: URL.createObjectURL(new Blob([data], { type: 'application/json' })), download: `haji-pos-backup-${dayKey()}.json` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('حُفظت النسخة الاحتياطية (مشفّرة برمز الدخول)');
}

function importBackupModal() {
  const file = h('input', { type: 'file', accept: 'application/json,.json' });
  const pin = pinInput('رمز الدخول الخاص بالنسخة');
  modal(h('div.form', null, h('h3', { text: 'استرجاع نسخة احتياطية' }),
    h('p.warn', { text: 'سيستبدل الاسترجاع كل البيانات الحالية على هذا الجهاز.' }), file, pin,
    h('button.btn.gold.wide', { text: 'استرجاع', onclick: async () => {
      const f = file.files[0];
      if (!f) return toast('اختر ملف النسخة', 'err');
      if (f.size > 50e6) return toast('الملف كبير جداً', 'err');
      try {
        if (!(await store.importBackup(await f.text(), pin.value))) return toast('رمز الدخول غير صحيح لهذه النسخة', 'err');
        await loadAll(); closeModal(); toast('تم الاسترجاع'); render();
      } catch { toast('ملف غير صالح', 'err'); }
    } })), { cls: 'small' });
}

/* ============================================================
   lock screen
   ============================================================ */
const FAIL_KEY = 'pos-fails';
const fails = () => { try { return JSON.parse(localStorage.getItem(FAIL_KEY)) || { n: 0, until: 0 }; } catch { return { n: 0, until: 0 }; } };
const setFails = (f) => { try { localStorage.setItem(FAIL_KEY, JSON.stringify(f)); } catch {} };

async function showLock() {
  const first = !(await store.isSetUp());
  const lockEl = $('#lock');
  let stage = first ? 'new' : 'enter';
  let pin = '', firstPin = '';
  const title = h('p.lock-title');
  const dots = h('div.pin-dots');
  const msg = h('p.lock-msg');
  const paint = () => {
    title.textContent = stage === 'new' ? 'أنشئ رمز دخول للكاشير (4–8 أرقام)' : stage === 'confirm' ? 'أعد كتابة الرمز للتأكيد' : 'أدخل رمز الدخول';
    dots.replaceChildren(...Array.from({ length: Math.max(4, pin.length) }, (_, i) => h('i' + (i < pin.length ? '.on' : ''))));
  };
  const say = (t, err = true) => { msg.textContent = t; msg.classList.toggle('err', err); if (err) { dots.classList.remove('shake'); void dots.offsetWidth; dots.classList.add('shake'); } };

  let working = false;
  const submit = async () => {
    if (working) return;
    if (pin.length < 4) return say('الرمز من 4 أرقام على الأقل');
    working = true;
    try {
      if (stage === 'new') { firstPin = pin; pin = ''; stage = 'confirm'; say('', false); paint(); return; }
      if (stage === 'confirm') {
        if (pin !== firstPin) { pin = ''; firstPin = ''; stage = 'new'; paint(); return say('الرمزان غير متطابقين، حاول مجدداً'); }
        say('جارٍ تجهيز التشفير…', false);
        await store.setup(pin);
        return unlocked();
      }
      const f = fails();
      if (f.until > Date.now()) { pin = ''; paint(); return say(`محاولات كثيرة. انتظر ${Math.ceil((f.until - Date.now()) / 1000)} ثانية`); }
      say('جارٍ التحقق…', false);
      if (await store.unlock(pin)) { setFails({ n: 0, until: 0 }); return unlocked(); }
      const n = f.n + 1;
      const wait = n >= 5 ? Math.min(15 * 60, 30 * 2 ** (n - 5)) : 0;
      setFails({ n, until: wait ? Date.now() + wait * 1000 : 0 });
      pin = ''; paint();
      say(wait ? `رمز خاطئ. القفل لمدة ${wait >= 60 ? Math.round(wait / 60) + ' دقيقة' : wait + ' ثانية'}` : `رمز خاطئ (${n} من 5)`);
    } finally { working = false; }
  };
  const press = (k) => {
    if (working) return;
    if (k === 'del') pin = pin.slice(0, -1);
    else if (k === 'ok') return submit();
    else if (pin.length < 8) pin += k;
    msg.textContent = ''; paint();
  };
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'ok'];
  const pad = h('div.keypad', null, keys.map((k) => h('button' + (k === 'ok' ? '.ok' : k === 'del' ? '.del' : ''), {
    'aria-label': k === 'del' ? 'حذف' : k === 'ok' ? 'دخول' : k,
    html: k === 'del' ? I.erase : k === 'ok' ? I.check : undefined, text: /\d/.test(k) ? k : undefined,
    onclick: () => press(k),
  })));
  lockEl.replaceChildren(h('div.lock-box', null,
    h('span.lock-band'),
    h('h1.ruqaa', { text: DEFAULT_SETTINGS.name }),
    h('div.orn', { html: ORNAMENT }),
    h('p.lock-sub', { text: 'نظام الكاشير' }),
    title, dots, msg, pad,
    first ? h('p.muted.small', { text: 'احفظ الرمز جيداً: البيانات مشفّرة به ولا يمكن فتحها بدونه.' }) : null));
  lockEl.hidden = false;
  app.hidden = true;
  paint();
  lockEl.onkeydown = (e) => {
    if (/^\d$/.test(e.key)) press(e.key);
    else if (e.key === 'Backspace') press('del');
    else if (e.key === 'Enter') press('ok');
  };
  lockEl.tabIndex = -1; lockEl.focus();
}

async function unlocked() {
  await loadAll();
  $('#lock').hidden = true;
  $('#lock').replaceChildren();
  app.hidden = false;
  lastActive = Date.now();
  render();
  printer.reconnect();
}

function lockNow() {
  store.lock();
  S.drafts = { hall: {}, takeaway: emptyTakeaway() };
  closeModal();
  view.replaceChildren();
  showLock();
}

let lastActive = Date.now();
['pointerdown', 'keydown'].forEach((ev) => addEventListener(ev, () => { lastActive = Date.now(); }, { passive: true }));
setInterval(() => {
  const m = Number(S.settings.autoLock) || 0;
  if (m && store.isUnlocked() && !busy && Date.now() - lastActive > m * 60e3) lockNow();
}, 20e3);

/* ============================================================
   boot
   ============================================================ */
if (window.top !== window.self) {
  // never run inside someone else's frame (clickjacking)
  document.body.replaceChildren(h('p', { text: 'افتح التطبيق مباشرة.' }));
} else {
  if (!window.isSecureContext || !crypto.subtle) {
    document.body.replaceChildren(h('p.fatal', { text: 'يجب فتح التطبيق عبر رابط https.' }));
  } else {
    showLock();
    if ('serviceWorker' in navigator && !printer.isNativeApp()) navigator.serviceWorker.register('sw.js').catch(() => {});
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  }
}
