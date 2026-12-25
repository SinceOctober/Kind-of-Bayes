/* learn.js: turn music you like into a prior.
 * A MIDI file is reduced to counts and averages, then discarded. Chord moves and rhythm cells update Dirichlet priors,
 * tempo, swing, register and leap size update Normal priors. The base style is the prior before your music arrives.
 */
(function (g) {
  'use strict';
  const T = g.Theory || require('./theory.js'), M = g.Model || require('./model.js'), { CH, K, P, PI, mod } = T;
  const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];   // Krumhansl-Kessler key profiles
  const corr = (a, b) => { const n = a.length, ma = a.reduce((x, y) => x + y) / n, mb = b.reduce((x, y) => x + y) / n; let s = 0, u = 0, v = 0; for (let i = 0; i < n; i++) { s += (a[i] - ma) * (b[i] - mb); u += (a[i] - ma) ** 2; v += (b[i] - mb) ** 2; } return s / Math.sqrt(u * v + 1e-12); };
  function findKey(notes) { const h = new Array(12).fill(0); for (const n of notes) h[mod(n.p, 12)] += Math.min(8, n.d); let b = { r: -2 }; for (let k = 0; k < 12; k++) for (const [mode, pr] of [['major', MAJ], ['minor', MIN]]) { const r = corr(h.map((_, i) => h[(i + k) % 12]), pr); if (r > b.r) b = { r, pc: k, mode }; } return b; }
  function skyline(notes) {                                           // highest line, one note per onset
    const out = []; let i = 0; const ns = notes.slice().sort((a, b) => a.t - b.t); while (i < ns.length) { let j = i, top = ns[i]; while (j < ns.length && ns[j].t - ns[i].t < 0.35) { if (ns[j].p > top.p) top = ns[j]; j++; } const sounding = ns.filter(x => x.t < ns[i].t - 0.35 && x.t + x.d > ns[i].t + 0.5 && x.p > top.p); if (!sounding.length && top.p >= 52) out.push({ ...top }); i = j; }
    out.forEach((n, k) => { if (k + 1 < out.length) n.d = Math.min(n.d, out[k + 1].t - n.t); }); return out;
  }
  function swingOf(line) { const f = line.map(n => mod(n.t, 4)).filter(x => x > 1.7 && x < 2.85); if (f.length < 6) return 0.5; f.sort((a, b) => a - b); return Math.max(0.5, Math.min(0.68, f[Math.floor(f.length / 2)] / 4)); }
  const unswing = (t, s) => { const b = Math.floor(t / 4 + 1e-6) * 4, x = t - b; return b + (x <= 4 * s ? x / (2 * s) : 2 + (x - 4 * s) / (2 * (1 - s))); };

  /* Reduce one parsed MIDI file to sufficient statistics. */
  function observe(mid) {
    const all = mid.tracks.flat(); if (all.length < 16) throw new Error('too-few-notes'); const beats = mid.meter[0] === 3 && mid.meter[1] === 4 ? 3 : 4, BAR = beats * 4, key = findKey(all), line0 = skyline(all), swing = swingOf(line0), q = t => Math.round(unswing(t, swing));
    const line = line0.map(n => ({ t: q(n.t), d: Math.max(1, q(n.t + n.d) - q(n.t)), p: n.p })).filter((n, i, a) => !i || n.t > a[i - 1].t), end = Math.max(...line.map(n => n.t + n.d)), cells = T.cells(beats), cl = beats === 4 ? 8 : 12, cc = new Float64Array(cells.length);
    for (let a = 0; a < end; a += cl) { let s = ''; for (let i = 0; i < cl; i++) { const t = a + i; s += line.some(n => n.t === t) ? 'x' : line.some(n => n.t < t && n.t + n.d > t) ? '-' : '.'; } const x = T.cellInfo(s, beats); let b = 0, bs = -1; cells.forEach((c, k) => { const v = T.sim(c, x) + (c.s[0] === s[0] ? 0.01 : 0); if (v > bs) { bs = v; b = k; } }); if (bs > 0.15) cc[b]++; }
    const seq = []; let sev = 0, nch = 0; for (let a = 0; a < end; a += BAR) { const h = new Array(12).fill(0); let low = null; for (const n of all) { const o = Math.min(n.t + n.d, a + BAR) - Math.max(n.t, a); if (o > 0) { h[mod(n.p - key.pc, 12)] += Math.min(o, BAR); if (n.t < a + 3 && (!low || n.p < low.p)) low = n; } } const tot = h.reduce((x, y) => x + y, 0); if (tot < 2) { seq.push(-1); continue; } let b = -1, bs = -Infinity; for (const c of CH) { const iv = T.chordInfo(c.i, 1).ivs.map(x => mod(x + c.root, 12)), tri = T.chordInfo(c.i, 0).ivs.map(x => mod(x + c.root, 12)); let v = 0; for (let k = 0; k < 12; k++) v += h[k] / tot * (tri.includes(k) ? 1 : iv.includes(k) ? 0.55 : -0.7); if (low && mod(low.p - key.pc, 12) === c.root) v += 0.25; if (tri.some(k => h[k] / tot < 0.02)) v -= 0.18; v -= 0.12 * c.chroma; if (!c.home.includes(key.mode === 'minor' ? 'm' : 'M')) v -= 0.1; if (v > bs) { bs = v; b = c.i; } } seq.push(b); nch++; const sv = T.chordInfo(b, 1).ivs[3]; if (sv != null && h[mod(CH[b].root + sv, 12)] / tot > 0.06) sev++; }
    const iv = line.slice(1).map((n, i) => Math.abs(n.p - line[i].p)).filter(x => x <= 12), scale = key.mode === 'minor' ? [0, 2, 3, 5, 7, 8, 9, 10, 11] : [0, 2, 4, 5, 7, 9, 11];
    return { beats, mode: key.mode, cells: cc, seq, params: { reg: line.reduce((a, n) => a + n.p, 0) / line.length, leap: iv.reduce((a, b) => a + b, 0) / Math.max(1, iv.length), tempo: Math.max(46, Math.min(200, mid.tempo)), swing, color: -0.5 + 1.9 * sev / Math.max(1, nch) }, rep: iv.filter(x => x === 0).length / Math.max(1, iv.length), chrom: line.filter(n => !scale.includes(mod(n.p - key.pc, 12))).length / line.length, n: { notes: line.length, bars: Math.round(end / BAR), chords: nch }, line };
  }
  /* Statistics of a generated piece, so that "more like this" feeds the same update. */
  const observePiece = (piece, spec) => { const cells = T.cells(spec.beats), cc = new Float64Array(cells.length); for (const s of piece.cells) { const k = cells.findIndex(c => c.s === s); if (k >= 0) cc[k]++; } const t = piece.theta; return { beats: spec.beats, mode: spec.mode, cells: cc, seq: piece.score.chords.map(c => c.ci), theta: { ...t }, n: { notes: piece.score.parts[0].notes.length, bars: spec.bars, chords: piece.score.chords.length } }; };

  function absorb(base, obs, name) {
    const st = { ...base, id: 'mine', name: name || '我的 prior', ref: `在“${base.name}”上学到的`, p: { ...base.p }, m: { ...base.m }, r: { ...base.r }, learned: true };
    // continuous parameters: Normal prior from the base style, each file or liked piece is one observation with the same spread
    for (const p of P) { let s = p.u(base.p[p.k]), n = 1; for (const o of obs) { const v = o.theta ? o.theta[p.k] : o.params[p.k]; if (v == null) continue; const w = o.theta ? 1 : 3; s += w * p.u(v); n += w; } st.p[p.k] = p.f(s / n); }
    const fm = obs.filter(o => o.rep != null); if (fm.length) { const a = f => fm.reduce((x, o) => x + f(o), 0) / fm.length; st.m.rep = Math.max(-2.4, Math.min(1, 0.4 * (base.m.rep || 0) + 0.6 * Math.log((a(o => o.rep) + 0.02) / 0.17))); st.m.chrom = Math.max(-1.2, Math.min(1.6, 0.4 * (base.m.chrom || 0) + 0.6 * (-1 + 14 * a(o => o.chrom)))); }
    // rhythm: Dirichlet-multinomial, worth 16 imaginary cells of the base style
    st.U = {}; for (const beats of [4, 3]) { const cs = T.cells(beats), u = T.rhythmWeights(base.r, cs), q = M.softVec(u.map((x, i) => x + base.p.dens * cs[i].dn + base.p.sync * cs[i].f.sync)), n = new Float64Array(cs.length); let N = 0; for (const o of obs) if (o.beats === beats) o.cells.forEach((c, i) => { n[i] += c; N += c; }); if (N) st.U[beats] = Array.from(q, (x, i) => (base.U && base.U[beats] ? base.U[beats][i] : 0) + Math.log((n[i] + 16 * x) / (N + 16)) - Math.log(x)); }
    // harmony: one Dirichlet per departing chord, worth 5 imaginary moves, plus a shared update of the arriving chord
    const mode = obs.filter(o => o.mode === 'minor').length * 2 > obs.length ? 'minor' : 'major', G0 = T.harmonyMatrix(base.h, mode).G, C = new Float64Array(K * K), un = new Float64Array(K); let NU = 0;
    for (const o of obs) o.seq.forEach((c, i) => { if (c < 0) return; un[c]++; NU++; const a = i ? o.seq[i - 1] : -1; if (a >= 0) C[a * K + c]++; });
    st.G = new Float64Array(K * K); if (NU) for (let a = 0; a < K; a++) { const p = M.softVec(G0.slice(a * K, a * K + K)); let N = 0; for (let c = 0; c < K; c++) N += C[a * K + c]; const q = p.map((x, c) => 0.6 * x + 0.4 * (un[c] + 0.5 / K) / (NU + 0.5)); for (let c = 0; c < K; c++) st.G[a * K + c] = Math.log((C[a * K + c] + 5 * q[c]) / (N + 5)) - Math.log(p[c]); }
    st.G = Array.from(st.G, x => Math.round(x * 1e3) / 1e3); st.minor = mode === 'minor' ? 1 : 0; st.seen = obs.reduce((a, o) => ({ notes: a.notes + o.n.notes, bars: a.bars + o.n.bars, chords: a.chords + o.n.chords }), { notes: 0, bars: 0, chords: 0 }); return st;
  }
  const Learn = { observe, observePiece, absorb, findKey, skyline }; g.Learn = Learn; if (typeof module !== 'undefined') module.exports = Learn;
})(globalThis);
