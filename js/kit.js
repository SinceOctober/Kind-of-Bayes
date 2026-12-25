/* kit.js: small page helpers shared by both projects: file saving, storage, score drawing with playback highlight. */
(function (g) {
  'use strict';
  const $ = id => document.getElementById(id);
  const inClaude = () => !!(g.claude && g.claude.use);
  let dl = null; if (inClaude()) g.claude.use('downloads').then(d => { dl = d; }, () => { });
  // Store-only ZIP writer.
  function zip(files) {
    const T = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; T[n] = c >>> 0; }
    const crc = d => { let c = 0xFFFFFFFF; for (let i = 0; i < d.length; i++) c = T[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
    const enc = new TextEncoder(), out = [], cen = []; let off = 0;
    const rec = (sig, a) => { const b = new Uint8Array(4 + a.reduce((s, x) => s + x[1], 0)), v = new DataView(b.buffer); v.setUint32(0, sig, true); let o = 4; for (const [x, n] of a) { n === 2 ? v.setUint16(o, x, true) : v.setUint32(o, x, true); o += n; } return b; };
    for (const f of files) {
      const nm = enc.encode(f.name), d = typeof f.data === 'string' ? enc.encode(f.data) : f.data, c = crc(d), core = [[20, 2], [0x800, 2], [0, 2], [0, 2], [0x5B99, 2], [c, 4], [d.length, 4], [d.length, 4], [nm.length, 2], [0, 2]];
      const h = rec(0x04034B50, core); out.push(h, nm, d); cen.push(rec(0x02014B50, [[20, 2], ...core, [0, 2], [0, 2], [0, 2], [0, 4], [off, 4]]), nm); off += h.length + nm.length + d.length;
    }
    const cl = cen.reduce((s, x) => s + x.length, 0), all = [...out, ...cen, rec(0x06054B50, [[0, 2], [0, 2], [files.length, 2], [files.length, 2], [cl, 4], [off, 4], [0, 2]])], r = new Uint8Array(all.reduce((s, x) => s + x.length, 0)); let o = 0; for (const x of all) { r.set(x, o); o += x.length; } return r;
  }
  async function save(filename, data, type) {
    if (inClaude() && !/\.(zip|svg|txt|json|md|png)$/.test(filename)) { data = zip([{ name: filename, data }]); filename = filename.replace(/\.\w+$/, m => '-' + m.slice(1) + '.zip'); type = 'application/zip'; }
    if (inClaude()) { if (!dl) dl = await g.claude.use('downloads'); if (!dl) throw new Error(g.L('this view cannot save files', '这个页面视图不支持下载')); await dl.save({ filename, data: data instanceof Uint8Array ? new Blob([data], { type }) : data }); return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  const store = { get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } } };

  /* Draw staff and numbered notation; returns highlight(t) with t in sixteenths. */
  function drawStaff(el, score) {
    const w = el.clientWidth, per = w < 560 ? 2 : w < 900 ? 3 : 4, { abc, map } = g.Score.toABC(score, { barsPerLine: per, noTitle: true });
    const vis = g.ABCJS.renderAbc(el, abc, { responsive: 'resize', staffwidth: Math.max(320, w - 40), paddingleft: 6, paddingright: 6, paddingtop: 4, paddingbottom: 6, add_classes: true, scale: w < 560 ? 0.8 : 0.95, format: { gchordfont: 'Georgia 13', tempofont: 'Georgia 13' } })[0];
    const seqs = map.map(() => []);
    for (const line of vis.lines) if (line.staff) { let v = 0; for (const st of line.staff) for (const vo of st.voices) { for (const it of vo) if (it.el_type === 'note') { seqs[v].push(it.abselem && it.abselem.elemset); } v++; } }
    const items = []; map.forEach((m, v) => m.forEach((e, i) => { const els = seqs[v] && seqs[v][i]; if (els) items.push({ t: e.t, d: e.d, els: els.filter(Boolean) }); }));
    const first = items.map(i => i.els[0]).filter(Boolean); return highlighter(items, first);
  }
  function drawJianpu(el, score) {
    const { svg, events } = g.Jianpu.render(score, Math.max(300, el.clientWidth)); el.innerHTML = svg;
    return highlighter(events.map(e => ({ t: e.t, d: e.d, els: [el.querySelector('#' + e.id)] })));
  }
  function highlighter(items) {
    let on = []; items.sort((a, b) => a.t - b.t);
    return t => { const now = t < 0 ? [] : items.filter(i => i.t <= t && t < i.t + i.d); for (const i of on) if (!now.includes(i)) i.els.forEach(e => e && e.classList.remove('now')); for (const i of now) if (!on.includes(i)) i.els.forEach(e => e && e.classList.add('now')); const fresh = now.find(i => !on.includes(i)); on = now; return fresh && fresh.els[0]; };
  }
  const fmt = s => { s = Math.max(0, Math.floor(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  g.Kit = { $, save, zip, store, drawStaff, drawJianpu, fmt };
})(globalThis);
