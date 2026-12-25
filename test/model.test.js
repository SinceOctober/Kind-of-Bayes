// node test/model.test.js : gradient check, exact marginalisation against brute force, sampler health
const assert = require('assert'), T = require('../js/theory.js'), M = require('../js/model.js'), N = require('../js/nuts.js');
const arch = (B, f) => Array.from({ length: B }, (_, b) => f((b + 0.5) / B));
const spec = (ids, o = {}) => ({ styles: ids.map(([id, w]) => ({ style: T.STYLES[id], w })), bars: 16, beats: 4, curveT: arch(o.bars || 16, x => x < 0.3 ? null : 2 * Math.sin(Math.PI * x) - 1), curveV: arch(o.bars || 16, x => x - 0.5), mode: 'major', pc: 3, ...o });
const motif = { notes: [{ t: 0, d: 4, p: 67 }, { t: 4, d: 2, p: 70 }, { t: 6, d: 3, p: 72 }, { t: 9, d: 7, p: 70 }] };
let worst = 0;
for (const s of [spec([['davis', 0.6], ['chopin', 0.4]]), spec([['bach', 1]], { mode: 'minor' }), spec([['hisaishi', 0.5], ['debussy', 0.3], ['holiday', 0.2]], { motif, pins: { 5: { 0: 3 } } }), spec([['mozart', 1]], { beats: 3, bars: 8 }), spec([['coltrane', 0.7], ['sakamoto', 0.3]], { bars: 32 })]) {
  const m = M.build(s), rng = N.RNG(4);
  for (let r = 0; r < 3; r++) {
    const z = Float64Array.from({ length: m.dim }, () => rng.n()), g = new Float64Array(m.dim); assert(Math.abs(m.logp(z, g) - m.logpPlain(z)) < 1e-8);
    for (let i = 0; i < m.dim; i++) { const h = 1e-5, a = z.slice(), b = z.slice(); a[i] += h; b[i] -= h; const fd = (m.logp(a) - m.logp(b)) / (2 * h), e = Math.abs(fd - g[i]) / (1 + Math.abs(fd)); worst = Math.max(worst, e); assert(e < 1e-5, `gradient ${i}: ${fd} vs ${g[i]}`); }
  }
}
console.log('gradient ok, worst relative error', worst.toExponential(1));
{ // brute force over all assignments of a small tree
  const n = 3, nodes = [{ parent: -1 }, { parent: 0 }, { parent: 1 }, { parent: 1 }, { parent: 0 }, { parent: 4 }], ch = nodes.map((_, i) => nodes.flatMap((x, j) => x.parent === i ? [j] : [])), r = N.RNG(9), Pm = new Float64Array(9); for (let i = 0; i < 3; i++) { const p = M.softVec([r.n(), r.n(), r.n()]); for (let j = 0; j < 3; j++) Pm[i * 3 + j] = p[j]; }
  const root = M.softVec([r.n(), r.n(), r.n()]), lev = nodes.map(() => Float64Array.from([r.n(), r.n(), r.n()])); let Z = 0; const marg = nodes.map(() => [0, 0, 0]);
  for (let k = 0; k < 3 ** 6; k++) { const x = nodes.map((_, i) => Math.floor(k / 3 ** i) % 3); let p = root[x[0]]; nodes.forEach((nd, i) => { if (nd.parent >= 0) p *= Pm[x[nd.parent] * 3 + x[i]]; p *= Math.exp(lev[i][x[i]]); }); Z += p; x.forEach((v, i) => { marg[i][v] += p; }); }
  const up = M.treeUp(nodes, ch, 3, () => Pm, () => root, lev), g = M.treeDown(nodes, 3, () => Pm, () => root, up, () => new Float64Array(9));
  assert(Math.abs(up.lz - Math.log(Z)) < 1e-10); g.forEach((v, i) => v.forEach((p, c) => assert(Math.abs(p - marg[i][c] / Z) < 1e-10)));
  const cnt = nodes.map(() => [0, 0, 0]), R = 40000; for (let i = 0; i < R; i++) M.treeSample(nodes, 3, () => Pm, () => root, up, r).forEach((v, j) => cnt[j][v]++);
  cnt.forEach((v, i) => v.forEach((c, k) => assert(Math.abs(c / R - marg[i][k] / Z) < 0.012)));
  console.log('tree marginal, node marginals and backward sampling match brute force');
}
if (!process.argv.includes('--fast')) {
  for (const s of [spec([['davis', 0.6], ['chopin', 0.4]]), spec([['bach', 1]]), spec([['coltrane', 0.7], ['sakamoto', 0.3]], { bars: 32 })]) {
    const m = M.build(s), t0 = Date.now(), ch = [1, 2, 3, 4].map(k => { const r = N.RNG(k * 7); return N.sample(m.logp, Float64Array.from({ length: m.dim }, () => r.n() * 0.5), { seed: k, warmup: 200, draws: 150, target: 0.8 }); });
    let rh = 0, es = 1e9; for (let i = 0; i < m.dim; i++) { const d = N.rhatEss(ch.map(c => c.draws.map(q => q[i]))); rh = Math.max(rh, d.rhat); es = Math.min(es, d.ess); }
    const all = ch.flatMap(c => c.stats); console.log(`dim ${m.dim}: max R-hat ${rh.toFixed(3)}, min ESS ${es.toFixed(0)}, divergences ${all.filter(x => x.div).length}, leaps/draw ${(all.reduce((a, b) => a + b.leaps, 0) / all.length).toFixed(1)}, ${(Date.now() - t0) / 1000}s for 4 chains`);
    assert(rh < 1.06);
  }
}
