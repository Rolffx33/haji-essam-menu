(() => {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const intro = document.getElementById('intro');
  const books = document.querySelector('.books');
  let mode = books.dataset.mode;

  /* ---------- scroll reveals ---------- */
  const io = 'IntersectionObserver' in window
    ? new IntersectionObserver((entries) => {
        for (const e of entries) if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
      }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 })
    : null;
  function observe(root) {
    root.querySelectorAll('[data-reveal]:not(.is-in)').forEach((el) => (io ? io.observe(el) : el.classList.add('is-in')));
  }

  /* ---------- opening screen ---------- */
  function finishIntro() {
    if (!intro || intro.classList.contains('is-done')) return;
    intro.classList.add('is-done');
    document.body.classList.remove('has-intro');
  }

  if (intro && !intro.classList.contains('is-done')) {
    let seen = false;
    try { seen = sessionStorage.getItem('introSeen') === '1'; sessionStorage.setItem('introSeen', '1'); } catch {}
    if (seen) { intro.classList.add('is-skip'); intro.classList.remove('is-gated'); }

    // the entrance door: when the camera is through, let the palms scene play on
    const gate = intro.querySelector('.gate');
    const endGate = () => intro.classList.remove('is-gated');
    if (intro.classList.contains('is-gated')) {
      if (reduced) endGate();
      else {
        setTimeout(endGate, 3500);
        if (gate) gate.addEventListener('animationend', (e) => { if (e.target.classList.contains('gate-stage')) endGate(); });
      }
    }

    // a tap during the animation jumps straight to the choice
    intro.addEventListener('pointerdown', (e) => {
      if (!intro.classList.contains('is-skip') && !e.target.closest('.choice')) { intro.classList.add('is-skip'); intro.classList.remove('is-gated'); }
    });

    intro.addEventListener('click', (e) => {
      const a = e.target.closest('[data-choose]');
      if (!a) return;
      e.preventDefault();
      if (intro.classList.contains('is-chosen')) return;
      setMode(a.dataset.choose, { scroll: false });
      
      window.scrollTo(0, 0);
      if (reduced) return finishIntro();
      a.classList.add('is-picked');
      intro.classList.add('is-chosen');
      setTimeout(() => intro.classList.add('is-leaving'), 650);
      setTimeout(() => { finishIntro(); observe(activeBook()); }, 1300);
    });
  }

  /* ---------- صالة / سفري ---------- */
  const activeBook = () => document.querySelector(`.book[data-book="${mode}"]`);

  function setMode(next, { scroll = true } = {}) {
    if (!next || next === mode) { if (scroll) window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    const apply = () => {
      mode = next;
      books.dataset.mode = mode;
      document.querySelectorAll('.book').forEach((b) => (b.hidden = b.dataset.book !== mode));
      document.querySelectorAll('.cat-links').forEach((c) => (c.hidden = c.dataset.for !== mode));
      document.querySelectorAll('.mode-switch a').forEach((a) => {
        const on = a.dataset.mode === mode;
        a.classList.toggle('is-on', on);
        a.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      
      current = null;
      observe(activeBook());
      update();
    };
    if (!scroll || reduced) return apply();
    books.classList.add('is-switching');
    setTimeout(() => { apply(); window.scrollTo(0, 0); books.classList.remove('is-switching'); }, 350);
  }

  document.querySelectorAll('.mode-switch a').forEach((a) =>
    a.addEventListener('click', (e) => { e.preventDefault(); setMode(a.dataset.mode); })
  );

  /* ---------- highlight the section on screen ---------- */
  const bar = document.querySelector('.catbar-inner');
  let current = null;
  function update() {
    const line = window.innerHeight * 0.35;
    let found = null;
    for (const s of activeBook().querySelectorAll('[data-cat]')) {
      const r = s.getBoundingClientRect();
      if (r.top <= line && r.bottom > line) { found = s.dataset.cat; break; }
    }
    if (found === current) return;
    current = found;
    const links = document.querySelectorAll(`.cat-links[data-for="${mode}"] a`);
    links.forEach((a) => a.classList.toggle('is-active', a.dataset.nav === found));
    const a = [...links].find((x) => x.dataset.nav === found);
    if (a && bar) {
      const br = bar.getBoundingClientRect(), r = a.getBoundingClientRect();
      if (r.left < br.left || r.right > br.right) bar.scrollBy({ left: r.left - br.left - (br.width - r.width) / 2, behavior: 'smooth' });
    }
  }
  let ticking = false;
  window.addEventListener('scroll', () => {
    if (!ticking) { ticking = true; requestAnimationFrame(() => { update(); ticking = false; }); }
  }, { passive: true });
  window.addEventListener('resize', update);

  // with the opening screen up, reveals start once a choice is made
  if (!intro || intro.classList.contains('is-done')) observe(activeBook());
  update();
})();
