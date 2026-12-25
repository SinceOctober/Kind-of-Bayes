/* jianpu.js: numbered notation (简谱) as SVG. Movable do; minor and modal pieces use the relative major as 1. */
(function (g) {
  'use strict';
  const S = g.Score || require('./score.js');
  const DEG = { 0: ['1', 0], 1: ['1', 1], 2: ['2', 0], 3: ['3', -1], 4: ['3', 0], 5: ['4', 0], 6: ['4', 1], 7: ['5', 0], 8: ['6', -1], 9: ['6', 0], 10: ['7', -1], 11: ['7', 0] };
  const DEGS = { 1: ['1', 1], 3: ['2', 1], 6: ['4', 1], 8: ['5', 1], 10: ['6', 1] };
  function render(score, width, opt = {}) {
    const part = score.parts[0], f = S.keyFifths(score.key), doPc = S.mod(f * 7, 12), bar = score.beats * 4;
    const laid = S.layout(score, part, false);
    const base = 60 + doPc - (doPc > 6 ? 12 : 0);                 // midi of undotted 1
    const per = width < 520 ? 2 : (score.beats === 3 ? 4 : 4), padX = 8, W = width - padX * 2;
    const rows = Math.ceil(score.bars / per), RH = 92, top = 44, H = top + rows * RH + 8;
    const o = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${H}" width="${width}" height="${H}" role="img" aria-label="Numbered notation" font-family="'Noto Serif SC','Songti SC',Georgia,serif" fill="currentColor">`];
    const keyTxt = '1=' + S.KEYNAMES[f].replace('b', '♭').replace('#', '♯');
    o.push(`<text x="${padX}" y="24" font-size="16">${keyTxt}</text><text x="${padX + 62}" y="24" font-size="16">${score.beats}/4</text><text x="${padX + 104}" y="24" font-size="15">♩=${Math.round(score.tempo)}${score.swing > 0.53 ? ' (Swing)' : ''}</text>`);
    const events = []; let prevTie = null;
    for (let b = 0; b < score.bars; b++) {
      const row = Math.floor(b / per), col = b % per, bw = W / per, x0 = padX + col * bw, y = top + row * RH + 46;
      // atoms: each beat-splitted symbol
      const atoms = [];
      for (const e of laid[b]) {
        let t = e.t, d = e.d, first = true;
        while (d > 0) {
          const inBeat = t % 4; let len, kind;
          if (inBeat === 0 && d >= 4) { len = 4; kind = first ? 'n' : '-'; if (first && d === 6) { len = 6; kind = 'n.'; } }
          else { len = Math.min(d, 4 - inBeat); kind = first ? 'n' : 't'; if (first && inBeat === 2 && d === 4) { len = 4; kind = 'n'; } }
          if (!e.p && kind === '-') kind = 'n';
          atoms.push({ t, d: len, kind, e, first }); t += len; d -= len; first = false;
        }
      }
      const wt = a => a.d >= 4 ? 1.5 : a.d === 3 ? 1.25 : a.d === 2 ? 1 : 0.82, tot = atoms.reduce((s, a) => s + wt(a), 0) + 0.7;
      let x = x0 + 0.62 * bw / tot * 1; const u = bw / tot;
      for (const a of atoms) { a.x = x + wt(a) * u / 2 - u * 0.1; x += wt(a) * u; }
      const fs = Math.max(13, Math.min(22, u * 1.15));
      for (const a of atoms) {
        const id = `jp${events.length}`;
        if (a.kind === '-') { o.push(`<text class="jn" id="${id}" x="${a.x}" y="${y}" font-size="${fs}" text-anchor="middle">–</text>`); events.push({ id, t: a.t, d: a.d }); continue; }
        if (!a.e.p) { o.push(`<text class="jn" id="${id}" x="${a.x}" y="${y}" font-size="${fs}" text-anchor="middle">0</text>`); lines(a); events.push({ id, t: a.t, d: a.d }); prevTie = null; continue; }
        const m = Math.max(...a.e.p), r = m - base, oct = Math.floor(r / 12), pc = S.mod(r, 12);
        const sp = S.spell(m, f, S.chordAt(score, a.t));
        const [dg, ac] = (sp.acc > 0 && DEGS[pc] && !(pc === 6)) ? DEGS[pc] : (f <= 0 && sp.acc < 0 || !(pc in DEGS)) ? DEG[pc] : (DEGS[pc] && sp.acc >= 0 && ![3, 10, 8].includes(pc) ? DEGS[pc] : DEG[pc]);
        o.push(`<g class="jn" id="${id}"><text x="${a.x}" y="${y}" font-size="${fs}" text-anchor="middle">${dg}</text>`);
        if (ac) o.push(`<text x="${a.x - fs * 0.42}" y="${y - fs * 0.42}" font-size="${fs * 0.62}" text-anchor="middle">${ac > 0 ? '♯' : '♭'}</text>`);
        if (a.kind === 'n.') o.push(`<circle cx="${a.x + fs * 0.5}" cy="${y - fs * 0.32}" r="1.7"/>`);
        const nl = a.d === 1 || a.d === 3 && 0 ? 2 : a.d === 2 || a.d === 3 ? 1 : 0;
        for (let k = 0; k < Math.abs(oct); k++) o.push(`<circle cx="${a.x}" cy="${oct > 0 ? y - fs * 0.92 - k * 5 : y + 7 + nl * 4 + k * 5}" r="1.7"/>`);
        if (a.d === 3) o.push(`<circle cx="${a.x + fs * 0.5}" cy="${y - fs * 0.32}" r="1.7"/>`);
        o.push('</g>'); lines(a);
        const tied = !a.first || a.e.tieStop && a.t === a.e.t;
        if (tied && prevTie) {
          const ty = y - fs * 1.05 - (oct > 0 ? 4 + oct * 5 : 0);
          if (prevTie.row === row) o.push(`<path d="M${prevTie.x} ${ty} Q${(prevTie.x + a.x) / 2} ${ty - 8} ${a.x} ${ty}" fill="none" stroke="currentColor" stroke-width="1.1"/>`);
          else o.push(`<path d="M${padX + W - 12} ${prevTie.y - fs * 1.1} q6 -5 12 -5" fill="none" stroke="currentColor"/><path d="M${x0 - 2} ${ty - 5} Q${(x0 + a.x) / 2} ${ty - 7} ${a.x} ${ty}" fill="none" stroke="currentColor"/>`);
        }
        prevTie = { x: a.x, row, y }; events.push({ id, t: a.t, d: a.d });
      }
      // underlines, joined within a beat
      function lines() { }
      for (let bt = 0; bt < score.beats; bt++) {
        const grp = atoms.filter(a => a.d < 4 && Math.floor((a.t - b * bar) / 4) === bt);
        if (!grp.length) continue;
        const seg = (list, yy) => { if (list.length) o.push(`<line x1="${list[0].x - fs * 0.36}" x2="${list[list.length - 1].x + fs * 0.36}" y1="${yy}" y2="${yy}" stroke="currentColor" stroke-width="1.2"/>`); };
        seg(grp, y + 4);
        let run = []; for (const a of grp) { if (a.d === 1) run.push(a); else { seg(run, y + 8); run = []; } } seg(run, y + 8);
      }
      for (const c of score.chords) if (c.t >= b * bar && c.t < (b + 1) * bar && c.sym) {
        const near = atoms.reduce((p, a) => Math.abs(a.t - c.t) < Math.abs(p.t - c.t) ? a : p, atoms[0]);
        o.push(`<text x="${Math.max(padX, near.x - fs * 0.4)}" y="${y - 34}" font-size="${Math.min(13, bw / 9)}" opacity=".75" font-family="Georgia,serif">${c.sym.replace(/#/g, '♯').replace(/([A-G])b/g, '$1♭')}</text>`);
      }
      const xb = x0 + bw, last = b === score.bars - 1;
      o.push(`<line x1="${last ? xb - 5 : xb}" x2="${last ? xb - 5 : xb}" y1="${y - 20}" y2="${y + 8}" stroke="currentColor" stroke-width="1"/>`);
      if (last) o.push(`<line x1="${xb - 1}" x2="${xb - 1}" y1="${y - 20}" y2="${y + 8}" stroke="currentColor" stroke-width="3"/>`);
    }
    o.push('</svg>');
    return { svg: o.join(''), events };
  }
  g.Jianpu = { render }; if (typeof module !== 'undefined') module.exports = g.Jianpu;
})(globalThis);
