/* score.js: pitch spelling, bar layout, and exporters (ABC, MusicXML, MIDI) for one shared score format.
 *
 * Score = { title, composer, key:{pc, mode}, beats, tempo, swing, bars,
 *           chords:[{t,d,sym,root,ivs}], parts:[{id,name,clef,notes:[{t,d,p:[midi],v}]}], drums?:[{t,d,p,v}] }
 * Times are in sixteenth notes; a bar has beats*4 of them.
 */
(function (g) {
  'use strict';
  const LETTERS = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
  const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const mod = (a, n) => ((a % n) + n) % n;

  // Key signature (number of fifths) for a tonic and mode, always within -6..6.
  const MODE_SHIFT = { major: 0, lydian: 1, mixolydian: -1, dorian: -2, minor: -3, phrygian: -4 };
  function keyFifths(key) {
    let f = mod(key.pc * 7, 12);            // position of the tonic on the circle of fifths
    f += MODE_SHIFT[key.mode] || 0;
    f = mod(f + 5, 12) - 5;                 // -5..6
    return f;
  }
  // Line-of-fifths index: F=-1, C=0, G=1 ... ; name from index.
  function lofName(i) {
    const letter = LETTERS[mod(i + 1, 7)], acc = Math.floor((i + 1) / 7);
    return { letter, acc };
  }
  function nearestLof(pc, centre) {
    let best = null, bd = 1e9;
    for (let i = -8; i <= 13; i++) if (mod(i * 7, 12) === pc) { const d = Math.abs(i - centre); if (d < bd - 1e-9) { bd = d; best = i; } }
    return best;
  }
  const IV_LOF = { 0: 0, 1: -5, 2: 2, 3: -3, 4: 4, 5: -1, 6: 6, 7: 1, 8: -4, 9: 3, 10: -2, 11: 5 };
  function spell(midi, fifths, chord) {
    const pc = mod(midi, 12);
    const centre = fifths + 2.2;
    let lof;
    if (chord) {
      const r = chord.lof ?? nearestLof(chord.root, centre), iv = mod(pc - chord.root, 12);
      if (chord.ivs.includes(iv)) {
        let off = IV_LOF[iv];
        if (iv === 6 && !chord.ivs.includes(7) && chord.ivs.includes(3)) off = -6;      // diminished fifth
        if (iv === 9 && chord.ivs.includes(6) && chord.ivs.includes(3) && !chord.ivs.includes(10)) off = -9;
        if (iv === 8 && !chord.ivs.includes(7) && chord.ivs.includes(4)) off = 8;       // augmented fifth
        if (iv === 3 && chord.ivs.includes(4)) off = 9;                                 // sharp ninth
        lof = r + off;
        if (lof < -8 || lof > 12) lof = nearestLof(pc, centre);
      } else lof = nearestLof(pc, centre);
    } else lof = nearestLof(pc, centre);
    const { letter, acc } = lofName(lof);
    const oct = (midi - acc - LETTER_PC[letter]) / 12 - 1;
    return { letter, acc, oct };
  }
  const ACC_TXT = { '-2': 'bb', '-1': 'b', 0: '', 1: '#', 2: '##' };
  function pcName(pc, fifths) { const { letter, acc } = lofName(nearestLof(mod(pc, 12), fifths + 2.2)); return letter + ACC_TXT[acc]; }
  const lofText = i => { const { letter, acc } = lofName(i); return letter + ACC_TXT[acc]; };
  function keyName(key) {
    const f = keyFifths(key), tonicLof = f - (MODE_SHIFT[key.mode] || 0), n = lofName(tonicLof);
    return n.letter + ACC_TXT[n.acc] + ' ' + key.mode;
  }

  // Split [t, t+d) into notatable pieces that respect bars and beats.
  const OKDUR = new Set([1, 2, 3, 4, 6, 8, 12, 16]);
  function splitDur(t, d, beats, cuts) {
    const bar = beats * 4, out = [];
    while (d > 0) {
      const pos = mod(t, bar);
      let lim = Math.min(d, bar - pos);
      if (cuts) for (const c of cuts) if (c > t && c < t + lim) lim = c - t;
      let len = 0;
      if (pos % 4 !== 0) {                              // off the beat
        const toBeat = 4 - (pos % 4);
        if (pos % 4 === 2 && lim >= 4 && (beats === 3 ? pos <= 6 : pos % 8 === 2)) len = 4;   // syncopated quarter
        else len = Math.min(lim, toBeat);
      } else {
        const max = beats === 4 ? (pos === 0 ? 16 : pos === 8 ? 8 : pos === 4 ? 12 : 4) : 12 - pos;
        const L = Math.min(lim, max);
        for (const c of [16, 12, 8, 6, 4, 3, 2, 1]) if (c <= L) { len = c; break; }
        if (beats === 4 && pos === 4 && len === 12) len = 4;          // keep the middle of the bar visible
        if (beats === 4 && pos === 4 && len === 6) len = 4;
      }
      out.push({ t, d: len }); t += len; d -= len;
    }
    return out;
  }

  // Turn a part into per-bar event lists: {t,d,p|null(rest),tieStart,tieStop}.
  function layout(score, part, cutsAtChords) {
    const bar = score.beats * 4, bars = Array.from({ length: score.bars }, () => []);
    const notes = part.notes.slice().sort((a, b) => a.t - b.t);
    const cuts = cutsAtChords ? score.chords.map(c => c.t) : null;
    let cur = 0; const end = score.bars * bar;
    const push = (t, d, n) => {
      const pcs = splitDur(t, d, score.beats, cuts);
      pcs.forEach((s, i) => bars[Math.floor(s.t / bar)].push({ t: s.t, d: s.d, p: n ? n.p : null, src: n || null, tieStart: !!n && i < pcs.length - 1, tieStop: !!n && i > 0 }));
    };
    notes.forEach((n, i) => {
      if (n.t > cur) push(cur, n.t - cur, null);
      const next = i + 1 < notes.length ? notes[i + 1].t : end;
      const d = Math.min(n.d, next - n.t, end - n.t);
      if (d > 0) { push(n.t, d, n); cur = n.t + d; }
    });
    if (cur < end) push(cur, end - cur, null);
    return bars;
  }
  const chordAt = (score, t) => { let r = null; for (const c of score.chords) { if (c.t <= t) r = c; else break; } return r; };

  // ---------- ABC ----------
  const ABC_ACC = { '-2': '__', '-1': '_', 0: '=', 1: '^', 2: '^^' };
  function keyAcc(fifths) {
    const m = {}; for (const l of 'CDEFGAB') m[l] = 0;
    const order = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
    if (fifths > 0) for (let i = 0; i < fifths; i++) m[order[i]] = 1;
    if (fifths < 0) for (let i = 0; i < -fifths; i++) m[order[6 - i]] = -1;
    return m;
  }
  function abcPitch(sp, state) {
    const id = sp.letter + sp.oct; let a = '';
    const curAcc = id in state.bar ? state.bar[id] : state.key[sp.letter];
    if (curAcc !== sp.acc) { a = ABC_ACC[sp.acc]; state.bar[id] = sp.acc; }
    let s = sp.oct >= 5 ? sp.letter.toLowerCase() + "'".repeat(sp.oct - 5) : sp.letter + ','.repeat(4 - sp.oct);
    return a + s;
  }
  const KEYNAMES = { '-6': 'Gb', '-5': 'Db', '-4': 'Ab', '-3': 'Eb', '-2': 'Bb', '-1': 'F', 0: 'C', 1: 'G', 2: 'D', 3: 'A', 4: 'E', 5: 'B', 6: 'F#' };
  function toABC(score, opt = {}) {
    const f = keyFifths(score.key), per = opt.barsPerLine || 4;
    const L = ['X:1'];
    if (!opt.noTitle) { L.push('T:' + score.title); if (score.composer) L.push('C:' + score.composer); }
    L.push('M:' + score.beats + '/4', 'L:1/16');
    L.push('Q:' + (score.swing > 0.53 ? '"Swing" ' : '') + '1/4=' + Math.round(score.tempo));
    const ids = score.parts.map(p => p.id), piano = ids.filter(i => i === 'RH' || i === 'LH');
    L.push('%%score ' + (piano.length === 2 ? '{RH LH} ' : piano.join(' ')) + ids.filter(i => i !== 'RH' && i !== 'LH').join(' '));
    for (const p of score.parts) L.push(`V:${p.id} clef=${p.clef}`);
    L.push('K:' + KEYNAMES[f]);
    const laid = score.parts.map((p, i) => layout(score, p, i === 0)), map = score.parts.map(() => []);
    for (let b0 = 0; b0 < score.bars; b0 += per) {
      score.parts.forEach((p, pi) => {
        let line = `[V:${p.id}] `;
        for (let b = b0; b < Math.min(score.bars, b0 + per); b++) {
          const st = { key: keyAcc(f), bar: {} }; let s = '';
          let lastBeat = -1;
          const evs = laid[pi][b], barT = b * score.beats * 4;
          if (evs.length === 1 && !evs[0].p) { s = (pi === 0 ? chordTxt(score, barT, barT + 1) : '') + 'z' + score.beats * 4; map[pi].push(evs[0]); }
          else for (const e of evs) {
            const beat = Math.floor((e.t - barT) / 4);
            const grp = score.beats === 4 ? Math.floor(beat / 1) : beat;
            if (grp !== lastBeat) s += ' '; lastBeat = grp;
            if (pi === 0) s += chordTxt(score, e.t, e.t + e.d);
            if (!e.p) { s += 'z' + (e.d === 1 ? '' : e.d); }
            else {
              const ch = chordAt(score, e.t);
              const ps = e.p.slice().sort((a, b) => a - b).map(m => abcPitch(spell(m, f, ch), st));
              const dd = e.d === 1 ? '' : e.d;
              s += (ps.length > 1 ? '[' + ps.join('') + ']' : ps[0]) + dd + (e.tieStart ? '-' : '');
            }
            map[pi].push(e);
          }
          line += s + (b === score.bars - 1 ? ' |]' : ' | ');
        }
        L.push(line);
      });
    }
    return { abc: L.join('\n'), map };
  }
  function chordTxt(score, a, b) { return score.chords.filter(c => c.t >= a && c.t < b && c.sym).map(c => `"${c.sym}"`).join(''); }

  // ---------- MusicXML ----------
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const TYPE = { 1: ['16th', 0], 2: ['eighth', 0], 3: ['eighth', 1], 4: ['quarter', 0], 6: ['quarter', 1], 8: ['half', 0], 12: ['half', 1], 16: ['whole', 0] };
  const KIND = {
    maj: ['major', ''], min: ['minor', 'm'], '7': ['dominant', '7'], maj7: ['major-seventh', 'maj7'], m7: ['minor-seventh', 'm7'], dim: ['diminished', 'dim'],
    dim7: ['diminished-seventh', 'dim7'], m7b5: ['half-diminished', 'm7b5'], aug: ['augmented', 'aug'], sus4: ['suspended-fourth', 'sus4'], sus2: ['suspended-second', 'sus2'],
    '9': ['dominant-ninth', '9'], maj9: ['major-ninth', 'maj9'], m9: ['minor-ninth', 'm9'], '6': ['major-sixth', '6'], m6: ['minor-sixth', 'm6'], '13': ['dominant-13th', '13'], '7sus4': ['suspended-fourth', '7sus4'],
  };
  function toMusicXML(score) {
    const f = keyFifths(score.key), bar = score.beats * 4, o = [];
    o.push('<?xml version="1.0" encoding="UTF-8" standalone="no"?>', '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">', '<score-partwise version="4.0">');
    o.push(`<work><work-title>${esc(score.title)}</work-title></work>`, `<identification><creator type="composer">${esc(score.composer || '')}</creator><encoding><software>${esc(score.software || 'Kind of Bayes')}</software></encoding></identification>`);
    const piano = score.parts.filter(p => p.id === 'RH' || p.id === 'LH'), rest = score.parts.filter(p => p.id !== 'RH' && p.id !== 'LH');
    const groups = [piano, ...rest.map(p => [p])].filter(x => x.length);
    o.push('<part-list>');
    groups.forEach((gr, i) => o.push(`<score-part id="P${i + 1}"><part-name>${esc(gr === piano ? 'Piano' : gr[0].name)}</part-name></score-part>`));
    o.push('</part-list>');
    groups.forEach((gr, gi) => {
      o.push(`<part id="P${gi + 1}">`);
      const laid = gr.map((p, i) => layout(score, p, gi === 0 && i === 0));
      for (let b = 0; b < score.bars; b++) {
        o.push(`<measure number="${b + 1}">`);
        if (b === 0) {
          o.push(`<attributes><divisions>4</divisions><key><fifths>${f}</fifths></key><time><beats>${score.beats}</beats><beat-type>4</beat-type></time>`);
          if (gr.length > 1) o.push(`<staves>${gr.length}</staves>`);
          gr.forEach((p, i) => o.push(`<clef${gr.length > 1 ? ` number="${i + 1}"` : ''}><sign>${p.clef === 'bass' ? 'F' : 'G'}</sign><line>${p.clef === 'bass' ? 4 : 2}</line></clef>`));
          o.push('</attributes>');
          if (gi === 0) o.push(`<direction placement="above"><direction-type>${score.swing > 0.53 ? '<words>Swing</words></direction-type><direction-type>' : ''}<metronome><beat-unit>quarter</beat-unit><per-minute>${Math.round(score.tempo)}</per-minute></metronome></direction-type><sound tempo="${Math.round(score.tempo)}"/></direction>`);
        }
        gr.forEach((p, si) => {
          if (si > 0) o.push(`<backup><duration>${bar}</duration></backup>`);
          for (const e of laid[si][b]) {
            if (gi === 0 && si === 0) for (const c of score.chords) if (c.t >= e.t && c.t < e.t + e.d && c.kind) {
              const n = lofName(c.lof ?? nearestLof(c.root, f + 2.2)), k = KIND[c.kind] || ['other', c.kind];
              o.push(`<harmony><root><root-step>${n.letter}</root-step>${n.acc ? `<root-alter>${n.acc}</root-alter>` : ''}</root><kind text="${esc(k[1])}">${k[0]}</kind>${c.t > e.t ? `<offset>${c.t - e.t}</offset>` : ''}</harmony>`);
            }
            const [ty, dot] = TYPE[e.d], voice = si + 1, staff = gr.length > 1 ? `<staff>${si + 1}</staff>` : '';
            if (!e.p) { o.push(`<note><rest${e.d === bar ? ' measure="yes"' : ''}/><duration>${e.d}</duration><voice>${voice}</voice><type>${ty}</type>${dot ? '<dot/>' : ''}${staff}</note>`); continue; }
            const ch = chordAt(score, e.t);
            e.p.slice().sort((x, y) => x - y).forEach((m, i) => {
              const s = spell(m, f, ch);
              o.push(`<note>${i ? '<chord/>' : ''}<pitch><step>${s.letter}</step>${s.acc ? `<alter>${s.acc}</alter>` : ''}<octave>${s.oct}</octave></pitch><duration>${e.d}</duration>${e.tieStop ? '<tie type="stop"/>' : ''}${e.tieStart ? '<tie type="start"/>' : ''}<voice>${voice}</voice><type>${ty}</type>${dot ? '<dot/>' : ''}${staff}${e.tieStart || e.tieStop ? `<notations>${e.tieStop ? '<tied type="stop"/>' : ''}${e.tieStart ? '<tied type="start"/>' : ''}</notations>` : ''}</note>`);
            });
          }
        });
        if (b === score.bars - 1) o.push('<barline location="right"><bar-style>light-heavy</bar-style></barline>');
        o.push('</measure>');
      }
      o.push('</part>');
    });
    o.push('</score-partwise>');
    return o.join('\n');
  }

  // ---------- MIDI ----------
  // perf = {tracks:[{name, channel, program, notes:[{on,off,p,v}]}]} with on/off in seconds at constant tempo.
  function toMIDI(perf, tempo) {
    const ppq = 480, s2t = s => Math.max(0, Math.round(s * tempo / 60 * ppq));
    const vlq = n => { const b = [n & 127]; while (n >>= 7) b.unshift((n & 127) | 128); return b; };
    const str = s => Array.from(new TextEncoder().encode(s));
    const chunk = (id, d) => [...str(id), d.length >>> 24 & 255, d.length >>> 16 & 255, d.length >>> 8 & 255, d.length & 255, ...d];
    const tracks = [], us = Math.round(6e7 / tempo);
    tracks.push([0, 255, 81, 3, us >> 16 & 255, us >> 8 & 255, us & 255, 0, 255, 47, 0]);
    for (const tr of perf.tracks) {
      const ev = [];
      for (const n of tr.notes) { const a = s2t(n.on), z = Math.max(a + 10, s2t(n.off)), v = Math.max(1, Math.min(127, Math.round(n.v * 127))); ev.push([a, 1, 0x90 | tr.channel, n.p, v], [z, 0, 0x80 | tr.channel, n.p, 0]); }
      ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const nm = str(tr.name); let d = [0, 255, 3, ...vlq(nm.length), ...nm], cur = 0;
      if (tr.channel !== 9) d.push(0, 0xC0 | tr.channel, tr.program || 0);
      for (const e of ev) { d.push(...vlq(e[0] - cur), e[2], e[3], e[4]); cur = e[0]; }
      d.push(0, 255, 47, 0); tracks.push(d);
    }
    const out = [...chunk('MThd', [0, 1, 0, tracks.length, ppq >> 8, ppq & 255])];
    for (const t of tracks) for (const x of chunk('MTrk', t)) out.push(x);
    return new Uint8Array(out);
  }

  // Minimal Standard MIDI File reader (notes, tempo, meter). Used to learn a prior from the user's own files.
  function parseMIDI(buf) {
    const d = buf instanceof Uint8Array ? buf : new Uint8Array(buf); let i = 0;
    const u32 = () => (d[i++] << 24 | d[i++] << 16 | d[i++] << 8 | d[i++]) >>> 0, u16 = () => d[i++] << 8 | d[i++];
    const tag = () => String.fromCharCode(d[i++], d[i++], d[i++], d[i++]);
    if (tag() !== 'MThd') throw new Error('不是标准 MIDI 文件');
    const hl = u32(), end0 = i + hl; u16(); const nt = u16(), div = u16(); i = end0;
    if (div & 0x8000) throw new Error('不支持 SMPTE 时间码');
    const tracks = []; let tempo = 120, meter = [4, 4], gotTempo = false;
    for (let k = 0; k < nt && i < d.length - 8; k++) {
      const id = tag(), len = u32(), end = Math.min(d.length, i + len); if (id !== 'MTrk') { i = end; k--; continue; }
      let t = 0, st = 0; const on = {}, notes = [];
      const vl = () => { let v = 0, b; do { b = d[i++]; v = v << 7 | b & 127; } while (b & 128 && i < end); return v; };
      while (i < end) {
        t += vl(); let b = d[i];
        if (b & 128) { i++; if (b < 0xF0) st = b; } else b = st;
        if (b === 0xFF) { const ty = d[i++], l = vl(); if (ty === 0x51 && !gotTempo) { tempo = 6e7 / (d[i] << 16 | d[i + 1] << 8 | d[i + 2]); gotTempo = true; } if (ty === 0x58) meter = [d[i], 1 << d[i + 1]]; i += l; }
        else if (b === 0xF0 || b === 0xF7) { const l = vl(); i += l; }
        else {
          const hi = b & 0xF0, ch = b & 15, a = d[i++], v = hi === 0xC0 || hi === 0xD0 ? 0 : d[i++];
          const key = ch * 128 + a;
          if (hi === 0x90 && v > 0) (on[key] = on[key] || []).push([t, v]);
          else if (hi === 0x80 || hi === 0x90) { const q = on[key]; if (q && q.length) { const [s, vv] = q.shift(); if (ch !== 9) notes.push({ t: s / div * 4, d: (t - s) / div * 4, p: a, v: vv / 127, ch }); } }
        }
      }
      i = end; if (notes.length) tracks.push(notes.sort((a, b) => a.t - b.t || a.p - b.p));
    }
    return { tracks, tempo, meter };
  }

  function wavBytes(buf) {
    const n = buf.length, ch = buf.numberOfChannels, sr = buf.sampleRate, out = new DataView(new ArrayBuffer(44 + n * ch * 2));
    const s = (o, t) => { for (let i = 0; i < t.length; i++) out.setUint8(o + i, t.charCodeAt(i)); };
    s(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); s(8, 'WAVEfmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true); out.setUint32(24, sr, true); out.setUint32(28, sr * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true); s(36, 'data'); out.setUint32(40, n * ch * 2, true);
    const c = []; for (let k = 0; k < ch; k++) c.push(buf.getChannelData(k)); let o = 44;
    for (let i = 0; i < n; i++) for (let k = 0; k < ch; k++) { const x = Math.max(-1, Math.min(1, c[k][i])); out.setInt16(o, x * 32767, true); o += 2; }
    return new Uint8Array(out.buffer);
  }

  const Score = { keyFifths, spell, lofText, pcName, keyName, splitDur, layout, chordAt, toABC, toMusicXML, toMIDI, parseMIDI, wavBytes, MODE_SHIFT, mod, KEYNAMES };
  g.Score = Score; if (typeof module !== 'undefined') module.exports = Score;
})(globalThis);
