/* nuts.js: No-U-Turn Sampler written from scratch.
 * Multinomial trajectory sampling with the generalised U-turn criterion (Betancourt 2017), dual-averaging step size
 * (Hoffman & Gelman 2014) and windowed diagonal mass-matrix adaptation, as in Stan.
 * A target is f(q, grad) -> log density; it fills grad in place.
 */
(function (g) {
  'use strict';
  function RNG(seed) {                                             // mulberry32 + Box-Muller
    let a = seed >>> 0, spare = null;
    const u = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const n = () => { if (spare !== null) { const s = spare; spare = null; return s; } const r = Math.sqrt(-2 * Math.log(1 - u())), th = 2 * Math.PI * u(); spare = r * Math.sin(th); return r * Math.cos(th); };
    const cat = w => { let s = 0; for (const x of w) s += x; let r = u() * s; for (let i = 0; i < w.length; i++) { r -= w[i]; if (r <= 0 && w[i] > 0) return i; } for (let i = w.length - 1; i >= 0; i--) if (w[i] > 0) return i; return 0; };
    return { u, n, cat, int: k => Math.floor(u() * k), pick: xs => xs[Math.floor(u() * xs.length)] };
  }
  const lae = (a, b) => { if (a === -Infinity) return b; if (b === -Infinity) return a; const m = Math.max(a, b); return m + Math.log1p(Math.exp(-Math.abs(a - b))); };

  function leap(f, z, eps, im) {
    const n = z.q.length, q = new Float64Array(n), p = new Float64Array(n), gr = new Float64Array(n);
    for (let i = 0; i < n; i++) { p[i] = z.p[i] + 0.5 * eps * z.g[i]; q[i] = z.q[i] + eps * im[i] * p[i]; }
    const lp = f(q, gr); for (let i = 0; i < n; i++) p[i] += 0.5 * eps * gr[i];
    return { q, p, g: gr, lp };
  }
  const ham = (z, im) => { let k = 0; for (let i = 0; i < z.p.length; i++) k += im[i] * z.p[i] * z.p[i]; return -z.lp + 0.5 * k; };
  const okTurn = (rho, a, b, im) => { let x = 0, y = 0; for (let i = 0; i < rho.length; i++) { x += im[i] * a[i] * rho[i]; y += im[i] * b[i] * rho[i]; } return x > 0 && y > 0; };
  const add = (a, b) => { const r = new Float64Array(a.length); for (let i = 0; i < r.length; i++) r[i] = a[i] + b[i]; return r; };

  function transition(f, z0, eps, im, rng, maxDepth, onLeap, maxDelta = 1000) {
    const n = z0.q.length, z = { q: z0.q, g: z0.g, lp: z0.lp, p: new Float64Array(n) };
    for (let i = 0; i < n; i++) z.p[i] = rng.n() / Math.sqrt(im[i]);
    const H0 = ham(z, im), st = { n: 0, acc: 0, div: false };
    let zm = z, zp = z, samp = z, lw = 0, rho = z.p, depth = 0, turned = false;
    function build(zs, dir, d) {
      if (d === 0) {
        const y = leap(f, zs, dir * eps, im); let H = ham(y, im); if (!(H < Infinity)) H = Infinity; const dH = H0 - H;
        st.n++; st.acc += Math.min(1, Math.exp(dH)); const dv = dH < -maxDelta; if (dv) st.div = true;
        onLeap && onLeap(y, dir, dv, dH);
        return { ok: !dv, lw: dH, rho: y.p, samp: y, beg: y, end: y };
      }
      const A = build(zs, dir, d - 1); if (!A.ok) return A;
      const B = build(A.end, dir, d - 1); if (!B.ok) { return { ok: false }; }
      const w = lae(A.lw, B.lw), samp = Math.log(rng.u()) < B.lw - w ? B.samp : A.samp, r = add(A.rho, B.rho);
      const ok = okTurn(r, A.beg.p, B.end.p, im) && okTurn(add(A.rho, B.beg.p), A.beg.p, B.beg.p, im) && okTurn(add(B.rho, A.end.p), A.end.p, B.end.p, im);
      return { ok, lw: w, rho: r, samp, beg: A.beg, end: B.end };
    }
    while (depth < maxDepth) {
      const dir = rng.u() < 0.5 ? -1 : 1, T = build(dir > 0 ? zp : zm, dir, depth);
      if (!T.ok) { turned = !st.div; break; }
      depth++;
      if (Math.log(rng.u()) < T.lw - lw) samp = T.samp;
      const oldRho = rho, oldM = zm, oldP = zp; lw = lae(lw, T.lw); rho = add(rho, T.rho);
      if (dir > 0) zp = T.end; else zm = T.end;
      const joinOld = dir > 0 ? oldP : oldM, far = dir > 0 ? oldM : oldP;
      const ok = okTurn(rho, zm.p, zp.p, im) && okTurn(add(oldRho, T.beg.p), dir > 0 ? far.p : T.beg.p, dir > 0 ? T.beg.p : far.p, im) && okTurn(add(T.rho, joinOld.p), dir > 0 ? joinOld.p : T.end.p, dir > 0 ? T.end.p : joinOld.p, im);
      if (!ok) { turned = true; break; }
    }
    return { z: { q: samp.q, g: samp.g, lp: samp.lp }, depth, leaps: st.n, div: st.div, accept: st.acc / Math.max(1, st.n), turned, energy: H0 };
  }

  function init(f, q) { const gr = new Float64Array(q.length), lp = f(q, gr); return { q: Float64Array.from(q), g: gr, lp }; }
  function findEps(f, z, im, rng) {
    let eps = 0.5; const p = new Float64Array(z.q.length); for (let i = 0; i < p.length; i++) p[i] = rng.n() / Math.sqrt(im[i]);
    const z1 = { ...z, p }, H0 = ham(z1, im); let d = H0 - ham(leap(f, z1, eps, im), im); if (!isFinite(d)) d = -Infinity; const a = d > Math.log(0.8) ? 1 : -1;
    for (let k = 0; k < 40; k++) { eps *= Math.pow(2, a); d = H0 - ham(leap(f, z1, eps, im), im); if (!isFinite(d)) d = -Infinity; if (a > 0 ? d < Math.log(0.8) : d > Math.log(0.8)) break; }
    return eps;
  }

  /* Run one chain. Returns draws (array of Float64Array) and per-draw statistics. */
  function sample(f, q0, opt) {
    const { warmup = 300, draws = 300, seed = 1, target = 0.85, maxDepth = 8, onProgress } = opt || {}, rng = RNG(seed), n = q0.length;
    let im = new Float64Array(n).fill(1), z = init(f, q0), eps = findEps(f, z, im, rng);
    let mu = Math.log(10 * eps), Hb = 0, le = 0, m = 0;
    const reset = () => { mu = Math.log(10 * eps); Hb = 0; le = 0; m = 0; };
    const adapt = a => { m++; const eta = 1 / (m + 10); Hb = (1 - eta) * Hb + eta * (target - a); const x = mu - Math.sqrt(m) / 0.05 * Hb, w = Math.pow(m, -0.75); le = w * x + (1 - w) * le; eps = Math.exp(x); };
    const ends = new Set(); const a0 = Math.round(warmup * 0.12), b0 = Math.round(warmup * 0.12); { let s = a0, w = Math.max(15, Math.round(warmup * 0.08)); while (s < warmup - b0) { let e = s + w; if (e + 2 * w > warmup - b0) e = warmup - b0; ends.add(e); s = e; w *= 2; } }
    let cnt = 0, mean = new Float64Array(n), m2 = new Float64Array(n); const out = [], stats = [];
    for (let it = 0; it < warmup + draws; it++) {
      const r = transition(f, z, eps, im, rng, maxDepth); z = r.z;
      if (it < warmup) {
        adapt(r.accept);
        if (it >= a0 && it < warmup - b0) { cnt++; for (let i = 0; i < n; i++) { const d = z.q[i] - mean[i]; mean[i] += d / cnt; m2[i] += d * (z.q[i] - mean[i]); } }
        if (ends.has(it + 1)) { im = new Float64Array(n); for (let i = 0; i < n; i++) im[i] = (cnt / (cnt + 5)) * (m2[i] / Math.max(1, cnt - 1)) + 1e-3 * (5 / (cnt + 5)); cnt = 0; mean.fill(0); m2.fill(0); eps = findEps(f, z, im, rng); reset(); }
        if (it === warmup - 1) eps = Math.exp(le);
      } else { out.push(z.q); stats.push({ lp: z.lp, depth: r.depth, leaps: r.leaps, div: r.div, accept: r.accept, energy: r.energy }); }
      onProgress && (it % 20 === 19) && onProgress(it + 1, warmup + draws);
    }
    return { draws: out, stats, eps, invMass: im };
  }

  /* Split R-hat and effective sample size for one scalar: xs = array of chains, each an array of numbers. */
  function rhatEss(xs) {
    const half = Math.floor(xs[0].length / 2), ch = []; for (const c of xs) { ch.push(c.slice(0, half), c.slice(c.length - half)); }
    const M = ch.length, N = half, mean = ch.map(c => c.reduce((a, b) => a + b, 0) / N), gm = mean.reduce((a, b) => a + b, 0) / M;
    const v = ch.map((c, j) => c.reduce((a, b) => a + (b - mean[j]) ** 2, 0) / (N - 1)), W = v.reduce((a, b) => a + b, 0) / M, B = mean.reduce((a, b) => a + (b - gm) ** 2, 0) / (M - 1);
    if (!(W > 0)) return { rhat: NaN, ess: NaN };
    const vp = W * (N - 1) / N + B, rhat = Math.sqrt(vp / W);
    const rho = t => { let s = 0; for (let j = 0; j < M; j++) { let a = 0; const c = ch[j], mj = mean[j]; for (let i = 0; i + t < N; i++) a += (c[i] - mj) * (c[i + t] - mj); s += a / N; } return 1 - (W - s / M * N / (N - 1)) / vp; };
    let tau = -1, prev = Infinity; for (let t = 0; t + 1 < N; t += 2) { let P = (t === 0 ? 1 : rho(t)) + rho(t + 1); if (P < 0) break; P = Math.min(P, prev); prev = P; tau += 2 * P; }
    return { rhat, ess: Math.min(M * N * Math.log10(M * N), M * N / Math.max(tau, 1e-3)) };
  }
  const NUTS = { RNG, transition, init, findEps, sample, rhatEss, lae };
  g.NUTS = NUTS; if (typeof module !== 'undefined') module.exports = NUTS;
})(globalThis);
