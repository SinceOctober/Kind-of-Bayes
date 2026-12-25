/* model.js: the joint posterior of Kind of Bayes and its gradient.
 *
 *   z ~ N(0, I)                                       musical parameters are non-centred
 *   styles are blended by you: w_s fixed, log-linear pool of their transition weights, weighted mean of their parameters
 *   theta_k = mu_k + sd_k z,  mu = sum_s w_s mu_s     12 musical parameters
 *   tau, nu ~ GaussianProcess(m, RBF over bars)       latent tension and brightness curves
 *   y_b ~ N(tau_b, s_y)  for the bars you drew        your drawing is data; blank bars are missing data
 *   chord_n | chord_parent ~ softmax(G + color*chroma)   tree-structured Markov model over the form
 *   tau_b | chord ~ N(T(chord), s_H), nu_b | chord ~ N(V(chord), s_V)       virtual evidence: harmony must express the curve
 *   cell_n | cell_parent ~ softmax(U(dens, sync) + copy * similarity)    rhythm as noisy copies of a motif
 *   tau_b | cell ~ N(E(cell) - E_style, s_R)          busy bars are tense bars
 *   motif notes | chord ~ local softmax(omega, leap, register)              your motif, if you gave one
 *
 * Chords and cells are summed out exactly by upward-downward (forward-backward on a tree), so NUTS sees only z.
 * s_H, s_V and s_R are set by the composer ("obey"), not inferred: virtual evidence cannot tell you its own scale, and
 * letting it try makes the variance collapse to zero.
 * After sampling, ffbs() draws chords and cells back from their exact conditional.
 */
