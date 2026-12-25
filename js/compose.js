/* compose.js: from one posterior draw to a playable score.
 * The melody is itself a draw: a second-order Markov chain over pitch, conditional on the sampled chords, rhythm, curves and
 * parameters, sampled exactly by backward filtering and forward sampling. It is a normalised conditional distribution, so it
 * integrates to one and does not touch the NUTS target. Accompaniment is chosen by voice leading inside a style texture.
 */
(function (g) {
  'use strict';
  const T = g.Theory || require('./theory.js'), M = g.Model || require('./model.js'), S = g.Score || require('./score.js'), N = g.NUTS || require('./nuts.js');
  const { CH, P } = T, mod = T.mod, clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  /* Sample pitches for a run of notes. notes[i] = {t,d,w,ci,r, fix?, abs?, wAbs?, dRef?, wSeq?, bonus?(rel,p)} */
  const cls = d => d === 0 ? 0 : d > 0 ? (d <= 2 ? 1 : 3) : (d >= -2 ? 2 : 4);
  function sampleLine(notes, c, prev, rng) {
    const lo = c.lo, Q = c.hi - c.lo + 1, n = notes.length; if (!n) return [];
    const un = notes.map(x => Float64Array.from({ length: Q }, (_, q) => {
      const p = lo + q; if (x.fix != null) return p === x.fix ? 0 : -1e3;
      let v = c.omega * M.fit(p, x.ci, x.w, c.pc, c.mode, c.m) - (p - x.r) ** 2 / (2 * c.sr * c.sr); if (x.abs != null) { const e = Math.abs(p - x.abs); v -= x.wAbs * Math.min(e, 5) / 1.2; } if (x.bonus) v += x.bonus(mod(p - c.pc, 12), p); return v;
    }));
    const inS = notes.map(x => Uint8Array.from({ length: Q }, (_, q) => M.chordScale(x.ci, c.mode).set.has(mod(lo + q - c.pc, 12)) ? 1 : 0)), inC = notes.map(x => Uint8Array.from({ length: Q }, (_, q) => M.chordScale(x.ci, c.mode).ct.includes(mod(lo + q - c.pc, 12)) ? 1 : 0));
    const edge = (i, a, mv, b, ia, ic) => {                       // from pitch a (note i-1) to pitch b (note i)
      const x = notes[i], d = b - a, D = Math.abs(d); if (D > 12) return -1e3;
      let v = -D / c.leap; if (D === 0) v += c.m.rep - 1.1 - (mv === 0 ? 0.9 : 0); else if (D === 6) v -= 0.9; else if (D === 10 || D === 11) v -= 1.6; else if (D === 12) v += 1;
      if (D >= 3 && ic && inC[i][b - lo]) v += 0.6 * c.m.arp; if (x.d <= 1 && D > 4) v -= 0.12 * D;
      if (mv === 3) v += d > 0 ? -1.6 + 0.9 * c.m.arp : D <= 2 && D > 0 ? 0.7 : 0; if (mv === 4) v += d < 0 ? -1.6 + 0.9 * c.m.arp : D <= 2 && D > 0 ? 0.7 : 0;
      if (mv === 1 && d > 0 && D <= 2 || mv === 2 && d < 0 && D <= 2) v += c.m.cont;
      if (!ia) v += D === 1 ? 0.6 : D === 2 ? -0.8 : -3.2;
      if (x.dRef != null) v -= x.wSeq * Math.min(Math.abs(d - x.dRef), 5) / 1.6; if (c.edge) v += c.edge(i, a, b); return v;
    };
    const beta = Array.from({ length: n }, () => new Float64Array(Q * 5).fill(0));
    const row = (i, a, mv, ia, ic) => { const w = new Float64Array(Q); let m = -Infinity; for (let q = 0; q < Q; q++) { const b = lo + q; w[q] = edge(i, a, mv, b, ia, ic) + un[i][q] + beta[i][q * 5 + cls(b - a)]; if (w[q] > m) m = w[q]; } return [w, m]; };
    for (let i = n - 2; i >= 0; i--) for (let q = 0; q < Q; q++) for (let mv = 0; mv < 5; mv++) { const [w, m] = row(i + 1, lo + q, mv, inS[i][q], inC[i][q]); let s = 0; for (const x of w) s += Math.exp(x - m); beta[i][q * 5 + mv] = m + Math.log(s); }
    const out = []; let a, mv;
    for (let i = 0; i < n; i++) {
      let w, m; if (i === 0 && prev == null) { w = Float64Array.from({ length: Q }, (_, q) => un[0][q] + beta[0][q * 5]); m = Math.max(...w); } else if (i === 0) [w, m] = row(0, prev, 0, 1, 1); else [w, m] = row(i, a, mv, inS[i - 1][a - lo], inC[i - 1][a - lo]);
      const q = rng.cat(w.map(x => Math.exp(x - m))), b = lo + q; mv = i === 0 && prev == null ? 0 : cls(b - (i ? a : prev)); a = b; out.push(b);
    }
    return out;
  }

  // ---- voicings ----
  const ROOTLESS = { maj: [4, 7, 11, 14], min: [3, 7, 10, 14], min6: [3, 7, 9, 14], dom: [4, 9, 10, 14], domb9: [4, 8, 10, 13], hdim: [3, 6, 10, 12], dim: [0, 3, 6, 9], sus: [5, 9, 10, 14], aug: [4, 8, 10, 14] };
  function close(pcs, lo, hi) {                                      // every close-position stack of these pitch classes inside a range
    const out = [], u = [...new Set(pcs.map(x => mod(x, 12)))].sort((a, b) => a - b); for (let b = lo; b <= hi; b++) { const i = u.indexOf(mod(b, 12)); if (i < 0) continue; const v = [b]; for (let k = 1; k < u.length; k++) { const want = u[(i + k) % u.length]; let p = v[v.length - 1] + 1; while (mod(p, 12) !== want) p++; v.push(p); } if (v[v.length - 1] <= hi) out.push(v); } return out;
  }
  function lead(prev, cands, centre) { let best = cands[0], bc = Infinity; for (const v of cands) { let s = 0; if (prev) { for (const p of v) s += Math.min(...prev.map(q => Math.abs(q - p))); for (const q of prev) s += Math.min(...v.map(p => Math.abs(q - p))); } const mid = v.reduce((a, b) => a + b, 0) / v.length; s += Math.abs(mid - centre) * 0.45; if (s < bc) { bc = s; best = v; } } return best; }
  const nearest = (pc, target, lo, hi) => { let b = null; for (let p = lo; p <= hi; p++) if (mod(p, 12) === mod(pc, 12) && (b === null || Math.abs(p - target) < Math.abs(b - target))) b = p; return b; };

  function compose(model, z, seed, opt = {}) {
    const rng = N.RNG(seed * 7919 + 13), d = model.ffbs(z, rng), { spec, hpb, cpb, form, lead: st } = model, { bars, beats, pc, mode } = spec, BAR = beats * 4, total = bars * BAR, th = {}; P.forEach((p, i) => { th[p.k] = p.f(d.th[i]); });
    const jazz = st.fam === 'jazz', m = spec.styles.length === 1 ? st.m : blendM(spec.styles), slotLen = BAR / hpb, last = total - BAR;
    let lvl = th.color < (st.fam === 'classical' ? 0.6 : 0.25) ? 0 : th.color < 1.2 ? 1 : 2; if (jazz) lvl = Math.max(1, lvl);
    // ---- chords ----
    const segs = d.chords.map((ci, i) => ({ t: i * slotLen, d: slotLen, ci })), chords = []; for (const s of segs) { const p = chords[chords.length - 1]; if (p && p.ci === s.ci && p.t + p.d === s.t) p.d += s.d; else chords.push({ ...s }); }
    const tonicLof = S.keyFifths({ pc, mode }) - S.MODE_SHIFT[mode];
    for (const c of chords) { const x = T.chordInfo(c.ci, lvl), a = CH[c.ci]; c.root = mod(pc + a.root, 12); c.ivs = x.ivs.map(i => i % 12); c.kind = x.kind; c.lof = tonicLof + a.lof; while (c.lof < -7) c.lof += 12; while (c.lof > 8) c.lof -= 12; c.sym = S.lofText(c.lof) + x.suf; c.roman = a.id; }
    const chAt = t => { let r = chords[0]; for (const c of chords) { if (c.t <= t) r = c; else break; } return r; };
    // ---- rhythm ----
    const cl = BAR / cpb, notes = [];
    d.cells.forEach((c, i) => { const t0 = i * cl, pr = notes[notes.length - 1]; if (c.lead && pr && pr.t + pr.d === t0) pr.d += c.lead; for (const [o, dur] of c.notes) notes.push({ t: t0 + o, d: dur }); });
    if (!notes.length) notes.push({ t: 0, d: BAR });
    for (const x of notes) { x.bar = Math.floor(x.t / BAR); x.w = M.beatWeight(x.t, x.d, beats); x.ci = chAt(x.t).ci; if (x.t % 4 === 2 && x.d >= 4) x.ci = chAt(Math.min(total - 1, x.t + 2)).ci; }
    const mot = spec.motif && spec.motif.notes.length ? spec.motif.notes : null; if (mot) for (const x of notes) if (x.t < BAR) { const q = mot.find(y => y.t === x.t); if (q) x.fix = q.p; }
    // ---- melody, section by section ----
    const L = form.L, ctx = { lo: 0, hi: 0, omega: th.omega, leap: th.leap, m, sr: 5, pc, mode }; ctx.lo = Math.max(54, Math.round(th.reg) - 15); ctx.hi = Math.min(94, Math.round(th.reg) + 15);
    if (mot) for (const x of notes) if (x.fix != null) { ctx.lo = Math.min(ctx.lo, x.fix - 2); ctx.hi = Math.max(ctx.hi, x.fix + 2); }
    const tonicRel = 0, firstOf = {};
    for (const sec of form.sections) {
      const ns = notes.filter(x => x.bar >= sec.start && x.bar < sec.start + L), half = L / 2, isB = sec.k === 'B';
      for (const x of ns) { const pos = (x.t - sec.start * BAR) / (L * BAR); x.r = th.reg + th.span * clamp(d.tau[x.bar], -1.3, 1.6) + 1.6 * Math.sin(Math.PI * pos) - 0.8 + (isB ? 2.2 : 0); x.pp = x.t - sec.start * BAR; }
      const ref = firstOf[sec.k], end = ns[ns.length - 1], fin = sec.i === form.sections.length - 1;
      if (end) end.bonus = sec.end === 'full' ? rel => rel === tonicRel ? (fin ? 6 : 3.2) : [3, 4, 7].includes(rel) ? 1.2 : 0 : null;
      let prev = null; const pn = notes.filter(x => x.t < sec.start * BAR); if (pn.length) prev = pn[pn.length - 1].p;
      for (let blk = 0; blk < 2; blk++) {
        const bs = ns.filter(x => (x.pp < half * BAR) === (blk === 0)); bs.forEach((x, i) => {
          if (ref) { const q = ref.find(y => y.pp === x.pp); if (q) { x.abs = q.p; x.wAbs = 0.62 * th.copy; } }
          else if (blk === 1 && i > 0) { const back = half * BAR, a = ns.find(y => y.pp === x.pp - back), b = ns.find(y => y.pp === bs[i - 1].pp - back); if (a && b && a.p != null && b.p != null) { x.dRef = a.p - b.p; x.wSeq = 0.34 * th.copy; } }
          else if (isB && firstOf.A && i > 0) { const a = firstOf.A.find(y => y.pp === x.pp), b = firstOf.A.find(y => y.pp === bs[i - 1].pp); if (a && b) { x.dRef = a.p - b.p; x.wSeq = 0.16 * th.copy; } }
        });
        const ps = sampleLine(bs, ctx, prev, rng); bs.forEach((x, i) => { x.p = ps[i]; }); if (ps.length) prev = ps[ps.length - 1];
      }
      if (!ref) firstOf[sec.k] = ns;
    }
    const mel = notes, melIn = (a, b) => mel.filter(x => x.t < b && x.t + x.d > a), topOf = (a, b) => Math.min(...melIn(a, b).map(x => x.p), 90);
    // ---- accompaniment ----
    const lh = [], bass = [], tex = opt.tex || st.tex; let pv = null;
    const put = (t, dur, p, v = 0) => { p = [...new Set(p)].filter(x => x >= 24); if (dur > 0 && p.length) lh.push({ t, d: dur, p, v }); };
    const rub = (v, a, b) => { const k = melIn(a, b).filter(x => x.d >= 3 || x.w >= 0.6), r = v.filter(q => !k.some(x => mod(x.p - q, 12) === 1 && x.p > q)); return r.length >= 2 ? r : v; };   // drop tones a semitone under the tune
    const ladder = (b, ivs, n) => { const r = [b]; const s = [...new Set(ivs.map(i => i % 12))].sort((x, y) => x - y); let o = 0, i = 1; while (r.length < n) { if (i >= s.length) { i = 0; o += 12; } r.push(b + o + s[i]); i++; } return r; };
    const nextSeg = i => segs[i + 1] || null, swingy = th.swing > 0.53;
    segs.forEach((s, i) => {
      const c = CH[s.ci], root = mod(pc + c.root, 12), info = T.chordInfo(s.ci, lvl), ivs = info.ivs.map(x => x % 12), tri = T.chordInfo(s.ci, 0).ivs.map(x => x % 12), a = s.t, len = s.d, z1 = a + len, bar = Math.floor(a / BAR), tau = d.tau[bar], hot = tau > 0.75, same = i > 0 && segs[i - 1].ci === s.ci, ceil = Math.min(67, topOf(a, z1) - 3);
      const low = (lo, hi, tgt) => nearest(root, tgt, lo, hi), third = ivs.includes(4) ? 4 : ivs.includes(3) ? 3 : ivs.includes(5) ? 5 : 2, fifth = ivs.includes(7) ? 7 : ivs.includes(6) ? 6 : ivs.includes(8) ? 8 : 7;
      const nineOK = M.chordScale(s.ci, mode).set.has(mod(c.root + 2, 12)) && !['hdim', 'dim', 'domb9'].includes(c.type), nine = nineOK ? 14 : 12;
      const vo = (pcs, ctr, lo = 48, hi = Math.max(60, ceil)) => { let k = close(pcs.map(x => root + x), lo, hi); if (!k.length) k = close(pcs.map(x => root + x), lo - 5, hi + 7); pv = lead(pv, k, ctr); return rub(pv, a, z1); };
      const jz = () => { const inSc = x => M.chordScale(s.ci, mode).set.has(mod(c.root + x, 12)); return ROOTLESS[c.type].map(x => inSc(x) ? x : x === 14 ? (c.type === 'dom' && inSc(13) ? 13 : 12) : x === 9 ? (inSc(8) && c.type === 'dom' ? 8 : 7) : x === 11 ? 10 : x); };
      if (a >= last) {                                                 // closing chord
        if (a === last) { const b = low(29, 43, jazz ? 38 : 34), v = jazz ? vo(jz(), 57) : [b, b + fifth, b + 12, b + 12 + third]; put(a, BAR, jazz && model.lead.bass ? v : jazz ? [b, ...v] : v, 0.02); } return;
      }
      if (tex === 'nocturne' || tex === 'rach') {
        const b = low(tex === 'rach' ? 26 : 30, tex === 'rach' ? 40 : 45, tex === 'rach' ? 33 : 38), l = ladder(b, tri, 10);
        if (beats === 3) { const v = vo(tri, 55); put(a, 4, [b]); put(a + 4, 4, v, -0.05); put(a + 8, 4, v, -0.07); }
        else if (tex === 'rach' && hot) { const pt = len === 16 ? [0, 2, 3, 4, 5, 6, 5, 4, 3, 4, 5, 6, 7, 6, 5, 4] : [0, 2, 3, 4, 5, 6, 5, 4]; pt.forEach((k, j) => put(a + j, 1, j === 0 && b > 28 ? [b - (b > 36 ? 12 : 0), b].filter((x, y, q) => q.indexOf(x) === y) : [l[k]], j % 4 ? -0.05 : 0)); }
        else { const pt = len === 16 ? (bar % 2 ? [0, 2, 4, 5, 3, 5, 4, 2] : [0, 2, 3, 4, 5, 4, 3, 2]) : [0, 2, 4, 3]; pt.forEach((k, j) => put(a + j * 2, 2, [l[k]], j ? -0.05 : 0.03)); }
      } else if (tex === 'alberti') {
        const v = vo(tri.length > 3 ? [0, 4, 10] : tri, 54, 47, Math.min(66, ceil)), l = v[0], h = v[v.length - 1], mm = v[Math.floor(v.length / 2)];
        if (beats === 3) [[l], [mm, h], [mm, h]].forEach((p, j) => put(a + j * 4, 4, p, j ? -0.06 : 0)); else if (form.sections.find(q => bar >= q.start && bar < q.start + L).k === 'B') for (let j = 0; j < len; j += 4) put(a + j, 4, j % 8 ? [mm, h] : [nearest(root, 45, 38, 52)], j % 8 ? -0.05 : 0); else for (let j = 0; j < len; j += 8) [l, h, mm, h].forEach((p, k) => put(a + j + k * 2, 2, [p], k ? -0.06 : 0));
      } else if (tex === 'inner') {
        const b = low(34, 48, 42), v = vo(tri, 57, 50, Math.min(67, ceil)), b2 = b + fifth <= 50 ? b + fifth : b + fifth - 12;
        for (let j = 0; j < len; j += beats === 3 ? 12 : 8) { put(a + j, 2, [b]); put(a + j + 2, 2, v, -0.06); put(a + j + 4, 2, beats === 3 ? v : [b2], -0.05); put(a + j + 6, 2, v, -0.06); if (beats === 3) { put(a + j + 8, 2, [b2], -0.05); put(a + j + 10, 2, v, -0.07); } }
      } else if (tex === 'flow') {
        const b = low(31, 45, 38), x = [b, b + fifth, b + 12, b + nine, b + 12 + third, b + 12 + fifth, b + 24, b + 24 + third];
        if (beats === 3) [0, 1, 2, 4, 3, 1].forEach((k, j) => put(a + j * 2, 2, [x[k]], j ? -0.05 : 0.02));
        else { const pt = len === 8 ? [0, 1, 3, 4] : hot ? [0, 1, 2, 4, 5, 4, 3, 2] : bar % 2 ? [0, 1, 2, 3, 4, 3, 2, 1] : [0, 1, 3, 4, 5, 4, 3, 1]; pt.forEach((k, j) => put(a + j * 2, 2, j === 0 && hot && b > 35 ? [b - 12, b] : [x[k]], j ? -0.05 : 0.03)); }
      } else if (tex === 'still') {
        const b = low(31, 45, 38), hi2 = [b + 12, b + nine, b + 12 + third, b + 12 + fifth].filter(p => p < topOf(a, z1) - 1), dy = rub(hi2.slice(-2), a, z1);
        put(a, 4, [b, b + fifth]); if (beats === 3 || len < 16) put(a + 4, len - 4, dy, -0.06); else { put(a + 4, 4, dy, -0.06); put(a + 8, 8, rub(hi2.slice(0, 2), a, z1), -0.08); }
      } else if (tex === 'planing') {
        const b = low(28, 42, 35), sc = [...M.chordScale(s.ci, mode, true).set].map(x => mod(x + pc, 12)), up = p => { do p++; while (!sc.includes(mod(p, 12))); return p; };
        const secK = form.sections.find(q => bar >= q.start && bar < q.start + L).k;
        if (secK === 'B' && len === 16) { const x = [b, b + fifth, b + 12, b + nine, b + 12 + third, b + 12 + fifth, b + 24, b + 24 + (nineOK ? 2 : 0)]; [0, 1, 3, 4, 5, 6, 7, 6, 5, 4, 5, 6, 5, 4, 3, 1].forEach((k, j) => put(a + j, 1, [x[k]], j ? -0.08 : 0)); }
        else { const v = vo(lvl > 1 && nineOK ? [third, 7, 14] : tri, 56, 48, Math.min(66, ceil)), v2 = v.map(up); put(a, 4, [b, b + fifth]); if (len >= 12) { put(a + 4, 4, v, -0.06); put(a + 8, 4, Math.max(...v2) < topOf(a + 8, a + 12) ? v2 : v, -0.05); if (len === 16) put(a + 12, 4, v, -0.08); } else put(a + 4, 4, v, -0.06); }
      } else if (tex === 'stride') {
        const v = vo(jz().slice(0, 3), 56, 49, Math.min(64, ceil)), b = low(34, 47, 41), b2 = b + fifth - 12 >= 31 ? b + fifth - 12 : b + fifth; for (let j = 0; j < len; j += 4) { const k = (j / 4) % beats; if (k === 0) put(a + j, 4, [b - (b > 40 ? 12 : 0), b].filter((x, y, q) => q.indexOf(x) === y), 0.03); else if (beats === 4 && k === 2) put(a + j, 4, [b2], 0.02); else put(a + j, 2, v, -0.04); }
      } else if (tex !== 'bach') {
        const q = tex === 'quartal' ? ({ maj: [4, 9, 14], min: [0, 5, 10], min6: [3, 9, 14], dom: [4, 10, 14], sus: [0, 5, 10] }[c.type] || jz()) : jz(), v = vo(q, tex === 'comp' ? 58 : 57, 50, Math.min(68, Math.max(61, ceil)));
        const pats = { ballad: [[[0, 8], [8, 8]], [[0, 6], [6, 10]], [[0, 16]]], lush: [[[0, 6], [6, 10]], [[0, 8], [8, 6], [14, 2, 1]], [[0, 16]], [[0, 8], [8, 8]]], comp: [[[0, 16]], [[0, 6], [6, 10]], [[6, 10]], [[0, 8], [8, 8]], [[0, 12]]], bebop: [[[0, 2], [6, 4]], [[6, 2], [14, 2]], [[2, 2], [8, 3]], [[0, 2], [6, 2], [12, 2]], [[0, 3], [10, 4]]], quartal: [[[0, 6], [6, 6]], [[0, 3], [6, 2], [12, 4]], [[2, 4], [8, 6]]] }[tex] || [[[0, 16]]];
        const pt = beats === 3 ? [[0, 6], [6, 5]] : rng.pick(pats), nx = nextSeg(i);
        for (const [o, dd, slip] of pt) if (o < len) { let w = v; if (slip && nx && nx.ci !== s.ci) w = v.map(x => x + 1); /* side-slip into the next chord */ put(a + o, Math.min(dd, len - o), slip && nx && nx.ci !== s.ci ? w : v, o ? -0.04 : 0); }
      }
    });
    // Bass lines are sampled with the same machinery as the melody, one octave register down.
    const walk = (reg, m2, passing) => {
      const q = []; for (let t = 0; t < last; t += 4) { const c = chAt(t), start = c.t === t || t % BAR === 0; q.push({ t, d: 4, w: start ? 1 : t % 8 === 0 ? 0.7 : 0.35, ci: c.ci, r: reg, bonus: start ? rel => rel === CH[c.ci].root ? 3 : 0 : null }); }
      const mAt = t => { const x = mel.find(y => y.t <= t && y.t + y.d > t); return x ? x.p : null; };
      const ps = sampleLine(q, { lo: reg - 12, hi: reg + 11, omega: 1.6, leap: 2.8, m: m2, sr: 5.5, pc, mode, edge: (i, a, b) => { let v = 0; const c1 = chAt(q[i].t), nxt = q[i + 1]; if (nxt && chAt(nxt.t).ci !== c1.ci) { const dr = mod(CH[chAt(nxt.t).ci].root + pc - b, 12); if (dr === 1 || dr === 11) v += 0.9; if (dr === 2 || dr === 10) v += 0.6; } const m0 = mAt(q[i - 1] ? q[i - 1].t : 0), m1 = mAt(q[i].t); if (m0 && m1 && m0 !== m1) { const i0 = mod(m0 - a, 12), i1 = mod(m1 - b, 12); if (i0 === i1 && (i1 === 0 || i1 === 7)) v -= 2.2; if (passing && Math.sign(m1 - m0) === -Math.sign(b - a)) v += 0.35; } if (passing && m1 && [1, 6, 11].includes(mod(m1 - b, 12))) v -= 1.8; return v; } }, null, rng);
      return q.flatMap((x, i) => { const b = ps[i + 1], a = ps[i]; if (passing && b != null && [3, 4].includes(Math.abs(b - a)) && rng.u() < 0.75) { const set = M.chordScale(x.ci, mode).set; for (let p = Math.min(a, b) + 1; p < Math.max(a, b); p++) if (set.has(mod(p - pc, 12))) return [{ t: x.t, d: 2, p: [a] }, { t: x.t + 2, d: 2, p: [p] }]; } return [{ t: x.t, d: 4, p: [a] }]; });
    };
    if (tex === 'bach') { walk(49, { rep: -2, chrom: -1, arp: 0.8, cont: 0.3 }, true).forEach(x => put(x.t, x.d, x.p, 0.03)); }
    if (st.bass === 'walk') bass.push(...walk(39, { rep: -2.5, chrom: 1.2, arp: 0.6, cont: 0.3 }, false));
    if (st.bass === 'two') segs.forEach(s => { if (s.t >= last) return; const r = nearest(mod(pc + CH[s.ci].root, 12), 38, 31, 45), f = T.chordInfo(s.ci, 0).ivs[2] || 7, five = r + (r + f <= 46 ? f : f - 12); if (beats === 3 || s.d < 16) bass.push({ t: s.t, d: s.d, p: [r] }); else { bass.push({ t: s.t, d: 8, p: [r] }, { t: s.t + 8, d: 8, p: [five] }); } });
    if (st.bass) { const r = nearest(pc, 38, 28, 45); bass.push({ t: last, d: BAR, p: [r] }); }
    // ---- right hand thickening ----
    const rh = mel.map(x => {
      const p = [x.p], tau = d.tau[x.bar], c = chAt(x.t), pcs = c.ivs.map(i => mod(c.root + i, 12)), under = (n, lo) => { let k = x.p - 3; while (p.length < n + 1 && k >= Math.max(lo, 55)) { if (pcs.includes(mod(k, 12))) { p.push(k); k -= 2; } k--; } };
      if (tex === 'rach' && x.d >= 4) { if (tau > 0.1) p.push(x.p - 12); if (tau > 0.4 && x.w >= 0.6) { for (let k = x.p - 3; k > x.p - 11; k--) if (pcs.includes(mod(k, 12))) { p.push(k); break; } } }
      else if (tex === 'flow' && x.d >= 2 && tau > 0.7) p.push(x.p - 12); else if (tex === 'lush' && x.d >= 4 && x.w >= 0.6) under(2, x.p - 11); else if (tex === 'planing' && x.d >= 4) under(1, x.p - 8);
      else if (tex === 'alberti' && x.d >= 4 && x.w >= 0.85) under(1, x.p - 9); else if (tex === 'inner' && x.d >= 6 && tau > 0) under(1, x.p - 9);
      return { t: x.t, d: x.d, p: p.filter(q => q >= 52), v: 0, w: x.w, bar: x.bar };
    });
    // keep the left hand under the tune
    for (const x of lh) { const top = topOf(x.t, x.t + x.d); x.p = x.p.map(p => { while (p > top - 1 && p > 40) p -= 12; return p; }); x.p = [...new Set(x.p)].sort((a, b) => a - b); }
    lh.sort((a, b) => a.t - b.t);
    const parts = [{ id: 'RH', name: 'Melody', clef: 'treble', notes: rh }, { id: 'LH', name: 'Accompaniment', clef: 'bass', notes: lh }]; if (bass.length) parts.push({ id: 'BA', name: 'Bass', clef: 'bass', notes: bass.sort((a, b) => a.t - b.t) });
    const score = { title: opt.title || 'Kind of Bayes', composer: opt.composer || 'one draw from a posterior', key: { pc, mode }, beats, tempo: th.tempo, swing: th.swing, bars, chords, parts };
    return { score, theta: th, tau: Array.from(d.tau), nu: Array.from(d.nu), perf: perform(score, d, model, th, rng, true), perfFlat: perform(score, d, model, th, N.RNG(seed), false), cells: d.cells.map(c => c.s), real: realised(d, model) };
  }
  const blendM = ss => { const o = { rep: 0, chrom: 0, blue: 0, ext: 0, arp: 0, cont: 0, pent: 0 }, t = ss.reduce((a, s) => a + s.w, 0); for (const k in o) for (const s of ss) o[k] += s.w / t * (s.style.m[k] || 0); return o; };
  // What the finished music actually does, on the same scale as the drawn curves.
  function realised(d, model) { const { bars } = model.spec, r = { t: [], v: [] }; for (let b = 0; b < bars; b++) { let t = 0, v = 0, w = 0; for (let h = 0; h < model.hpb; h++) { const c = CH[d.chords[b * model.hpb + h]]; t += c.T * 1.5; v += c.V; w += 1.5; } for (let h = 0; h < model.cpb; h++) { t += d.cells[b * model.cpb + h].E - model.aR; w++; } r.t.push(t / w); r.v.push(v / model.hpb); } return r; }

  // ---- performance: swing, rubato, laid-back tune, dynamics, pedal, drums ----
  function perform(score, d, model, th, rng, human) {
    const { beats, bars } = score, BAR = beats * 4, total = bars * BAR, sp = 60 / score.tempo / 4, st = model.lead, jazz = st.fam === 'jazz', L = model.form.L, rb = human ? Math.max(0, th.rubato) : 0;
    const time = new Float64Array(total + 1); for (let s = 0; s < total; s++) { const ph = (s % (L * BAR)) / (L * BAR), left = total - s, end = L * BAR - (s % (L * BAR)); let k = 1 + rb * (0.35 * Math.cos(2 * Math.PI * ph) + (end <= 6 ? 1.1 * (7 - end) / 6 : 0) + (s % (L * BAR) < 3 && s ? 0.5 : 0)); if (human && left <= BAR + 8) k += (BAR + 9 - left) * (jazz ? 0.022 : 0.035); time[s + 1] = time[s] + sp * k; }
    const sw = th.swing, at = t => { t = clamp(t, 0, total); const b = Math.floor(t / 4) * 4, x = t - b, y = x <= 2 ? x * sw * 2 : sw * 4 + (x - 2) * (1 - sw) * 2, u = b + y, i = Math.min(total - 1, Math.floor(u)); return time[i] + (time[i + 1] - time[i]) * (u - i); };
    const dyn = b => clamp(d.tau[Math.min(bars - 1, b)], -1.4, 1.7), h = a => human ? rng.n() * a : 0, chEnd = t => { for (const c of score.chords) if (t < c.t + c.d) return Math.min(c.t + c.d, (Math.floor(t / BAR) + 1) * BAR); return total; };
    const pedal = !jazz && st.tex !== 'bach', out = [], M1 = [], M2 = [], B = [], D = [];
    score.parts[0].notes.forEach((n, i) => {
      const nx = score.parts[0].notes[i + 1], pos = (n.t % (L * BAR)) / (L * BAR), v = 0.5 + 0.13 * dyn(n.bar) + 0.07 * n.w + 0.06 * Math.sin(Math.PI * pos) + h(0.025), lag = human && jazz && n.t ? Math.max(-4, th.laid + rng.n() * 7) / 1000 : h(0.004);
      const on = at(n.t) + lag, legato = nx && nx.t === n.t + n.d ? 0.03 : 0; n.p.slice().sort((a, b) => b - a).forEach((p, k) => M1.push({ on: on + (human && k ? 0.006 : 0), off: at(n.t + n.d) + lag + legato - (jazz && n.d <= 2 ? 0.015 : 0), p, v: clamp(v - (k ? 0.13 : 0), 0.12, 0.95) }));
    });
    score.parts[1].notes.forEach(n => { const b = Math.floor(n.t / BAR), v = 0.36 + 0.1 * dyn(b) + (n.v || 0) + h(0.02), roll = human && n.p.length > 2 && score.tempo < 100 && n.d >= 6 ? 0.022 : human ? 0.004 : 0, on = at(n.t) + h(0.004); n.p.forEach((p, k) => M2.push({ on: on + k * roll, off: at(n.t + n.d) - (jazz && n.d <= 3 ? 0.04 : 0), ped: pedal ? Math.max(at(n.t + n.d), at(chEnd(n.t))) : undefined, p, v: clamp(v, 0.1, 0.9) })); });
    if (score.parts[2]) score.parts[2].notes.forEach(n => n.p.forEach(p => B.push({ on: at(n.t) + h(0.004), off: at(n.t + n.d) - 0.03, p, v: clamp(0.6 + 0.05 * dyn(Math.floor(n.t / BAR)) + h(0.03), 0.3, 0.9) })));
    if (st.drums) for (let b = 0; b < bars - 1; b++) for (let q = 0; q < beats; q++) {
      const t = b * BAR + q * 4, hit = (tt, p, v) => D.push({ on: at(tt) + h(0.003), off: at(tt) + 0.1, p, v: clamp(v + h(0.04) + 0.05 * dyn(b), 0.08, 0.9) });
      if (st.drums === 'ride') { hit(t, 51, q % 2 ? 0.62 : 0.5); if (q % 2) { hit(t + 2, 51, 0.36); hit(t, 44, 0.5); } if (q === 0) hit(t, 36, 0.3); } else { hit(t, 38, q % 2 ? 0.55 : 0.34); if (q % 2) hit(t + 2, 38, 0.2); if (q % 2) hit(t, 44, 0.3); if (q === 0) hit(t, 36, 0.28); }
    }
    if (st.drums) D.push({ on: at((bars - 1) * BAR), off: at((bars - 1) * BAR) + 1, p: 51, v: 0.45 });
    out.push({ name: 'Melody', inst: 'piano', channel: 0, program: 0, notes: M1, gain: 1 }, { name: 'Accompaniment', inst: 'piano', channel: 1, program: 0, notes: M2, gain: jazz ? 0.78 : 0.66, role: 'comp' });
    if (B.length) out.push({ name: 'Bass', inst: 'bass', channel: 2, program: 32, notes: B, gain: 0.95 }); if (D.length) out.push({ name: 'Drums', inst: 'drums', channel: 9, notes: D, gain: 1 });
    return { tracks: out, duration: at(total), grid: Float64Array.from({ length: total + 1 }, (_, i) => at(i)) };
  }
  const Composer = { compose, sampleLine }; g.Composer = Composer; if (typeof module !== 'undefined') module.exports = Composer;
})(globalThis);
