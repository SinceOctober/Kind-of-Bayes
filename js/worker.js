/* worker.js: runs one NUTS chain per message. */
importScripts('nuts.js', 'theory.js', 'model.js', 'score.js', 'compose.js', 'guard.js', 'engine.js');
onmessage = e => { const { id, spec, k, seed } = e.data; try { const r = Engine.chain(spec, k, seed, (a, b) => postMessage({ id, k, p: a / b })); postMessage({ id, k, done: r }); } catch (err) { postMessage({ id, k, error: String(err && err.message || err) }); } };
