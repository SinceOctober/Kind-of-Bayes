/* lang.js: two languages, side by side in the source. English is the default.
 * In scripts:  L('Play', '播放').   In HTML: write English in the element and Chinese in data-zh (or data-zh-aria for aria-label).
 * The first language is the one in the address (?lang=zh or #zh), then the reader's last choice, then the browser's. */
(function (g) {
  'use strict';
  const doc = g.document, KEY = 'site.lang', norm = x => !x ? null : /^zh/i.test(x) ? 'zh' : /^en/i.test(x) ? 'en' : null;
  const saved = () => { try { return localStorage.getItem(KEY); } catch (e) { return null; } }, asked = () => norm(new URLSearchParams(location.search).get('lang')) || norm(location.hash.slice(1)) || norm(doc.documentElement.dataset.lang);
  let cur = 'en', redraw = null; if (doc) cur = asked() || norm(saved()) || norm((navigator.languages || [navigator.language])[0]) || 'en';
  const L = (en, zh) => cur === 'zh' ? zh : en;
  function apply() {
    doc.documentElement.lang = L('en', 'zh-CN');
    for (const e of doc.querySelectorAll('[data-zh]')) { if (e._en == null) e._en = e.innerHTML; e.innerHTML = L(e._en, e.dataset.zh); }
    for (const e of doc.querySelectorAll('[data-zh-aria]')) { if (e._ena == null) e._ena = e.getAttribute('aria-label'); e.setAttribute('aria-label', L(e._ena, e.dataset.zhAria)); }
    for (const b of doc.querySelectorAll('[data-lang-to]')) b.setAttribute('aria-pressed', b.dataset.langTo === cur);
  }
  function set(l) {
    if (l === cur) return; cur = l; try { localStorage.setItem(KEY, l); } catch (e) { }
    try { const u = new URL(location.href); if (u.searchParams.has('lang') || norm(u.hash.slice(1))) { u.searchParams.delete('lang'); if (norm(u.hash.slice(1))) u.hash = ''; history.replaceState(null, '', u); } } catch (e) { }
    apply(); if (redraw) redraw();
  }
  function start(fn) { redraw = fn; apply(); for (const b of doc.querySelectorAll('[data-lang-to]')) b.addEventListener('click', () => set(b.dataset.langTo)); }
  g.L = L; g.Lang = { start, set, apply, get now() { return cur; } };
})(globalThis);