(function (g) {
  'use strict';
  const T = g.Theory || require('./theory.js');
  const { CH, K, P, PI, IDX } = T, NP = P.length, LOG2PI = Math.log(2 * Math.PI);

  // ---- form: AA' (8 bars) or AABA (16, 32 bars) ----
  function form(bars) {
    const L = bars === 32 ? 8 : 4, sec = bars === 8 ? ['A', 'A'] : ['A', 'A', 'B', 'A'];
    return { L, sections: sec.map((k, i) => ({ k, i, start: i * L, end: bars === 8 ? (i ? 'full' : 'half') : ['half', 'full', 'half', 'full'][i] })) };
  }
  function harmonyTree(F, hpb) {
    const n = [], A = F.sections.filter(s => s.k === 'A'), B = F.sections.filter(s => s.k === 'B'), slots = F.L * hpb, tail = 2 * hpb, at = {};
    const grp = (secs, start) => {
      let par = -1;
      for (let i = 0; i < slots - tail; i++) { n.push({ parent: par, start: par < 0 ? start : null, where: secs.map(s => ({ bar: s.start + Math.floor(i / hpb), h: i % hpb, w: 1 / secs.length })) }); par = n.length - 1; for (const s of secs) at[(s.start * hpb) + i] = par; }
      for (const s of secs) { let q = par; for (let i = slots - tail; i < slots; i++) { n.push({ parent: q, start: null, where: [{ bar: s.start + Math.floor(i / hpb), h: i % hpb, w: 1 }], cad: i === slots - 1 || (i >= slots - hpb && s.i === F.sections.length - 1) ? s.end : s.end === 'full' && i === slots - 1 - (s.i === F.sections.length - 1 ? hpb : 1) ? 'pre' : null, last: i >= slots - hpb && s.i === F.sections.length - 1 }); q = n.length - 1; at[s.start * hpb + i] = q; } }
    };
    grp(A, 'A'); if (B.length) grp(B, 'B'); return { nodes: n, at };
  }
  // Rhythm: the opening bar is the motif; later bars, and later sections, are noisy copies of it.
  const EDGE = { flow: 0.12, loose: 0.45, copy: 0.75, close: 1.1, inst: 2.1 }, ETYPES = Object.keys(EDGE);
  function rhythmTree(F, cpb) {
    const n = [], at = {}; const node = (parent, edge, extra) => { n.push({ parent, edge, where: [], ...extra }); return n.length - 1; };
    const phrase = (firstParents, edge0) => {
      const id = []; const bar = (b, par, edge) => { const r = []; for (let h = 0; h < cpb; h++) r.push(par ? node(par[h], edge) : h === 0 ? (firstParents ? node(firstParents[0], edge0) : node(-1, null)) : node(r[h - 1], 'flow')); id[b] = r; };
      bar(0); bar(1, id[0], 'loose'); bar(2, id[0], 'close');
      for (let b = 3; b < F.L; b++) bar(b, F.L === 4 ? id[1] : b === 3 ? id[1] : id[b - 4], F.L === 4 || b === 3 ? 'loose' : 'close');
      return id;
    };
    const tA = phrase(null), secA = F.sections.filter(s => s.k === 'A'), secB = F.sections.filter(s => s.k === 'B');
    const inst = (tpl, secs) => { for (const s of secs) for (let b = 0; b < F.L; b++) for (let h = 0; h < cpb; h++) { const lastBar = b === F.L - 1, k = node(tpl[b][h], lastBar ? 'copy' : 'inst', { cad: lastBar ? s.end : (F.L === 8 && b === 3 ? 'breath' : null), pos: [s.i, b, h] }); n[k].where = [{ bar: s.start + b }]; at[(s.start + b) * cpb + h] = k; } };
    inst(tA, secA); if (secB.length) inst(phrase(tA[1], 'loose'), secB); return { nodes: n, at };
  }
  const kids = nodes => { const c = nodes.map(() => []); nodes.forEach((x, i) => { if (x.parent >= 0) c[x.parent].push(i); }); return c; };

  function softRows(U, n) {                                        // row-normalised transition matrix
    const Pm = new Float64Array(n * n); for (let i = 0; i < n; i++) { let m = -Infinity; for (let j = 0; j < n; j++) m = Math.max(m, U[i * n + j]); let s = 0; for (let j = 0; j < n; j++) s += (Pm[i * n + j] = Math.exp(U[i * n + j] - m)); for (let j = 0; j < n; j++) Pm[i * n + j] /= s; } return Pm;
  }
  const softVec = u => { const m = Math.max(...u), e = Float64Array.from(u, x => Math.exp(x - m)); let s = 0; for (const x of e) s += x; for (let i = 0; i < e.length; i++) e[i] /= s; return e; };

  /* Sum-product on a tree. mats[i] is the transition matrix into node i, roots[i] its start vector.
   * lev[i] is log evidence. Returns the log marginal, node marginals, and expected transition counts per matrix. */
  function treeUp(nodes, ch, n, matOf, rootOf, lev) {
    const N = nodes.length, beta = new Array(N), msg = new Array(N); let lz = 0;
    for (let i = N - 1; i >= 0; i--) {
      const b = new Float64Array(n), e = lev[i]; let m = 0; if (e) { m = -Infinity; for (let c = 0; c < n; c++) m = Math.max(m, e[c]); }
      let mx = 0; for (let c = 0; c < n; c++) { let v = e ? Math.exp(e[c] - m) : 1; for (const k of ch[i]) v *= msg[k][c]; b[c] = v; if (v > mx) mx = v; }
      if (!(mx > 0)) return { lz: -Infinity };
      for (let c = 0; c < n; c++) b[c] /= mx; lz += m + Math.log(mx); beta[i] = b;
      if (nodes[i].parent >= 0) { const M = matOf(i), r = new Float64Array(n); for (let a = 0; a < n; a++) { let s = 0; const o = a * n; for (let c = 0; c < n; c++) s += M[o + c] * b[c]; r[a] = s; } msg[i] = r; }
      else { const p = rootOf(i); let s = 0; for (let c = 0; c < n; c++) s += p[c] * b[c]; lz += Math.log(s); }
    }
    return { lz, beta, msg };
  }
  function treeDown(nodes, n, matOf, rootOf, up, count) {
    const gam = new Array(nodes.length);
    for (let i = 0; i < nodes.length; i++) {
      const b = up.beta[i], gm = new Float64Array(n), p = nodes[i].parent;
      if (p < 0) { const r = rootOf(i); let s = 0; for (let c = 0; c < n; c++) s += (gm[c] = r[c] * b[c]); for (let c = 0; c < n; c++) gm[c] /= s; }
      else { const M = matOf(i), gp = gam[p], ms = up.msg[i], C = count(i); for (let a = 0; a < n; a++) { if (gp[a] < 1e-14) continue; const w = gp[a] / ms[a], o = a * n; for (let c = 0; c < n; c++) { const x = w * M[o + c] * b[c]; gm[c] += x; C[o + c] += x; } } }
      gam[i] = gm;
    }
    return gam;
  }
  function treeSample(nodes, n, matOf, rootOf, up, rng) {
    const s = []; for (let i = 0; i < nodes.length; i++) { const b = up.beta[i], p = nodes[i].parent, w = new Float64Array(n), r = p < 0 ? rootOf(i) : matOf(i), o = p < 0 ? 0 : s[p] * n; for (let c = 0; c < n; c++) w[c] = r[o + c] * b[c]; s.push(rng.cat(w)); } return s;
  }

  function cadenceEvidence(kind, mode, fam, last) {
    const v = new Float64Array(K).fill(-7), tonic = mode === 'minor' ? 'i' : 'I', put = o => { for (const k in o) v[IDX[k]] = o[k]; };
    if (kind === 'full') { put({ [tonic]: 0 }); if (!last) put(mode === 'minor' ? { bVI: -2.4, bIII: -2.6 } : { vi: -2.2 }); }
    else if (fam === 'jazz') put({ V: 0, Vb9: -0.2, Vsus: -0.3, subV: -0.5, bVII: -1, IV7: -1.6, IV: -1.4, ii: -1.8, bIII7: -1, VI7: -1.2, Vaug: -0.8 });
    else put({ V: 0, Vsus: -0.4, Vb9: mode === 'minor' ? 0 : -2, v: mode === 'minor' ? -1 : -2.5, IV: -1.3, iv: mode === 'minor' ? -1.2 : -3, bVII: -1.2, ii: -2, Vaug: -2, II7: -2.5, Isus: -2 });
    return v;
  }
  function cellEvidence(cells, kind, h, cpb, last) {
    return Float64Array.from(cells, c => {
      const len = c.s.length, endLong = Math.max(0, ...c.notes.map(x => x[0] + x[1] === len || x[0] + x[1] > len - 3 ? x[1] : 0)), n = c.notes.length; let v = 0;
      if (kind === 'breath') return h === cpb - 1 ? (n <= 2 && c.f.six === 0 ? 0.8 : -0.8) : 0;
      if (h < cpb - 1) { v = c.f.six ? -1.2 : 0; if (kind === 'full') v += n <= 3 && c.s[0] === 'x' ? 0.8 : -1; if (last) return c.s === 'x-------' ? 0 : -60; return v; }
      if (last) return (cpb === 1 ? c.s === 'x-----------' : c.s === '--------') ? 0 : -60;
      if (kind === 'full') { if (cpb === 1) return endLong >= 6 || c.s[0] === 'x' && c.f.rest ? 2.5 : -2; return (c.f.hold ? 2.4 : 0) + (n === 1 && c.notes[0][0] >= 4 ? 1.4 : 0) + (n > 2 ? -3 : 0) + (c.s[0] === 'x' ? -1 : 0); }
      return (endLong >= 4 ? 1 : 0) + (n > 3 ? -1.6 : 0) + c.f.rest * 0.8;
    });
  }

  function build(spec) {
    const { bars, beats, curveT, curveV, sigmaY = 0.25, mode, pins = {}, motif = null, strength = 1 } = spec;
    const st = spec.styles, S = st.length, lead = st.reduce((a, b) => b.w > a.w ? b : a).style, hpb = spec.hpb || (beats === 3 ? 1 : lead.hpb), cpb = beats === 4 ? 2 : 1, fam = lead.fam;
    const cells = T.cells(beats); let motifCells = null;
    const len = beats === 4 ? 8 : 12;
    if (motif && motif.notes.length) {                              // the user's own rhythm joins the vocabulary
      motifCells = []; for (let h = 0; h < cpb; h++) { let s = ''; for (let i = 0; i < len; i++) { const t = h * len + i, on = motif.notes.find(x => x.t === t), in_ = motif.notes.find(x => x.t < t && x.t + x.d > t); s += on ? 'x' : in_ ? '-' : '.'; } let k = cells.findIndex(c => c.s === s); if (k < 0) { cells.push(T.cellInfo(s, beats)); k = cells.length - 1; } motifCells.push(k); }
    }
    const KR = cells.length, F = form(bars), H = harmonyTree(F, hpb), R = rhythmTree(F, cpb), hk = kids(H.nodes), rk = kids(R.nodes);
    const Gs = [], sA = [], sB = [], Us = [], Es = []; const obey = spec.obey || st.reduce((a, x) => a + x.w * x.style.p.obey, 0) / st.reduce((a, x) => a + x.w, 0); const chroma = T.chromaIn(mode), dn = cells.map(c => c.dn), sy = cells.map(c => c.f.sync), E = cells.map(c => c.E);
    const M = st.map(({ style }) => P.map(p => p.u(style.p[p.k])));
    for (const { style } of st) {
      const h = T.harmonyMatrix(style.h, mode); if (style.G) for (let i = 0; i < K * K; i++) h.G[i] += style.G[i]; Gs.push(h.G); sA.push(h.sA); sB.push(h.sB);
      const u = T.rhythmWeights(style.r, cells); if (style.U && style.U[beats]) style.U[beats].forEach((x, i) => { u[i] += x; }); if (motifCells) for (let i = T.cells(beats).length; i < KR; i++) u[i] = -1; Us.push(u);
      const p = softVec(u.map((x, i) => x + style.p.dens * dn[i] + style.p.sync * sy[i])); let e = 0; p.forEach((x, i) => { e += x * E[i]; }); Es.push(e);
    }
    // Log-linear pool: one blended prior from the chosen styles, at the proportions the composer set.
    const wt = st.map(x => x.w), wSum = wt.reduce((a, b) => a + b, 0), blend = list => { const v = new Float64Array(list[0].length); list.forEach((x, s) => { for (let i = 0; i < v.length; i++) v[i] += wt[s] / wSum * x[i]; }); return v; };
    const G0 = blend(Gs), stA = blend(sA), stB = blend(sB), U0 = blend(Us), mu = blend(M), aR = blend(Es.map(e => [e]))[0];
    const sims = new Float64Array(KR * KR); for (let a = 0; a < KR; a++) for (let b = 0; b < KR; b++) sims[a * KR + b] = T.sim(cells[a], cells[b]);
    // hard and soft evidence that does not depend on theta
    const pull = st.reduce((a, x) => a + x.w * Math.min(3, x.style.h.res ?? 2), 0) / st.reduce((a, x) => a + x.w, 0);   // how strongly these styles want V before I
    const hEv = H.nodes.map(n => n.cad === 'pre' ? Float64Array.from(CH, c => T.isDom(c) && [7, 1].includes(c.root) || c.type === 'sus' && c.root === 7 ? 0 : c.id === 'viio' ? -0.3 * pull : -pull) : n.cad ? cadenceEvidence(n.cad, mode, fam, n.last) : null);
    for (const b in pins) for (let h = 0; h < hpb; h++) { if (pins[b][h] == null) continue; const i = H.at[+b * hpb + h]; hEv[i] = Float64Array.from({ length: K }, (_, c) => c === pins[b][h] ? 0 : -60); }
    const rEv = R.nodes.map(n => { if (!n.pos) return null; const [s, b, h] = n.pos; if (motifCells && b === 0 && F.sections[s].k === 'A') return Float64Array.from({ length: KR }, (_, c) => c === motifCells[h] ? 0 : -60); return n.cad ? cellEvidence(cells, n.cad, h, cpb, n.cad === 'full' && s === F.sections.length - 1 && b === F.L - 1) : null; });
    // motif notes per harmony slot, with chord-fit tables
    const mot = []; const PLO = 52, PN = 45;
    if (motif && motif.notes.length) { const sl = beats * 4 / hpb; motif.notes.forEach((x, i) => mot.push({ p: x.p, prev: i ? motif.notes[i - 1].p : null, node: H.at[Math.floor(x.t / sl)], w: beatWeight(x.t, x.d, beats) })); }
    const fits = mot.map(m => CH.map((c, ci) => Float64Array.from({ length: PN }, (_, q) => fit(PLO + q, ci, m.w, spec.pc, mode, lead.m))));

    // Gaussian-process prior over bars
    const ell = spec.ell || Math.max(2, bars / 7), amp = 0.75, L = new Float64Array(bars * bars);
    { const C = (i, j) => Math.exp(-0.5 * ((i - j) / ell) ** 2) + (i === j ? 0.02 : 0); for (let i = 0; i < bars; i++) for (let j = 0; j <= i; j++) { let s = C(i, j); for (let k = 0; k < j; k++) s -= L[i * bars + k] * L[j * bars + k]; L[i * bars + j] = i === j ? Math.sqrt(s) : s / L[j * bars + j]; } }
    /* The curves are written as tau = m + amp * A z. A is the Cholesky factor of the approximate posterior covariance
     * (prior plus the precision that drawing, harmony and rhythm add), so z is close to isotropic and NUTS needs few steps.
     * This is a change of coordinates only: the prior on tau stays the Gaussian process, as z' Q z with Q = A' C^-1 A. */
    function precondition(prec) {
      const n = bars, solveL = v => { const x = new Float64Array(n); for (let i = 0; i < n; i++) { let t = v[i]; for (let k = 0; k < i; k++) t -= L[i * n + k] * x[k]; x[i] = t / L[i * n + i]; } return x; };
      const chol = X => { const R = new Float64Array(n * n); for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) { let t = X[i * n + j]; for (let k = 0; k < j; k++) t -= R[i * n + k] * R[j * n + k]; R[i * n + j] = i === j ? Math.sqrt(t) : t / R[j * n + j]; } return R; };
      // posterior covariance = L (I + L' D L)^-1 L'
      const X = new Float64Array(n * n); for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { let t = i === j ? 1 : 0; for (let k = Math.max(i, j); k < n; k++) t += L[k * n + i] * prec[k] * L[k * n + j]; X[i * n + j] = t; }
      const R = chol(X), cov = new Float64Array(n * n), Z = []; for (let r = 0; r < n; r++) { const x = new Float64Array(n); for (let i = 0; i < n; i++) { let t = L[r * n + i]; for (let k = 0; k < i; k++) t -= R[i * n + k] * x[k]; x[i] = t / R[i * n + i]; } Z.push(x); }
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { let t = i === j ? 1e-9 : 0; for (let k = 0; k < n; k++) t += Z[i][k] * Z[j][k]; cov[i * n + j] = t; }
      const A = chol(cov), cols = Array.from({ length: n }, (_, j) => solveL(Float64Array.from({ length: n }, (_, i) => A[i * n + j]))), Q = new Float64Array(n * n);
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { let t = 0; for (let k = 0; k < n; k++) t += cols[i][k] * cols[j][k]; Q[i * n + j] = t; } return { A, Q };
    }
    const preT = precondition(Float64Array.from({ length: bars }, (_, b) => amp * amp * ((curveT[b] != null ? 1 / sigmaY ** 2 : 0) + 0.45 * hpb / (0.55 * obey) ** 2 + 0.45 * cpb / (0.75 * obey) ** 2))), preV = precondition(Float64Array.from({ length: bars }, (_, b) => amp * amp * ((curveV[b] != null ? 1 / sigmaY ** 2 : 0) + 0.45 * hpb / (0.6 * obey) ** 2)));
    const lowMul = (A, z, o) => { const r = new Float64Array(bars); for (let i = 0; i < bars; i++) { let t = 0; for (let j = 0; j <= i; j++) t += A[i * bars + j] * z[o + j]; r[i] = t; } return r; };
    const quad = (Q, z, o, grad) => { let v = 0; for (let i = 0; i < bars; i++) { let t = 0; for (let j = 0; j < bars; j++) t += Q[i * bars + j] * z[o + j]; v += t * z[o + i]; if (grad) grad[o + i] -= t; } return -0.5 * v; };
    const logPrior = (z, grad) => { let v = 0; for (let i = 0; i < oT; i++) { v -= 0.5 * z[i] * z[i]; if (grad) grad[i] -= z[i]; } return v + quad(preT.Q, z, oT, grad) + quad(preV.Q, z, oV, grad); };
    const mT = Float64Array.from({ length: bars }, (_, b) => { const x = (b + 0.5) / bars; return -0.55 + 1.1 * Math.exp(-0.5 * ((x - 0.68) / 0.2) ** 2); }), mV = new Float64Array(bars).fill(mode === 'minor' ? -0.35 : 0.25);

    const sd = P.map(p => p.sd / Math.sqrt(strength));
    const oT = NP, oV = oT + bars, dim = oV + bars;

    function unpack(z) {
      const th = new Float64Array(NP); for (let k = 0; k < NP; k++) th[k] = mu[k] + sd[k] * z[k];
      const tau = lowMul(preT.A, z, oT), nu = lowMul(preV.A, z, oV); for (let i = 0; i < bars; i++) { tau[i] = mT[i] + amp * tau[i]; nu[i] = mV[i] + amp * nu[i]; }
      return { th, tau, nu };
    }
    // Everything the two trees need, given the continuous unknowns.
    function tables(u) {
      const { th, tau, nu } = u, G = Float64Array.from(G0), U = Float64Array.from(U0);
      const kap = th[PI.color], rho = Math.exp(th[PI.copy]), ob = obey, sH = 0.55 * ob, sV = 0.6 * ob, sR = 0.75 * ob;
      for (let i = 0; i < K; i++) for (let c = 0; c < K; c++) G[i * K + c] += kap * chroma[c];
      const PG = softRows(G, K), pA = softVec(stA), pB = softVec(stB); for (let c = 0; c < KR; c++) U[c] += th[PI.dens] * dn[c] + th[PI.sync] * sy[c];
      const PR = {}; for (const e of ETYPES) { const X = new Float64Array(KR * KR); for (let i = 0; i < KR; i++) for (let c = 0; c < KR; c++) X[i * KR + c] = U[c] + EDGE[e] * rho * sims[i * KR + c]; PR[e] = softRows(X, KR); } const pR = softVec(U);
      const lH = H.nodes.map((n, i) => { const v = new Float64Array(K); for (let c = 0; c < K; c++) { let x = hEv[i] ? hEv[i][c] : 0; for (const q of n.where) { const d = (tau[q.bar] - CH[c].T) / sH, e = (nu[q.bar] - CH[c].V) / sV; x -= q.w * (0.5 * (d * d + e * e) + Math.log(sH * sV)); } v[c] = x; } return v; });
      const lR = R.nodes.map((n, i) => { if (!n.where.length && !rEv[i]) return null; const v = new Float64Array(KR); for (let c = 0; c < KR; c++) { let x = rEv[i] ? rEv[i][c] : 0; for (const q of n.where) { const d = (tau[q.bar] - E[c] + aR) / sR; x -= 0.5 * d * d + Math.log(sR); } v[c] = x; } return v; });
      return { G, PG, pA, pB, PR, pR, lH, lR, sH, sV, sR, rho };
    }
    // Motif likelihood for each chord, and (if wanted) its gradient under chord weights gam.
    function motifTerm(u, lH, gam, out) {
      const om = Math.exp(u.th[PI.omega]), il = Math.exp(-u.th[PI.leap]), t0 = u.tau[0], r = u.th[PI.reg] + u.th[PI.span] * t0, s = new Float64Array(PN);
      mot.forEach((m, mi) => {
        for (let c = 0; c < K; c++) {
          const wt = gam ? gam[m.node][c] : 1; if (gam && wt < 1e-9) continue; const f = fits[mi][c]; let mx = -Infinity;
          for (let q = 0; q < PN; q++) { const p = PLO + q; s[q] = om * f[q] - (m.prev === null ? 0 : Math.abs(p - m.prev) * il) - (p - r) * (p - r) / 72; if (s[q] > mx) mx = s[q]; }
          let Z = 0, ef = 0, ed = 0, ep = 0; for (let q = 0; q < PN; q++) { const e = Math.exp(s[q] - mx); Z += e; if (gam) { ef += e * f[q]; if (m.prev !== null) ed += e * Math.abs(PLO + q - m.prev); ep += e * (PLO + q); } }
          const q0 = Math.max(0, Math.min(PN - 1, m.p - PLO));
          if (!gam) lH[m.node][c] += s[q0] - mx - Math.log(Z);
          else { const p = PLO + q0; out.om += wt * (f[q0] - ef / Z) * om; if (m.prev !== null) out.leap += wt * (Math.abs(p - m.prev) - ed / Z) * il; out.r += wt * (p - ep / Z) / 36; }
        }
      });
    }

    /* Fast path. Same quantities as treeUp/treeDown, with three savings: similarity takes few distinct values, so the copy
     * kernels need almost no exp(); expected statistics are accumulated as vectors where the full count matrix is not needed;
     * buffers are reused. test/model.test.js checks it against finite differences and against the plain tree code. */
    const simVals = [...new Set(sims)], simIdx = Int32Array.from(sims, x => simVals.indexOf(x)), NH = H.nodes.length, NRn = R.nodes.length;
    const eG = new Float64Array(K * K); for (let a = 0; a < K; a++) { let m = -Infinity; for (let c = 0; c < K; c++) m = Math.max(m, G0[a * K + c]); for (let c = 0; c < K; c++) eG[a * K + c] = Math.exp(G0[a * K + c] - m); }
    const pA = softVec(stA), pB = softVec(stB);
    const vec = (n, k) => Array.from({ length: n }, () => new Float64Array(k));
    const W = { PG: new Float64Array(K * K), hb: vec(NH, K), hm: vec(NH, K), hg: vec(NH, K), he: vec(NH, K), rb: vec(NRn, KR), rm: vec(NRn, KR), rs: vec(NRn, KR), rg: vec(NRn, KR), re: vec(NRn, KR), PR: {}, SR: {}, row: {} };
    for (const e of ETYPES) { W.PR[e] = new Float64Array(KR * KR); W.SR[e] = new Float64Array(KR); W.row[e] = new Float64Array(KR); }
    const Ht = Float64Array.from(CH, c => c.T), Hv = Float64Array.from(CH, c => c.V), Ea = Float64Array.from(E), Dn = Float64Array.from(dn), Sy = Float64Array.from(sy), EDG = R.nodes.map(n => n.edge);

    function logp(z, grad) {
      const u = unpack(z), { tau, nu, th } = u; let lp = logPrior(z, null);
      const dT = new Float64Array(bars), dV = new Float64Array(bars), dth = new Float64Array(NP);
      for (let b = 0; b < bars; b++) { if (curveT[b] != null) { const d = (curveT[b] - tau[b]) / sigmaY; lp -= 0.5 * d * d; dT[b] += d / sigmaY; } if (curveV[b] != null) { const d = (curveV[b] - nu[b]) / sigmaY; lp -= 0.5 * d * d; dV[b] += d / sigmaY; } }
      const kap = th[PI.color], rho = Math.exp(th[PI.copy]), ob = obey, sH2 = (0.55 * ob) ** 2, sV2 = (0.6 * ob) ** 2, sR2 = (0.75 * ob) ** 2, cHV = Math.log(Math.sqrt(sH2 * sV2)), cR = Math.log(Math.sqrt(sR2));
      if (!(rho < 1e6) || !isFinite(kap)) { if (grad) grad.fill(0); return -Infinity; }
      // chord transition matrix
      const PG = W.PG, ec = new Float64Array(K); for (let c = 0; c < K; c++) ec[c] = Math.exp(kap * chroma[c]);
      for (let a = 0, o = 0; a < K; a++, o += K) { let t = 0; for (let c = 0; c < K; c++) t += (PG[o + c] = eG[o + c] * ec[c]); t = 1 / t; for (let c = 0; c < K; c++) PG[o + c] *= t; }
      // harmony evidence and upward pass
      for (let i = 0; i < NH; i++) { const v = W.he[i], e0 = hEv[i], wh = H.nodes[i].where; for (let c = 0; c < K; c++) { let x = e0 ? e0[c] : 0; for (let q = 0; q < wh.length; q++) { const b = wh[q].bar, d = tau[b] - Ht[c], e = nu[b] - Hv[c]; x -= wh[q].w * (0.5 * (d * d / sH2 + e * e / sV2) + cHV); } v[c] = x; } }
      if (mot.length) motifTerm(u, W.he, null, null);
      for (let i = NH - 1; i >= 0; i--) {
        const e = W.he[i], b = W.hb[i], ks = hk[i]; let m = -Infinity, mx = 0; for (let c = 0; c < K; c++) if (e[c] > m) m = e[c];
        for (let c = 0; c < K; c++) { let v = Math.exp(e[c] - m); for (let q = 0; q < ks.length; q++) v *= W.hm[ks[q]][c]; b[c] = v; if (v > mx) mx = v; }
        if (!(mx > 0)) { if (grad) grad.fill(0); return -Infinity; } lp += m + Math.log(mx); mx = 1 / mx; for (let c = 0; c < K; c++) b[c] *= mx;
        if (H.nodes[i].parent >= 0) { const r = W.hm[i]; for (let a = 0, o = 0; a < K; a++, o += K) { let t = 0; for (let c = 0; c < K; c++) t += PG[o + c] * b[c]; r[a] = t; } }
        else { const p = H.nodes[i].start === 'A' ? pA : pB; let t = 0; for (let c = 0; c < K; c++) t += p[c] * b[c]; lp += Math.log(t); }
      }
      // rhythm kernels, evidence, upward pass
      const U = Float64Array.from(U0); for (let c = 0; c < KR; c++) U[c] += th[PI.dens] * Dn[c] + th[PI.sync] * Sy[c]; const pR = softVec(U);
      for (const e of ETYPES) { const X = W.PR[e], ev = simVals.map(v => Math.exp(EDGE[e] * rho * v)); for (let a = 0, o = 0; a < KR; a++, o += KR) { let t = 0; for (let c = 0; c < KR; c++) t += (X[o + c] = pR[c] * ev[simIdx[o + c]]); t = 1 / t; let sm = 0; for (let c = 0; c < KR; c++) { X[o + c] *= t; sm += X[o + c] * sims[o + c]; } W.SR[e][a] = sm; } W.row[e].fill(0); }
      for (let i = 0; i < NRn; i++) { const v = W.re[i], e0 = rEv[i], wh = R.nodes[i].where; for (let c = 0; c < KR; c++) { let x = e0 ? e0[c] : 0; for (let q = 0; q < wh.length; q++) { const d = tau[wh[q].bar] - Ea[c] + aR; x -= 0.5 * d * d / sR2 + cR; } v[c] = x; } }
      for (let i = NRn - 1; i >= 0; i--) {
        const e = W.re[i], b = W.rb[i], ks = rk[i]; let m = -Infinity, mx = 0; for (let c = 0; c < KR; c++) if (e[c] > m) m = e[c];
        for (let c = 0; c < KR; c++) { let v = Math.exp(e[c] - m); for (let q = 0; q < ks.length; q++) v *= W.rm[ks[q]][c]; b[c] = v; if (v > mx) mx = v; }
        if (!(mx > 0)) { if (grad) grad.fill(0); return -Infinity; } lp += m + Math.log(mx); mx = 1 / mx; for (let c = 0; c < KR; c++) b[c] *= mx;
        if (R.nodes[i].parent >= 0) { const X = W.PR[EDG[i]], r = W.rm[i], r2 = W.rs[i]; for (let a = 0, o = 0; a < KR; a++, o += KR) { let t = 0, t2 = 0; for (let c = 0; c < KR; c++) { const y = X[o + c] * b[c]; t += y; t2 += y * sims[o + c]; } r[a] = t; r2[a] = t2; } }
        else { let t = 0; for (let c = 0; c < KR; c++) t += pR[c] * b[c]; lp += Math.log(t); }
      }
      if (!grad) return lp; if (!isFinite(lp)) { grad.fill(0); return -Infinity; }
      // harmony downward pass
      const rowH = new Float64Array(K), gH = new Float64Array(K);
      for (let i = 0; i < NH; i++) {
        const nd = H.nodes[i], b = W.hb[i], gm = W.hg[i]; gm.fill(0);
        if (nd.parent < 0) { const p = nd.start === 'A' ? pA : pB; let t = 0; for (let c = 0; c < K; c++) t += (gm[c] = p[c] * b[c]); for (let c = 0; c < K; c++) gm[c] /= t; }
        else {
          const gp = W.hg[nd.parent], ms = W.hm[i]; for (let a = 0, o = 0; a < K; a++, o += K) { rowH[a] += gp[a]; if (gp[a] < 1e-13) continue; const x = gp[a] / ms[a]; for (let c = 0; c < K; c++) gm[c] += x * PG[o + c]; }
          for (let c = 0; c < K; c++) gm[c] *= b[c]; for (let c = 0; c < K; c++) gH[c] += gm[c];
        }
        for (const q of nd.where) { let a1 = 0, b1 = 0; for (let c = 0; c < K; c++) { const x = Ht[c] - tau[q.bar], y = Hv[c] - nu[q.bar]; a1 += gm[c] * x; b1 += gm[c] * y; } dT[q.bar] += q.w * a1 / sH2; dV[q.bar] += q.w * b1 / sV2; }
      }
      for (let a = 0, o = 0; a < K; a++, o += K) { const r = rowH[a]; if (r === 0) continue; for (let c = 0; c < K; c++) gH[c] -= r * PG[o + c]; }
      for (let c = 0; c < K; c++) dth[PI.color] += gH[c] * chroma[c];
      if (mot.length) { const o = { om: 0, leap: 0, r: 0 }; motifTerm(u, null, W.hg, o); dth[PI.omega] += o.om; dth[PI.leap] += o.leap; dth[PI.reg] += o.r; dth[PI.span] += o.r * tau[0]; dT[0] += o.r * th[PI.span]; }
      // rhythm downward pass
      const dU = new Float64Array(KR);
      for (let i = 0; i < NRn; i++) {
        const nd = R.nodes[i], b = W.rb[i], gm = W.rg[i]; gm.fill(0);
        if (nd.parent < 0) { let t = 0; for (let c = 0; c < KR; c++) t += (gm[c] = pR[c] * b[c]); for (let c = 0; c < KR; c++) { gm[c] /= t; dU[c] += gm[c] - pR[c]; } }
        else {
          const e = EDG[i], X = W.PR[e], rw = W.row[e], gp = W.rg[nd.parent], ms = W.rm[i], m2 = W.rs[i]; let sm = 0;
          for (let a = 0, o = 0; a < KR; a++, o += KR) { const ga = gp[a]; if (ga < 1e-13) continue; rw[a] += ga; const x = ga / ms[a]; sm += x * m2[a]; for (let c = 0; c < KR; c++) gm[c] += x * X[o + c]; }
          for (let c = 0; c < KR; c++) { gm[c] *= b[c]; dU[c] += gm[c]; } dth[PI.copy] += sm * EDGE[e] * rho;
        }
        for (const q of nd.where) { let a1 = 0; for (let c = 0; c < KR; c++) { const x = Ea[c] - aR - tau[q.bar]; a1 += gm[c] * x; } dT[q.bar] += a1 / sR2; }
      }
      for (const e of ETYPES) { const X = W.PR[e], rw = W.row[e], sr = W.SR[e]; let sm = 0; for (let a = 0, o = 0; a < KR; a++, o += KR) { const r = rw[a]; if (r === 0) continue; sm += r * sr[a]; for (let c = 0; c < KR; c++) dU[c] -= r * X[o + c]; } dth[PI.copy] -= sm * EDGE[e] * rho; }
      for (let c = 0; c < KR; c++) { dth[PI.dens] += dU[c] * Dn[c]; dth[PI.sync] += dU[c] * Sy[c]; }
      // back through the reparameterisation
      grad.fill(0); logPrior(z, grad);
      for (let k = 0; k < NP; k++) grad[k] += sd[k] * dth[k];
      for (let j = 0; j < bars; j++) { let x = 0, y = 0; for (let i = j; i < bars; i++) { x += preT.A[i * bars + j] * dT[i]; y += preV.A[i * bars + j] * dV[i]; } grad[oT + j] += amp * x; grad[oV + j] += amp * y; }
      return lp;
    }
    // The same density through the plain tree code, for testing.
    function logpPlain(z) {
      const u = unpack(z), t = tables(u); let lp = logPrior(z, null);
      for (let b = 0; b < bars; b++) { if (curveT[b] != null) lp -= 0.5 * ((curveT[b] - u.tau[b]) / sigmaY) ** 2; if (curveV[b] != null) lp -= 0.5 * ((curveV[b] - u.nu[b]) / sigmaY) ** 2; }
      if (mot.length) motifTerm(u, t.lH, null, null);
      return lp + treeUp(H.nodes, hk, K, () => t.PG, i => H.nodes[i].start === 'A' ? t.pA : t.pB, t.lH).lz + treeUp(R.nodes, rk, KR, i => t.PR[R.nodes[i].edge], () => t.pR, t.lR).lz;
    }
    function ffbs(z, rng) {
      const u = unpack(z), t = tables(u); if (mot.length) motifTerm(u, t.lH, null, null);
      const mH = () => t.PG, rH = i => H.nodes[i].start === 'A' ? t.pA : t.pB, up = treeUp(H.nodes, hk, K, mH, rH, t.lH), mR = i => t.PR[R.nodes[i].edge], rR = () => t.pR, ur = treeUp(R.nodes, rk, KR, mR, rR, t.lR);
      const hs = treeSample(H.nodes, K, mH, rH, up, rng), rs = treeSample(R.nodes, KR, mR, rR, ur, rng);
      return { ...u, chords: Array.from({ length: bars * hpb }, (_, i) => hs[H.at[i]]), cells: Array.from({ length: bars * cpb }, (_, i) => cells[rs[R.at[i]]]) };
    }
    return { dim, logp, logpPlain, ffbs, unpack, tables, form: F, hpb, cpb, cells, spec, H, R, hk, rk, oT, oV, sd, mu, mT, mV, amp, L, obey, aR, U0, G0, stA, stB, chroma, sims, dn, sy, E, hEv, rEv, EDGE, lead, natural: th => Array.from(th, (x, k) => P[k].f(x)) };
  }

  const beatWeight = (t, d, beats) => { const p = t % (beats * 4), b = p === 0 ? 1 : p % 4 === 0 ? (beats === 4 && p === 8 ? 0.85 : 0.6) : p % 2 === 0 ? 0.25 : 0.1; return Math.min(1, b + (d >= 6 ? 0.35 : d >= 4 ? 0.15 : 0)); };
  // Scale that goes with a chord: the key's scale, bent around the chord's foreign tones.
  const KEYSCALE = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
  const scaleCache = {};
  function chordScale(ci, mode, lyd) {
    const key = ci + mode + (lyd ? 1 : 0); if (scaleCache[key]) return scaleCache[key]; const c = CH[ci], ct = T.chordInfo(ci, 1).ivs.map(i => T.mod(i + c.root, 12)), s = new Set(KEYSCALE[mode]);
    for (const x of ct) if (!s.has(x)) { for (const y of [T.mod(x + 1, 12), T.mod(x - 1, 12)]) if (!ct.includes(y)) s.delete(y); s.add(x); }
    if (lyd && c.type === 'maj') { const f4 = T.mod(c.root + 5, 12), s4 = T.mod(c.root + 6, 12); if (s.has(f4) && !ct.includes(f4)) { s.delete(f4); s.add(s4); } }
    return (scaleCache[key] = { set: s, ct });
  }
  /* How well pitch p sits on chord ci at metric weight w. m holds the style's melodic habits. */
  function fit(p, ci, w, pc, mode, m) {
    const rel = T.mod(p - pc, 12), c = CH[ci], { set, ct } = chordScale(ci, mode, false), iv = T.mod(rel - c.root, 12);
    if (ct.includes(rel)) { const col = iv === 0 ? 0.75 : iv === 7 ? 0.8 : iv === 3 || iv === 4 ? 1 : 0.55 + 0.4 * Math.min(1, m.ext || 0); return col * (0.35 + 0.65 * w); }
    if (set.has(rel)) { const av = (iv === 5 && ct.some(x => T.mod(x - c.root, 12) === 4)) || ct.includes(T.mod(rel - 1, 12)); let v = -0.1 - 1.0 * w; if (av) v -= 0.9 * w; else if (iv === 2 || iv === 9) v += (m.ext || 0) * 1.15 * w; if (m.pent && ![0, 2, 4, 7, 9].includes(mode === 'minor' ? T.mod(rel - 3, 12) : rel)) v -= 0.35 * m.pent; return v; }
    let v = -2.6 - 1.4 * w + (m.chrom || 0) * 0.9 * (1 - w); if (m.blue && [3, 6, 10].includes(rel)) v += m.blue * 1.3; return v;
  }

  const Model = { build, form, fit, beatWeight, chordScale, softVec, treeUp, treeDown, treeSample };
  g.Model = Model; if (typeof module !== 'undefined') module.exports = Model;
})(globalThis);
