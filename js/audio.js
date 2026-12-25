/* audio.js: Web Audio instruments and a look-ahead player. Piano is sampled (Salamander, CC BY 3.0); everything else is synthesised here. */
(function (g) {
  'use strict';
  const rnd = (seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647 * 2 - 1)(12345);
  const f0 = m => 440 * Math.pow(2, (m - 69) / 12);
  function buf(ctx, secs, fn) {
    const n = Math.floor(secs * ctx.sampleRate), b = ctx.createBuffer(1, n, ctx.sampleRate); fn(b.getChannelData(0), n, ctx.sampleRate); return b;
  }
  function pluck(ctx, midi, secs, bright, damp) {                 // Karplus-Strong string
    return buf(ctx, secs, (x, n, sr) => {
      const period = sr / f0(midi), N = Math.floor(period - 0.5), frac = period - 0.5 - N, line = new Float32Array(N + 2);
      let lp = 0; for (let i = 0; i < N + 2; i++) { lp += bright * (rnd() - lp); line[i] = lp; }
      const pick = Math.max(1, Math.floor(N * 0.18)), src = line.slice(); for (let i = 0; i < N + 2; i++) line[i] = src[i] - 0.9 * src[(i + pick) % (N + 2)];
      let p = 0, prev = 0, ap = 0, apx = 0;
      for (let i = 0; i < n; i++) {
        const cur = line[p], y = damp * (0.5 * cur + 0.5 * prev); prev = cur;
        const c = (1 - frac) / (1 + frac), z = c * y + apx - c * ap; apx = y; ap = z;
        line[p] = z; p = (p + 1) % N; x[i] = cur;
      }
      norm(x, 0.9);
    });
  }
  const norm = (x, a) => { let m = 1e-9; for (const v of x) m = Math.max(m, Math.abs(v)); for (let i = 0; i < x.length; i++) x[i] *= a / m; };
  function partials(ctx, midi, secs, list, attack) {
    return buf(ctx, secs, (x, n, sr) => {
      const f = f0(midi);
      for (const [r, a, dec, ph] of list) { if (f * r > sr * 0.45) continue; const w = 2 * Math.PI * f * r / sr; for (let i = 0; i < n; i++) x[i] += a * Math.sin(w * i + (ph || 0)) * Math.exp(-i / sr / dec); }
      const at = attack * sr; for (let i = 0; i < at; i++) x[i] *= i / at; norm(x, 0.8);
      const fo = Math.floor(0.05 * sr); for (let i = 0; i < fo; i++) x[n - 1 - i] *= i / fo;
    });
  }
  function ride(ctx, secs, bell) {
    return buf(ctx, secs, (x, n, sr) => {
      const fr = [2873, 3721, 4391, 5227, 6151, 7013, 8219, 9343]; let hp = 0, px = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr; let s = 0; for (let k = 0; k < fr.length; k++) s += Math.sin(2 * Math.PI * fr[k] * t + 2 * Math.sin(2 * Math.PI * fr[(k + 3) % 8] * 0.37 * t)) * Math.exp(-t / (0.55 - k * 0.04));
        const w = rnd() * (Math.exp(-t / 0.35) * 0.9 + Math.exp(-t / 0.012) * 2); const y = s * (bell ? 0.35 : 0.14) + w; hp = 0.72 * (hp + y - px); px = y; x[i] = hp;
      }
      norm(x, 0.5);
    });
  }
  function noise(ctx, secs, dec, lpC, hpC, at) {
    return buf(ctx, secs, (x, n, sr) => { let l = 0, h = 0, p = 0; for (let i = 0; i < n; i++) { const t = i / sr; l += lpC * (rnd() - l); h = hpC * (h + l - p); p = l; x[i] = h * Math.exp(-t / dec) * Math.min(1, t / at); } norm(x, 0.5); });
  }
  function hall(ctx, secs) {
    const n = Math.floor(secs * ctx.sampleRate), b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const x = b.getChannelData(c); let l = 0; for (let i = 0; i < n; i++) { const t = i / ctx.sampleRate, k = 0.55 * Math.exp(-t / 0.9) + 0.06; l += k * (rnd() - l); x[i] = l * Math.exp(-t / (secs / 5.2)) * Math.min(1, t / 0.012); } }
    return b;
  }

  class Synth {
    constructor(ctx) {
      this.ctx = ctx; this.cache = {}; this.piano = null; this.live = new Set();
      this.out = ctx.createGain(); this.out.gain.value = 0.9;
      const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 3; comp.attack.value = 0.006; comp.release.value = 0.25;
      this.out.connect(comp); comp.connect(ctx.destination);
      this.dry = ctx.createGain(); this.dry.connect(this.out);
      this.rev = ctx.createConvolver(); this.rev.buffer = hall(ctx, 2.6); this.wet = ctx.createGain(); this.wet.gain.value = 0.5; this.rev.connect(this.wet); this.wet.connect(this.out);
    }
    async loadPiano(onp) {
      if (this.piano || g.NO_PIANO) return; for (let i = 0; !g.PIANO_SAMPLES; i++) { if (i > 300) throw new Error('samples'); await new Promise(r => setTimeout(r, 100)); }   // samples.js loads after the page
      const ks = Object.keys(g.PIANO_SAMPLES).map(Number), out = {}; let k = 0;
      await Promise.all(ks.map(async m => { const s = atob(g.PIANO_SAMPLES[m]), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); out[m] = await this.ctx.decodeAudioData(a.buffer); onp && onp(++k / ks.length); }));
      this.piano = out; this.pk = ks;
    }
    get(key, make) { return this.cache[key] || (this.cache[key] = make()); }
    voice(inst, p) {
      const c = this.ctx;
      if (inst === 'piano' && this.piano) { let b = this.pk[0]; for (const k of this.pk) if (Math.abs(k - p) < Math.abs(b - p)) b = k; return { b: this.piano[b], r: Math.pow(2, (p - b) / 12), amp: 2.1, rel: 0.28, wet: 0.24 }; }
      const q = Math.round(p / 3) * 3, r = Math.pow(2, (p - q) / 12);
      if (inst === 'bass') return { b: this.get('ba' + q, () => pluck(c, q, 2.2, 0.22, 0.9965)), r, amp: 0.62, rel: 0.09, wet: 0.05, lp: 900 };
      if (inst === 'harp') return { b: this.get('ha' + q, () => pluck(c, q, 2.6, 0.55, 0.9975)), r, amp: 0.5, rel: 0.5, wet: 0.4 };
      if (inst === 'pizz') return { b: this.get('pz' + q, () => pluck(c, q, 1.0, 0.3, 0.985)), r, amp: 0.75, rel: 0.2, wet: 0.35 };
      if (inst === 'glass') return { b: this.get('gl' + q, () => partials(c, q, 2.8, [[1, 1, 1.1], [2, 0.12, 0.8], [3, 0.16, 0.5], [1.003, 0.6, 1.2]], 0.03)), r, amp: 0.38, rel: 0.5, wet: 0.55 };
      if (inst === 'bell') return { b: this.get('be' + q, () => partials(c, q, 3.4, [[0.5, 0.35, 1.8], [1, 1, 1.4], [2.0, 0.6, 0.9], [2.76, 0.4, 0.6], [5.4, 0.25, 0.25]], 0.002)), r, amp: 0.42, rel: 1.2, wet: 0.6 };
      return { b: this.get('ce' + q, () => partials(c, q, 2.2, [[1, 1, 0.75], [2, 0.1, 0.5], [4, 0.28, 0.16], [6.2, 0.1, 0.05]], 0.0015)), r, amp: 0.52, rel: 0.5, wet: 0.45 };
    }
    drum(p) {
      const c = this.ctx;
      if (p === 51) return { b: this.get('ride', () => ride(c, 1.3, false)), amp: 0.46, wet: 0.12 };
      if (p === 44 || p === 42) return { b: this.get('hat', () => noise(c, 0.12, 0.028, 0.9, 0.55, 0.001)), amp: 0.42, wet: 0.06 };
      if (p === 38) return { b: this.get('brush', () => noise(c, 0.35, 0.1, 0.5, 0.85, 0.018)), amp: 0.5, wet: 0.15 };
      return { b: this.get('kick', () => buf(c, 0.3, (x, n, sr) => { let ph = 0; for (let i = 0; i < n; i++) { const t = i / sr; ph += 2 * Math.PI * (48 + 50 * Math.exp(-t / 0.02)) / sr; x[i] = 0.6 * Math.sin(ph) * Math.exp(-t / 0.08); } })), amp: 0.6, wet: 0.03 };
    }
    note(inst, p, v, at, off, gain = 1) {
      const c = this.ctx, d = inst === 'drums' ? this.drum(p) : this.voice(inst, p); if (!d.b) return;
      const s = c.createBufferSource(); s.buffer = d.b; s.playbackRate.value = d.r || 1;
      const ga = c.createGain(), amp = d.amp * gain * Math.pow(v, 1.55); at = Math.max(at, c.currentTime); s.start(at); ga.gain.setValueAtTime(amp, at);
      if (inst !== 'drums') { const o = Math.max(off, at + 0.05); ga.gain.setValueAtTime(amp, o); ga.gain.setTargetAtTime(0, o, d.rel / 2.5); s.stop(o + d.rel * 2.4); }
      let n = s; if (inst === 'piano' || d.lp) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = d.lp || Math.min(14000, 900 + 9000 * v * v + f0(p) * 2.2); f.Q.value = 0.2; s.connect(f); n = f; }
      n.connect(ga); let tail = ga;
      if (c.createStereoPanner) { const pn = c.createStereoPanner(); pn.pan.value = inst === 'drums' ? 0.25 : inst === 'bass' ? -0.12 : Math.max(-0.45, Math.min(0.45, (p - 62) / 60)); ga.connect(pn); tail = pn; }
      tail.connect(this.dry); const w = c.createGain(); w.gain.value = d.wet; tail.connect(w); w.connect(this.rev);
      this.live.add(s); s.onended = () => { this.live.delete(s); try { tail.disconnect(); w.disconnect(); } catch (e) { } };
    }
    stopAll() { for (const s of this.live) { try { s.stop(); } catch (e) { } } this.live.clear(); }
  }

  class Player {
    constructor() { this.ctx = null; this.syn = null; this.playing = false; this.pos = 0; this.tok = 0; }
    async init(onp) {
      if (!this.ctx) { this.ctx = new (g.AudioContext || g.webkitAudioContext)({ latencyHint: 'playback' }); this.syn = new Synth(this.ctx); }
      if (this.ctx.state === 'suspended') await this.ctx.resume();
      await this.syn.loadPiano(onp);
    }
    async play(perf, from = 0, onTime, onEnd, mute = {}) {
      await this.init(); this.stop(); const tok = ++this.tok; this.perf = perf; this.playing = true;
      const all = []; for (const tr of perf.tracks) if (!mute[tr.inst]) for (const n of tr.notes) if (n.on >= from - 0.02) all.push([n.on, n, tr]);
      all.sort((a, b) => a[0] - b[0]); let i = 0; const t0 = this.ctx.currentTime + 0.08 - from;
      const step = () => {
        if (tok !== this.tok) return; const now = this.ctx.currentTime - t0;
        while (i < all.length && all[i][0] < now + 0.9) { const [, n, tr] = all[i++]; this.syn.note(tr.inst, n.p, n.v, t0 + n.on, t0 + (n.ped || n.off), tr.gain || 1); }
        if (now > perf.duration + 1.2) { this.playing = false; onEnd && onEnd(); } else setTimeout(step, 180);
      };
      const tick = () => { if (tok !== this.tok || !this.playing) return; this.pos = this.ctx.currentTime - t0; onTime && onTime(Math.max(0, this.pos)); requestAnimationFrame(tick); };
      step(); tick();
    }
    stop() { this.tok++; this.playing = false; this.syn && this.syn.stopAll(); }
    async render(perf, mute = {}) {
      const OC = g.OfflineAudioContext || g.webkitOfflineAudioContext, sr = 44100, oc = new OC(2, Math.ceil((perf.duration + 2.5) * sr), sr), s = new Synth(oc);
      await s.loadPiano(); for (const tr of perf.tracks) if (!mute[tr.inst]) for (const n of tr.notes) s.note(tr.inst, n.p, n.v, n.on + 0.05, (n.ped || n.off) + 0.05, tr.gain || 1);
      return oc.startRendering();
    }
  }
  g.Sound = { Synth, Player }; if (typeof module !== 'undefined') module.exports = g.Sound;
})(globalThis);
