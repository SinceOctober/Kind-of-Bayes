#!/usr/bin/env node
/* Compose from the command line:
 *   node cli/compose.js --style davis:0.7,debussy:0.3 --curve 0.1,0.3,0.6,0.9,0.4 --bars 16 --seed 7 --out out/
 * Curve values are spread over the bars; write _ for "no opinion". */
const fs = require('fs'), path = require('path'), J = f => require(path.join(__dirname, '..', 'js', f));
const T = J('theory.js'), E = J('engine.js'), S = J('score.js'), Jp = J('jianpu.js'); try { J('library.js'); } catch (e) { }
const a = {}; process.argv.slice(2).forEach((x, i, v) => { if (x.startsWith('--')) a[x.slice(2)] = v[i + 1] && !v[i + 1].startsWith('--') ? v[i + 1] : true; });
if (a.help || a.list) { console.log(T.ORDER.map(k => `${k.padEnd(14)}${T.STYLES[k].name}  (${T.STYLES[k].ref})`).join('\n')); process.exit(); }
const bars = +(a.bars || 16), seed = +(a.seed || 1), curve = s => { if (!s) return null; const v = String(s).split(',').map(x => x === '_' ? null : +x); return Array.from({ length: bars }, (_, b) => v[Math.min(v.length - 1, Math.floor(b / bars * v.length))]); };
const r = { styles: String(a.style || 'hisaishi').split(',').map(x => { const [id, w] = x.split(':'); return { id, w: +(w || 1) }; }), bars, beats: +(a.beats || 4), mode: a.mode || 'auto', tension: curve(a.curve), brightness: curve(a.light), seed };
const spec = E.toSpec(r), t = Date.now(), chains = [0, 1, 2, 3].map(k => E.chain(spec, k, seed)), sum = E.summarise(spec, chains), ps = E.take(sum.model, chains, +(a.takes || 4), seed), out = a.out || 'out'; fs.mkdirSync(out, { recursive: true });
ps.forEach((p, i) => { p.score.title = a.title || `Kind of Bayes, take ${i + 1}`; const f = path.join(out, `take-${i + 1}`); fs.writeFileSync(f + '.musicxml', S.toMusicXML(p.score)); fs.writeFileSync(f + '.mid', S.toMIDI(p.perfFlat, p.score.tempo)); fs.writeFileSync(f + '.abc', S.toABC(p.score).abc); fs.writeFileSync(f + '.jianpu.svg', Jp.render(p.score, 900).svg); console.log(`take ${i + 1}: ${S.keyName(p.score.key)}, ${Math.round(p.score.tempo)} bpm, ${p.score.chords.map(c => c.sym).join(' ')}`); });
console.log(`max R-hat ${sum.diag.rhat.toFixed(3)}, min ESS ${sum.diag.ess.toFixed(0)}, divergences ${sum.diag.div}, ${((Date.now() - t) / 1000).toFixed(1)} s`);
