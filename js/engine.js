/* engine.js: request -> model -> NUTS chains -> posterior summary -> pieces. Runs in a page, a worker, or Node. */
(function (g) {
  'use strict';
  const req = (n, f) => g[n] || require(f), T = req('Theory', './theory.js'), M = req('Model', './model.js'), N = req('NUTS', './nuts.js'), C = req('Composer', './compose.js'), G = req('Guard', './guard.js');
  const { P } = T, WARM = 200, DRAWS = 150, CHAINS = 4;

  /* A request is plain JSON:
   * { styles:[{id|style, w}], bars, beats, mode:'auto'|'major'|'minor', pc:null|0..11, tension:[0..1|null per bar], brightness:[...],
   *   certainty: sd of your drawing (0..1 scale), obey: multiplier (small = strict), strength, overrides:{param: prior mean}, motif:{notes}, pins:{bar:{half:chord}}, seed } */
  function toSpec(r) {
    const tot = r.styles.reduce((a, s) => a + s.w, 0), styles = r.styles.filter(s => s.w > 0).map(s => { const b = s.style || T.STYLES[s.id]; if (!b) throw new Error('unknown style ' + s.id); return { w: s.w / tot, style: { ...b, p: { ...b.p, ...(r.overrides || {}) } } }; });
    const lead = styles.reduce((a, b) => b.w > a.w ? b : a).style, bars = r.bars || 16, fill = a => Array.from({ length: bars }, (_, i) => a && a[i] != null ? a[i] : null), tn = fill(r.tension), br = fill(r.brightness);
    let mode = r.mode || 'auto'; if (mode === 'auto') { const b = br.filter(x => x != null), lean = (b.length ? b.reduce((a, x) => a + x - 0.5, 0) / b.length * 2 : 0.05) - styles.reduce((a, s) => a + s.w * (s.style.minor || 0) * 0.45, 0) + 0.12; mode = lean >= 0 ? 'major' : 'minor'; }
    const pc = r.pc != null ? r.pc : lead.keys[(r.seed || 1) % lead.keys.length], beats = r.beats || 4;
    let motif = null; if (r.motif && r.motif.length) { const sc = mode === 'minor' ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11], base = 60 + pc - (pc > 6 ? 12 : 0) + (lead.p.reg > 74 ? 12 : 0); motif = { notes: r.motif.filter(n => n.t < beats * 4).map(n => ({ t: n.t, d: Math.min(n.d, beats * 4 - n.t), p: n.p != null ? n.p : base + sc[T.mod(n.deg, 7)] + 12 * Math.floor(n.deg / 7) })).sort((a, b) => a.t - b.t) }; }
    return { styles, bars, beats, mode, pc, motif, pins: r.pins || {}, curveT: tn.map(x => x == null ? null : 3 * x - 1.5), curveV: br.map(x => x == null ? null : 2 * x - 1), sigmaY: 3 * (r.certainty || 0.08), obey: styles.reduce((a, x) => a + x.w * x.style.p.obey, 0) * (r.obey || 1), strength: r.strength || 1 };
  }
  function chain(spec, k, seed, onProgress) { const m = M.build(spec), r = N.RNG(seed * 31 + k * 977 + 3), z0 = Float64Array.from({ length: m.dim }, () => r.n() * 0.6), c = N.sample(m.logp, z0, { seed: seed * 101 + k * 7 + 1, warmup: WARM, draws: DRAWS, target: 0.8, maxDepth: 7, onProgress }); return { draws: c.draws, div: c.stats.filter(s => s.div).length, leaps: c.stats.reduce((a, s) => a + s.leaps, 0), eps: c.eps }; }
  const quant = (a, q) => { const s = Float64Array.from(a).sort(), i = q * (s.length - 1), f = Math.floor(i); return s[f] + (s[Math.min(s.length - 1, f + 1)] - s[f]) * (i - f); };
  function summarise(spec, chains) {
    const m = M.build(spec); let rhat = 0, ess = Infinity; for (let i = 0; i < m.dim; i++) { const d = N.rhatEss(chains.map(c => c.draws.map(z => z[i]))); if (d.rhat > rhat) rhat = d.rhat; if (d.ess < ess) ess = d.ess; }
    const all = chains.flatMap(c => c.draws), us = all.map(z => m.unpack(z)), band = f => Array.from({ length: spec.bars }, (_, b) => { const x = us.map(u => f(u)[b]); return [quant(x, 0.1), quant(x, 0.5), quant(x, 0.9)]; });
    return { model: m, params: P.map((p, i) => { const x = us.map(u => u.th[i]), mean = x.reduce((a, b) => a + b, 0) / x.length; return { k: p.k, prior: [m.mu[i], m.sd[i]], post: [mean, Math.sqrt(x.reduce((a, b) => a + (b - mean) ** 2, 0) / x.length)], draws: x }; }), tau: band(u => u.tau).map(q => q.map(x => (x + 1.5) / 3)), nu: band(u => u.nu).map(q => q.map(x => (x + 1) / 2)), diag: { rhat, ess, div: chains.reduce((a, c) => a + c.div, 0), leaps: chains.reduce((a, c) => a + c.leaps, 0), draws: all.length, dim: m.dim } };
  }
  /* One piece from one draw. If the guard finds a resemblance, the discrete layers are drawn again from the same z. */
  function piece(model, z, seed, own, opt) { let p, c, s = seed, tries = 0; do { p = C.compose(model, z, s, opt); c = G.check(G.melodyOf(p.score), own, model.spec.motif ? model.spec.motif.notes.length : 0); if (c.ok) break; s += 104729; tries++; } while (tries < 20); return { ...p, guard: { ...c, tries }, z: Array.from(z), seed: s }; }
  function take(model, chains, n, seed, own, opt) { const r = N.RNG(seed * 13 + 7); return Array.from({ length: n }, (_, i) => { const c = chains[i % chains.length]; return piece(model, c.draws[r.int(c.draws.length)], seed * 10 + i, own, opt); }); }
  const Engine = { toSpec, chain, summarise, piece, take, WARM, DRAWS, CHAINS }; g.Engine = Engine; if (typeof module !== 'undefined') module.exports = Engine;
})(globalThis);
