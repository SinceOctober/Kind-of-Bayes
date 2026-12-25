"""Build js/library.js: a Bloom filter of melodic fingerprints from the public-domain part of the music21 corpus.

A fingerprint is 7 successive (interval, longer/same/shorter) pairs. Only hashes are stored; no melody can be read back.
Run: python tools/build_fingerprints.py            (needs: pip install music21)
"""
import base64, json, math, signal, sys, time, warnings
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
warnings.filterwarnings("ignore")
N = 7
KEEP = ("bach", "mozart", "beethoven", "haydn", "schumann_robert", "schumann_clara", "chopin", "schubert", "handel", "corelli", "verdi",
        "weber", "essenFolksong", "oneills1850", "airdsAirs", "miscFolk", "joplin", "cpebach", "liliuokalani", "ryansMammoth")

def fnv(vals):
    h = 2166136261
    for v in vals:
        h = ((h ^ (v & 255)) * 16777619) & 0xFFFFFFFF
    return h

def pairs(notes):
    iv = [max(-24, min(24, b[0] - a[0])) for a, b in zip(notes, notes[1:])]
    rh = [1 if abs(b[1] - a[1]) < 1e-3 * max(a[1], b[1]) + 1e-9 else (2 if b[1] > a[1] else 0) for a, b in zip(notes, notes[1:])]
    return [(x + 24) * 3 + r for x, r in zip(iv, rh)]

def grams(notes):
    """notes: list of (midi, duration). Must match Guard.grams in js/guard.js."""
    iv = [max(-24, min(24, b[0] - a[0])) for a, b in zip(notes, notes[1:])]
    rh = [1 if abs(b[1] - a[1]) < 1e-3 * max(a[1], b[1]) + 1e-9 else (2 if b[1] > a[1] else 0) for a, b in zip(notes, notes[1:])]
    for i in range(len(iv) - N + 1):
        w = iv[i:i + N]
        if len(set(w)) < 4:       # scales, trills and repeated notes belong to nobody
            continue
        yield fnv([(x + 24) * 3 + r for x, r in zip(w, rh[i:i + N])])

def melodies(path):
    from music21 import converter, stream, note, chord
    out = []
    signal.signal(signal.SIGALRM, lambda *a: (_ for _ in ()).throw(TimeoutError()))
    signal.alarm(25)          # a few full orchestral scores take minutes; skip them
    try:
        s = converter.parse(path)
        for sc in (s.scores if isinstance(s, stream.Opus) else [s]):
            for p in list(sc.parts)[:1] or [sc]:
                cur, line = None, []
                for n in p.flatten().notes:
                    if n.duration.isGrace: continue
                    m = max(q.midi for q in n.pitches) if isinstance(n, (note.Note, chord.Chord)) and n.pitches else None
                    if m is None: continue
                    if getattr(n, "tie", None) and n.tie.type in ("stop", "continue") and line:
                        line[-1] = (line[-1][0], line[-1][1] + float(n.quarterLength)); continue
                    line.append((m, float(n.quarterLength)))
                out.append(line)
    except Exception:
        pass
    finally:
        signal.alarm(0)
    return len(out), list({h for l in out for h in grams(l)}), Counter(x for l in out for x in pairs(l))

if __name__ == "__main__":
    from music21 import corpus
    paths = [str(p) for p in corpus.getCorePaths() if str(p).split("corpus/")[-1].split("/")[0] in KEEP]
    if "--quick" in sys.argv: paths = [p for p in paths if "ryansMammoth" not in p]
    t0, seen, tunes, freq = time.time(), set(), 0, Counter()
    with ProcessPoolExecutor() as ex:
        for i, (n, hs, fr) in enumerate(ex.map(melodies, paths, chunksize=4)):
            tunes += n; seen.update(hs); freq.update(fr)
            if i % 100 == 99: print(i + 1, "/", len(paths), tunes, "tunes", len(seen), "hashes", round(time.time() - t0), "s", flush=True)
    tot = sum(freq.values()) + 0.5 * 147            # surprise, in bits, of each (interval, rhythm) step in ordinary melodies
    cost = [round(-math.log2((freq[x] + 0.5) / tot), 1) for x in range(147)]
    k, m = 7, max(8, int(len(seen) * 9.6) // 8 * 8)
    bits = bytearray(m // 8)
    for h in seen:
        h2 = (h * 2654435761 & 0xFFFFFFFF) | 1
        for j in range(k):
            b = (h + j * h2) % m; bits[b >> 3] |= 1 << (b & 7)
    out = Path(__file__).resolve().parent.parent / "js" / "library.js"
    out.write_text("/* Bloom filter of melodic fingerprints from public-domain works in the music21 corpus. Built by tools/build_fingerprints.py. */\n"
                   f'globalThis.MELODY_LIBRARY={{tunes:{tunes},hashes:{len(seen)},k:{k},m:{m},cost:{json.dumps(cost)},bits:"{base64.b64encode(bits).decode()}"}};\n')
    print("done", tunes, "tunes", len(seen), "hashes", out.stat().st_size, "bytes")
