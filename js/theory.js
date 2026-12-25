/* theory.js: the discrete vocabularies (chords and rhythm cells) and the 14 style priors.
 * Nothing here is a transcription. Every number is a hand-set weight on a general music-theory feature,
 * so a style is a probability distribution, never a melody. Edit freely.
 */
(function (g) {
  'use strict';
  const mod = (a, n) => ((a % n) + n) % n;

  // ---------------------------------------------------------------- chords
  // id, root above tonic, type, tension, brightness, chroma (how far outside the key), home mode (M, m or both)
  const RAW = `I 0 maj -1.1 .6 0 M|ii 2 min -.1 .1 0 M|iii 4 min -.3 0 0 M|IV 5 maj -.25 .7 0 M|V 7 dom .6 .4 0 Mm|vi 9 min -.5 -.2 0 M|viio 11 hdim 1 -.2 .1 M|Vsus 7 sus .15 .6 .3 Mm|Isus 0 sus -.6 .4 .3 Mm|II7 2 dom .7 1 .6 M|III7 4 dom .9 .2 .6 M|VI7 9 dom .8 .3 .6 M|I7 0 dom .35 .3 .6 M|#ivo 6 dim 1.2 0 .8 Mm|#io 1 dim 1.1 0 .8 M|bVII 10 dom .2 .3 .5 Mm|iv 5 min .25 -.7 .5 Mm|bVI 8 maj .3 -.3 .5 Mm|bIII 3 maj 0 0 .5 Mm|bII 1 maj .9 -.6 .9 Mm|subV 1 dom 1.2 0 1 Mm|i 0 min -.9 -.8 0 m|iio 2 hdim .7 -.8 .1 m|v 7 min 0 -.6 .2 m|Vb9 7 domb9 1.1 -.5 .3 m|Vaug 7 aug 1.2 .5 .9 Mm|IIImaj 4 maj .5 .9 .9 M|bIII7 3 dom .9 .2 .9 Mm|VII7 11 dom 1 .4 .9 M|IV7 5 dom .1 .3 .4 Mm|bii 1 min .8 -.3 1 Mm|iv6 5 min6 .35 -.6 .4 Mm`;
  const TYPES = {                                   // interval sets by extension level 0,1,2 with chord-symbol kinds
    maj: [[[0, 4, 7], 'maj', ''], [[0, 4, 7, 11], 'maj7', 'maj7'], [[0, 4, 7, 11, 14], 'maj9', 'maj9']],
    min: [[[0, 3, 7], 'min', 'm'], [[0, 3, 7, 10], 'm7', 'm7'], [[0, 3, 7, 10, 14], 'm9', 'm9']],
    min6: [[[0, 3, 7], 'min', 'm'], [[0, 3, 7, 9], 'm6', 'm6'], [[0, 3, 7, 9, 14], 'm6', 'm6']],
    dom: [[[0, 4, 7, 10], '7', '7'], [[0, 4, 7, 10], '7', '7'], [[0, 4, 7, 10, 14], '9', '9']],
    domb9: [[[0, 4, 7, 10], '7', '7'], [[0, 4, 7, 10, 13], '7', '7(b9)'], [[0, 4, 7, 10, 13], '7', '7(b9)']],
    hdim: [[[0, 3, 6], 'dim', 'dim'], [[0, 3, 6, 10], 'm7b5', 'm7b5'], [[0, 3, 6, 10], 'm7b5', 'm7b5']],
    dim: [[[0, 3, 6, 9], 'dim7', 'dim7'], [[0, 3, 6, 9], 'dim7', 'dim7'], [[0, 3, 6, 9], 'dim7', 'dim7']],
    sus: [[[0, 5, 7], 'sus4', 'sus4'], [[0, 5, 7, 10], '7sus4', '7sus4'], [[0, 5, 7, 10, 14], '7sus4', '9sus4']],
    aug: [[[0, 4, 8], 'aug', 'aug'], [[0, 4, 8, 10], 'aug', '7(#5)'], [[0, 4, 8, 10, 14], 'aug', '9(#5)']],
  };
  const CH = RAW.split('|').map((l, i) => { const [id, root, type, T, V, chroma, home] = l.split(' '); return { i, id, root: +root, type, T: +T, V: +V, chroma: +chroma, home }; });
  const IDX = Object.fromEntries(CH.map(c => [c.id, c.i])), K = CH.length;
  const isDom = c => ['dom', 'domb9', 'aug'].includes(c.type);
  // Isus is written as a suspended second so that it rests instead of pulling.
  function chordInfo(i, level) { const c = CH[i]; if (c.id === 'Isus') return { ivs: level ? [0, 2, 7, 14] : [0, 2, 7], kind: 'sus2', suf: 'sus2' }; const [ivs, kind, suf] = TYPES[c.type][level]; return { ivs, kind, suf }; }

  const parseW = s => Object.fromEntries((s || '').split(/\s+/).filter(Boolean).map(x => { const k = x.lastIndexOf(':'); return [x.slice(0, k), +x.slice(k + 1)]; }));
  /* Transition log-weights for one style: palette weight of the arriving chord plus functional features of the move. */
  const DIATONIC_MINOR = new Set(['iv', 'bVI', 'bIII', 'v', 'bVII', 'iio', 'i']);
  const chromaIn = mode => Float64Array.from(CH, c => mode === 'minor' && DIATONIC_MINOR.has(c.id) ? 0 : c.chroma);
  function harmonyMatrix(h, mode) {
    const ch = chromaIn(mode), pal = parseW(h.pal), G = new Float64Array(K * K), U = CH.map(c => {
      let u = (c.id in pal ? pal[c.id] : -2.6) - 1.3 * ch[c.i]; const home = mode === 'minor' ? 'm' : 'M';
      if (!c.home.includes(home)) u -= (c.id === 'I' || c.id === 'i') ? 7 : 3.4; return u;
    });
    const f = { res: 2, p5: 0.6, up: 0.2, dn: 0.1, th: 0.1, stay: -1, retro: -1.5, cyc: 0, par: 0, ...h };
    for (const a of CH) for (const b of CH) {
      const m = mod(b.root - a.root, 12); let v = U[b.i];
      if (a.i === b.i) v += f.stay; else if (m === 0) v -= 0.6; else if (m === 5) v += f.p5; else if (m === 1 || m === 2) v += f.up; else if (m === 10 || m === 11) v += f.dn; else if ([3, 4, 8, 9].includes(m)) v += f.th; else if (m === 6) v -= 1;
      if (isDom(a) && a.id !== 'I7' && a.id !== 'IV7' && a.id !== 'bVII') { if (m === 5) v += f.res; else if (m === 11) v += f.res * 0.6; else if (a.chroma >= 0.6) v -= 2.4; }
      if ((a.type === 'dim' || a.id === 'viio') && a.i !== b.i) v += m === 1 ? 1.8 : -1.6;
      if (['V', 'Vb9'].includes(a.id) && ['IV', 'ii', 'iv', 'iio'].includes(b.id)) v += f.retro;
      if (a.id === 'V' && b.id === 'vi' || a.id === 'Vb9' && b.id === 'bVI') v += 0.4;
      if (a.id === 'bVII' && (b.id === 'I' || b.id === 'i')) v += 0.8;
      if ((a.id === 'iv' || a.id === 'iv6') && b.id === 'I') v += 0.8;
      if (a.id === 'bII' && isDom(b) && b.root === 7) v += 1.6;
      if (['I', 'IIImaj', 'bVI'].includes(a.id) && isDom(b) && m === 3) v += f.cyc;                 // major-third cycle
      if (a.type === b.type && a.i !== b.i && a.type !== 'dom' && [1, 2, 10, 11, 3, 9].includes(m)) v += f.par;    // parallel motion
      G[a.i * K + b.i] = v;
    }
    const tonic = mode === 'minor' ? 'i' : 'I';
    const sA = CH.map(c => c.id === tonic ? 4 : c.id === 'Isus' ? (pal.Isus ?? -5) + 1.5 : c.id === (mode === 'minor' ? 'bVI' : 'vi') || (c.id === 'IV' && mode !== 'minor') ? parseW(h.startA)[c.id] ?? -1.5 : -5);
    const sB = CH.map(c => U[c.i] + (parseW(h.startB || 'IV:1.6 vi:1.4 ii:.6 iv:1.2 bVI:1.4 bIII:1.2 v:.6')[c.id] || 0) - (c.id === tonic ? 2.5 : 0));
    return { G, sA: Float64Array.from(sA), sB: Float64Array.from(sB) };
  }

  // ---------------------------------------------------------------- rhythm cells: x onset, - hold, . rest, one character per sixteenth
  const CELLS = {
    4: ['x-------', 'x---x---', 'x-x-x-x-', 'x-----x-', 'x---x-x-', 'x-x-x---', 'x-x---x-', '--x-x-x-', '--x---x-', '..x-x-x-', '....x-x-', '....x---', '........', '--------', 'x---....', 'xxxxx-x-', 'x-xxx-xx', 'xxxxxxxx', 'x--xx---', 'x--xx--x', 'x--x--x-', 'x-xxx---', 'x---xxxx', '......x-', '--x-x---', 'x-....x-', 'x-x-....', '..x---x-', 'x-x-xxxx', '..x-----'],
    3: ['x-----------', 'x-------x---', 'x---x---x---', 'x-----x-x---', 'x---x-x-x---', 'x-x-x-x-x-x-', 'x-------x-x-', '....x---x---', 'x---x-------', '--x-x-x-x---', 'x-x-x---x---', '............', 'x-----x-x-x-', 'x-------....', 'x-xxx-x-x-x-', 'x--xx---x---', '..x-x-x-x-x-', 'x---x-x-x-x-', 'xxxxx-x-x-x-', '........x-x-', 'x---....x---', 'x-x-x-x-x---'],
  };
  function cellInfo(s, beats) {
    const n = s.length, on = [], notes = []; let tied = s[0] === '-';
    for (let i = 0; i < n; i++) if (s[i] === 'x') { let d = 1; while (i + d < n && s[i + d] === '-') d++; on.push(i); notes.push([i, d]); }
    let lead = 0; if (tied) while (lead < n && s[lead] === '-') lead++;
    const half = n / 8, k = on.length / half, rest = [...s].filter(c => c === '.').length / n;
    let sync = tied && lead > 0 && lead < n ? 0.6 : 0; for (const [i, d] of notes) if (i % 4 !== 0 && (i % 4) + d > 4) sync += 0.8;
    if (s[0] === '.' && on.length && on[0] % 4 === 2) sync += 0.4;
    const f = { six: notes.filter(x => x[1] === 1).length / 4 / half, rest, long: Math.max(lead, ...notes.map(x => x[1]), 0) >= 6 ? 1 : 0, dot: notes.filter(x => x[1] === 3).length, even: /^(x-)+$/.test(s) ? 1 : 0, hold: on.length === 0 ? 1 : 0, sync };
    return { s, notes, lead: tied ? lead : 0, dn: (k - 2.4) / 1.4, E: Math.max(-1.7, Math.min(2.1, (k - 2.4) / 1.15)), f };
  }
  const cells = beats => CELLS[beats].map(s => cellInfo(s, beats));
  const sim = (a, b) => { let h = 0; for (let i = 0; i < a.s.length; i++) if ((a.s[i] === 'x') !== (b.s[i] === 'x')) h++; return a.s === b.s ? 1 : Math.max(0, 0.6 - h * 1.2 / a.s.length); };
  const rhythmWeights = (r, cs) => Float64Array.from(cs, c => { let u = 0; for (const k in c.f) if (k !== 'sync') u += (r[k] || 0) * c.f[k]; if (c.f.hold) u -= 1.8; if (c.f.rest === 1) u -= 1.2; return u; });

  // ---------------------------------------------------------------- continuous parameters
  const P = [
    { k: 'color', name: '和声色彩', lo: '三和弦', hi: '九和弦与外音', sd: 0.35, f: x => x, u: x => x, min: -1, max: 2.2, fmt: x => x.toFixed(2) },
    { k: 'dens', name: '音符密度', lo: '稀', hi: '密', sd: 0.3, f: x => x, u: x => x, min: -1.5, max: 1.8, fmt: x => x.toFixed(2) },
    { k: 'sync', name: '切分', lo: '正拍', hi: '错拍', sd: 0.3, f: x => x, u: x => x, min: -2, max: 1.8, fmt: x => x.toFixed(2) },
    { k: 'copy', name: '动机重复', lo: '一直变', hi: '反复唱', sd: 0.22, f: Math.exp, u: Math.log, min: 0.6, max: 6, fmt: x => x.toFixed(1) },
    { k: 'leap', name: '跳进幅度', lo: '级进', hi: '大跳', sd: 0.16, f: Math.exp, u: Math.log, min: 1.2, max: 6, fmt: x => x.toFixed(1) + ' st' },
    { k: 'omega', name: '贴住和弦', lo: '自由', hi: '紧贴', sd: 0.18, f: Math.exp, u: Math.log, min: 0.5, max: 4, fmt: x => x.toFixed(1) },
    { k: 'reg', name: '旋律音区', lo: '低', hi: '高', sd: 1.6, f: x => x, u: x => x, min: 60, max: 84, fmt: x => ['C', '♯C', 'D', '♭E', 'E', 'F', '♯F', 'G', '♭A', 'A', '♭B', 'B'][mod(Math.round(x), 12)] + (Math.floor(Math.round(x) / 12) - 1) },
    { k: 'span', name: '越激动越高', lo: '不动', hi: '冲上去', sd: 0.8, f: x => x, u: x => x, min: -1, max: 7, fmt: x => x.toFixed(1) + ' st' },
    { k: 'swing', name: '摇摆', lo: '平均', hi: '摇', sd: 0.35, f: x => 0.5 + 0.2 / (1 + Math.exp(-x)), u: r => -Math.log(0.2 / Math.min(0.1999, Math.max(1e-3, r - 0.5)) - 1), min: 0.5, max: 0.7, fmt: x => Math.round(x * 100) + ' : ' + (100 - Math.round(x * 100)) },
    { k: 'laid', name: '拖拍', lo: '准时', hi: '靠后', sd: 7, f: x => x, u: x => x, min: -10, max: 70, fmt: x => Math.round(x) + ' ms' },
    { k: 'rubato', name: '弹性速度', lo: '稳', hi: '自由', sd: 0.03, f: x => x, u: x => x, min: 0, max: 0.3, fmt: x => Math.round(Math.max(0, x) * 100) + '%' },
    { k: 'tempo', name: '速度', lo: '慢', hi: '快', sd: 0.06, f: Math.exp, u: Math.log, min: 46, max: 200, fmt: x => Math.round(x) + ' BPM' },
  ];
  const PI = Object.fromEntries(P.map((p, i) => [p.k, i]));

  // ---------------------------------------------------------------- style priors. p holds prior means in natural units.
  const S = {};
  const add = (id, name, ref, fam, o) => { S[id] = { id, name, ref, fam, hpb: 1, beats: 4, mode: 'auto', keys: [0, 5, 10, 3, 7], ...o }; };
  add('armstrong', '新奥尔良热爵士', 'Louis Armstrong', 'jazz', { keys: [10, 3, 5], p: { color: .5, dens: .25, sync: .7, copy: 2.2, leap: 3.4, omega: 2.0, reg: 71, span: 3.5, obey: .9, swing: .64, laid: 10, rubato: .01, tempo: 132 }, h: { pal: 'I:1.4 IV7:.9 V:1.2 VI7:.9 II7:.9 I7:.7 vi:.2 ii:.4 #ivo:.4 iv6:.1 IV:.3 i:1.2 Vb9:1 iv:.6 iio:.3 bVI:.3 bIII7:-1', p5: 1, res: 2.4 }, r: { rest: .6, six: -2, dot: -1.5, long: .2 }, m: { rep: .1, chrom: .5, blue: 1.1, ext: .35, arp: .7, cont: 0 }, tex: 'stride', drums: 'brush', bass: null });
  add('holiday', '迟到的情歌', 'Billie Holiday', 'jazz', { keys: [10, 3, 8], p: { color: 1.0, dens: -.55, sync: .9, copy: 2.0, leap: 2.3, omega: 1.5, reg: 65, span: 2.2, obey: 1, swing: .61, laid: 42, rubato: .03, tempo: 68 }, h: { pal: 'I:1.2 vi:.8 ii:1 V:1.1 iv6:.6 VI7:.7 III7:.4 #io:.4 bVII:.3 IV:.4 iii:.3 i:1.2 iio:.8 Vb9:1 bVI:.5 iv:.8 subV:-.3', p5: 1 }, r: { rest: 1, six: -3, dot: -2, long: .7 }, m: { rep: .5, chrom: .2, blue: .6, ext: .5, arp: .1, cont: -.1 }, tex: 'ballad', drums: 'brush', bass: 'two' });
  add('ellington', '丛林与绸缎', 'Duke Ellington', 'jazz', { keys: [1, 8, 3, 10], p: { color: 1.7, dens: -.2, sync: .5, copy: 2.6, leap: 2.9, omega: 1.4, reg: 69, span: 3, obey: .9, swing: .61, laid: 18, rubato: .02, tempo: 88 }, hpb: 1, h: { pal: 'I:1 ii:.9 V:.8 subV:.8 VI7:.7 #io:.6 II7:.7 iv6:.6 bVII:.5 III7:.4 bVI:.4 iii:.2 i:1.2 iio:.8 Vb9:1 iv:.4 bII:.2', p5: .8, dn: .7, up: .3, par: .5 }, r: { rest: .5, six: -2.4, dot: -1.5, long: .4 }, m: { rep: -.1, chrom: 1.1, blue: .5, ext: .8, arp: .2, cont: .1 }, tex: 'lush', drums: 'brush', bass: 'two' });
  add('parker', '比波普', 'Charlie Parker', 'jazz', { keys: [5, 10, 3, 0], p: { color: 1.2, dens: .95, sync: .45, copy: 1.4, leap: 3.0, omega: 1.5, reg: 72, span: 2.5, obey: 1, swing: .585, laid: 6, rubato: 0, tempo: 168 }, h: { pal: 'I:.9 ii:1.2 V:1.3 VI7:1 III7:.5 iii:.5 subV:.3 IV7:.7 I7:.5 iv:.2 bVII:.4 i:1 iio:1 Vb9:1.2 vi:.2', p5: 1.5, res: 2.8, stay: -2 }, r: { rest: .5, six: -.6, even: 1.6, long: -1.2, dot: -1.5 }, m: { rep: -1.8, chrom: 1.5, blue: .3, ext: .6, arp: .7, cont: .35 }, tex: 'bebop', drums: 'ride', bass: 'walk' });
  add('davis', '调式冷爵士', 'Miles Davis', 'jazz', { keys: [7, 0, 5, 10], p: { color: 1.5, dens: -.8, sync: .8, copy: 1.9, leap: 2.4, omega: 1.1, reg: 68, span: 2.6, obey: 1, swing: .605, laid: 24, rubato: .01, tempo: 112 }, h: { pal: 'i:1.6 IV7:.9 bVII:.4 bii:-1.6 v:.6 bIII:.2 ii:.8 I:1 iii:.3 IV:.8 Vsus:.9 V:-.4 vi:.4 bVI:.1 Vb9:-1 Isus:.2', p5: 0, res: .6, stay: 1.4, up: .5, dn: .5, retro: 0, par: .5 }, r: { rest: 1.8, six: -3, dot: -2, long: .8 }, m: { rep: .4, chrom: -.1, blue: .3, ext: 1, arp: 0, cont: 0 }, tex: 'comp', drums: 'ride', bass: 'walk', minor: 1 });
  add('coltrane', '大三度循环', 'John Coltrane', 'jazz', { keys: [5, 0, 10, 2], p: { color: 1.4, dens: .7, sync: .1, copy: 1.7, leap: 3.6, omega: 1.9, reg: 71, span: 3.5, obey: .9, swing: .57, laid: 4, rubato: 0, tempo: 152 }, hpb: 2, h: { pal: 'I:.9 IIImaj:.9 bVI:.9 bIII7:.9 VII7:.9 V:1 ii:.4 i:1.4 bii:.2 iv:.2 bVII:0 bIII:.2 Vb9:.7 Vsus:.4', p5: .5, res: 3.2, cyc: 3, stay: -.6 }, r: { rest: .2, six: .1, even: 1.3, long: -1, dot: -2 }, m: { rep: -2.2, chrom: .3, blue: 0, ext: .6, arp: 1.3, cont: .4 }, tex: 'quartal', drums: 'ride', bass: 'walk' });
  add('bach', '巴洛克对位', 'J. S. Bach', 'classical', { keys: [0, 2, 7, 5, 9], p: { color: -.6, dens: .5, sync: -.5, copy: 3.2, leap: 2.3, omega: 1.9, reg: 72, span: 2.4, obey: .8, swing: .5, laid: 0, rubato: .02, tempo: 80 }, hpb: 2, h: { pal: 'I:1.2 ii:.8 V:1.4 vi:.7 IV:.8 viio:.4 iii:0 II7:.3 VI7:.1 III7:.1 i:1.3 iv:.9 Vb9:.5 iio:.5 bVI:.5 bIII:.5 bVII:.2 v:0 #ivo:0', p5: 1.5, res: 2.6, retro: -3 }, r: { rest: -1.5, six: .75, even: .9, long: -1.2, dot: -1 }, m: { rep: -2.2, chrom: -.6, blue: 0, ext: 0, arp: .5, cont: .5 }, tex: 'bach' });
  add('mozart', '古典乐句', 'W. A. Mozart', 'classical', { keys: [0, 7, 5, 10, 2], p: { color: -.8, dens: .3, sync: -.6, copy: 3.4, leap: 2.8, omega: 2.4, reg: 76, span: 2.4, obey: .8, swing: .5, laid: 0, rubato: .03, tempo: 104 }, h: { pal: 'I:1.6 V:1.6 IV:.8 ii:.8 vi:.3 II7:.2 viio:0 i:1.5 iv:.7 Vb9:.2 iio:.3 bVI:.2 VI7:-.3 #ivo:-.3', p5: 1.2, res: 2.4, retro: -3.5 }, r: { rest: .3, six: .7, even: .3, long: .2, dot: .5 }, m: { rep: -.1, chrom: .2, blue: 0, ext: 0, arp: 1, cont: .25 }, tex: 'alberti' });
  add('chopin', '夜曲', 'F. Chopin', 'classical', { keys: [3, 8, 1, 10], p: { color: .1, dens: -.1, sync: -.3, copy: 2.9, leap: 3.0, omega: 1.7, reg: 76, span: 3.6, obey: .8, swing: .5, laid: 6, rubato: .13, tempo: 66 }, h: { pal: 'I:1.3 V:1.3 vi:.7 ii:.7 IV:.5 VI7:.7 III7:.6 II7:.4 iv6:.5 #ivo:.4 #io:.3 i:1.4 iv:.9 Vb9:1 iio:.7 bVI:.7 bIII:.4 bII:.5 subV:-1', p5: 1, res: 2.4, dn: .4 }, r: { rest: -2.4, six: .5, long: .8, dot: .7 }, m: { rep: 0, chrom: .9, blue: 0, ext: .35, arp: .5, cont: .25 }, tex: 'nocturne' });
  add('schumann', '童年与切分', 'R. Schumann', 'classical', { keys: [7, 2, 5, 9], p: { color: -.1, dens: 0, sync: .1, copy: 3.3, leap: 2.7, omega: 1.9, reg: 73, span: 3, obey: .8, swing: .5, laid: 0, rubato: .09, tempo: 80 }, h: { pal: 'I:1.2 V:1.2 IV:.7 ii:.7 vi:.7 iii:.2 II7:.5 III7:.6 VI7:.5 viio:.2 i:1.3 iv:.7 Vb9:.7 bVI:.6 bIII:.5 iio:.4 #ivo:.1', p5: 1.1, res: 2.3, th: .4 }, r: { rest: -1.6, six: -.3, long: .2, dot: 1.3 }, m: { rep: .2, chrom: .3, blue: 0, ext: .15, arp: .5, cont: .15 }, tex: 'inner' });
  add('rachmaninoff', '俄式长线条', 'S. Rachmaninoff', 'classical', { keys: [0, 1, 8, 5], p: { color: .5, dens: -.3, sync: -.2, copy: 3.0, leap: 1.9, omega: 1.4, reg: 73, span: 4.6, obey: .7, swing: .5, laid: 0, rubato: .12, tempo: 64 }, minor: 1, h: { pal: 'i:1.5 iv:1 Vb9:1 bVI:.9 bIII:.8 bVII:.6 iio:.8 bII:.4 v:.2 I:.9 vi:.8 ii:.8 IV:.5 V:.9 iv6:.8 III7:.7 VI7:.5 #ivo:.3 Vaug:.2', p5: 1, res: 2, dn: .5, th: .4 }, r: { rest: -3.5, six: -.9, long: .8, dot: .2 }, m: { rep: .2, chrom: .5, blue: 0, ext: .35, arp: 0, cont: .55 }, tex: 'rach' });
  add('debussy', '印象派', 'C. Debussy', 'classical', { keys: [1, 6, 8, 5], p: { color: 1.4, dens: -.15, sync: -.1, copy: 2.6, leap: 2.8, omega: 1.0, reg: 77, span: 3, obey: 1, swing: .5, laid: 0, rubato: .1, tempo: 66 }, h: { pal: 'I:1 IV:.7 ii:.8 bVII:.8 bIII:.8 bVI:.7 II7:.7 iii:.7 Vsus:.8 Vaug:.6 vi:.5 V:-.6 bII:.3 Isus:.6 i:1 v:.6 iv:.4 IV7:.6 IIImaj:.2', p5: -.4, res: .3, up: .6, dn: .6, th: .7, retro: 0, par: 1.3 }, r: { rest: -.8, six: 0, long: .7, dot: .2 }, m: { rep: 0, chrom: -.4, blue: 0, ext: 1.1, arp: .5, pent: .8, cont: .25 }, tex: 'planing' });
  add('hisaishi', '夏日动画配乐', '久石让', 'ambient', { keys: [2, 7, 5, 0], p: { color: .7, dens: -.05, sync: -.15, copy: 3.8, leap: 2.7, omega: 1.6, reg: 74, span: 3.6, obey: .7, swing: .5, laid: 0, rubato: .07, tempo: 84 }, h: { pal: 'I:1.1 IV:1.4 V:1 iii:.8 vi:1 ii:.7 Vsus:.8 iv6:.2 III7:.3 bVII:.3 bVI:.2 i:1.3 bIII:.9 iv:.8 v:.4 Isus:.4 II7:.1', p5: .3, res: 1.2, up: .8, dn: .5, th: .5, retro: -.3 }, r: { rest: -3, six: -1.6, long: .4, dot: -.4 }, m: { rep: .3, chrom: -1.2, blue: 0, ext: .5, arp: .4, pent: 1.2, cont: .2 }, tex: 'flow' });
  add('sakamoto', '极简与留白', '坂本龙一', 'ambient', { keys: [0, 2, 10, 5], p: { color: 1.2, dens: -.9, sync: -.1, copy: 3.4, leap: 2.8, omega: 1.1, reg: 73, span: 2.4, obey: .9, swing: .5, laid: 0, rubato: .09, tempo: 62 }, h: { pal: 'i:1.3 bVI:1.1 bIII:.8 iv:.8 v:.8 bVII:.8 Isus:1 Vsus:.7 I:1 IV:.9 ii:.8 vi:.9 iii:.6 V:.1 bII:.2 Vb9:-.4', p5: 0, res: .8, stay: .3, th: .8, up: .6, dn: .5, retro: 0, par: .4 }, r: { rest: .5, six: -2.4, long: 1.1, dot: -1.2 }, m: { rep: .7, chrom: -.9, blue: 0, ext: 1, arp: .3, pent: .7, cont: 0 }, tex: 'still', minor: .6 });
  const ORDER = ['armstrong', 'holiday', 'ellington', 'parker', 'davis', 'coltrane', 'bach', 'mozart', 'chopin', 'schumann', 'rachmaninoff', 'debussy', 'hisaishi', 'sakamoto'];

  /* Circle-of-fifths position of each root relative to the tonic, so that a flat sixth is written flat. */
  const LOF = { 0: 0, 1: -5, 2: 2, 3: -3, 4: 4, 5: -1, 6: 6, 7: 1, 8: -4, 9: 3, 10: -2, 11: 5 };
  CH.forEach(c => { c.lof = c.id === '#io' ? 7 : LOF[c.root]; });
  const EN_STYLE = { armstrong: 'New Orleans hot jazz', holiday: 'Late torch song', ellington: 'Velvet big-band colours', parker: 'Bebop', davis: 'Cool modal jazz', coltrane: 'Major-third cycles', bach: 'Baroque counterpoint', mozart: 'Classical phrases', chopin: 'Nocturne', schumann: 'Inner voices', rachmaninoff: 'Long Russian line', debussy: 'Impressionism', hisaishi: 'Summer film score', sakamoto: 'Minimal and spare' };
  for (const k of ORDER) S[k].en = EN_STYLE[k]; S.hisaishi.refEn = 'Joe Hisaishi'; S.sakamoto.refEn = 'Ryuichi Sakamoto';
  const EN_P = { color: ['Harmonic colour', 'plain triads', 'ninths and outside notes'], dens: ['Note density', 'sparse', 'busy'], sync: ['Syncopation', 'on the beat', 'off the beat'], copy: ['Motif repetition', 'always new', 'sings it again'], leap: ['Leap size', 'steps', 'leaps'], omega: ['Hold to the chord', 'loose', 'tight'], reg: ['Melody register', 'low', 'high'], span: ['Rises with tension', 'stays put', 'soars'], swing: ['Swing', 'even', 'swung'], laid: ['Laid-back timing', 'on time', 'behind'], rubato: ['Rubato', 'steady', 'free'], tempo: ['Tempo', 'slow', 'fast'] };
  for (const p of P) [p.en, p.loEn, p.hiEn] = EN_P[p.k];
  const T = { CH, IDX, K, TYPES, chordInfo, chromaIn, harmonyMatrix, cells, cellInfo, sim, rhythmWeights, P, PI, STYLES: S, ORDER, isDom, mod, parseW };
  g.Theory = T; if (typeof module !== 'undefined') module.exports = T;
})(globalThis);
