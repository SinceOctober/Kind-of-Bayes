/* guard.js: resemblance check. It looks for runs of notes whose intervals and rhythm shape also occur in a reference, and asks how
 * surprising the run is: each step costs -log2 of its frequency in ordinary melodies. An even run up the scale is cheap, a
 * characteristic turn is dear. The library holds about 2^19 fragments, so chance matches reach some 25 bits; LIMIT is 30.
 * References are the bundled public-domain fingerprints plus any MIDI files the user adds for comparison. */
(function (g) {
  'use strict';
  const N = 7, LIMIT = 30;
  const fnv = v => { let h = 2166136261; for (const x of v) h = Math.imul(h ^ (x & 255), 16777619) >>> 0; return h >>> 0; };
  function grams(notes) {                                             // notes: [{p, d}]; returns [[index, hash]]
    const iv = [], rh = [], out = []; for (let i = 1; i < notes.length; i++) { const a = notes[i - 1], b = notes[i]; iv.push(Math.max(-24, Math.min(24, b.p - a.p))); rh.push(Math.abs(b.d - a.d) < 1e-3 * Math.max(a.d, b.d) + 1e-9 ? 1 : b.d > a.d ? 2 : 0); }
    for (let i = 0; i + N <= iv.length; i++) { const w = iv.slice(i, i + N); if (new Set(w).size < 4) continue; out.push([i, fnv(w.map((x, k) => (x + 24) * 3 + rh[i + k]))]); } return out;
  }
  const steps = notes => notes.slice(1).map((b, i) => { const a = notes[i]; return (Math.max(-24, Math.min(24, b.p - a.p)) + 24) * 3 + (Math.abs(b.d - a.d) < 1e-3 * Math.max(a.d, b.d) + 1e-9 ? 1 : b.d > a.d ? 2 : 0); });
  let lib = null; function library() { if (lib || !g.MELODY_LIBRARY) return lib; const L = g.MELODY_LIBRARY, s = g.atob ? atob(L.bits) : Buffer.from(L.bits, 'base64').toString('latin1'), b = new Uint8Array(s.length); for (let i = 0; i < b.length; i++) b[i] = s.charCodeAt(i); return (lib = { ...L, b }); }
  function inLib(h) { const L = library(); if (!L) return false; const h2 = (Math.imul(h, 2654435761) | 1) >>> 0; for (let j = 0; j < L.k; j++) { const x = (h + j * h2) % L.m; if (!(L.b[x >>> 3] & (1 << (x & 7)))) return false; } return true; }
  /* skip: notes the user gave as a motif are the user's own and are not judged. */
  const flat = Array(147).fill(3);
  function check(notes, own, skip = 0) {
    const gs = grams(notes).filter(x => x[0] >= skip), hit = new Set(gs.filter(([, h]) => inLib(h) || (own && own.has(h))).map(x => x[0])); const L = library(), cost = (L && L.cost) || flat, st = steps(notes); let run = 0, best = 0, bits = 0, at = -1;
    for (let i = 0; i < notes.length; i++) { if (!hit.has(i)) { run = 0; continue; } run++; if (run < 2) continue; let b = 0; for (let k = i - run + 1; k < i + N; k++) b += cost[st[k]]; if (b > bits) { bits = b; best = run; at = i - run + 1; } } return { ok: bits < LIMIT, longest: best ? best + N : 0, bits, at, checked: gs.length };
  }
  const melodyOf = score => score.parts[0].notes.map(n => ({ p: Math.max(...n.p), d: n.d }));
  const Guard = { LIMIT, grams, check, melodyOf, library, fingerprint: notes => grams(notes).map(x => x[1]) }; g.Guard = Guard; if (typeof module !== 'undefined') module.exports = Guard;
})(globalThis);
