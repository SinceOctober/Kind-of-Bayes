# Kind of Bayes

**English** | [简体中文](README.zh-CN.md)

Draw a curve of feeling, choose composers as your prior, and sample a piece of music from the posterior.

**[Open the app](https://sinceoctober.github.io/Kind-of-Bayes/)** | [User guide](docs/GUIDE.md) | [The model](docs/MODEL.md) | Related project: [NUTcracker](https://github.com/SinceOctober/NUTcracker)

Everything runs in your browser: a No-U-Turn Sampler written from scratch, a structured model of harmony, rhythm and melody, a sampled piano, staff notation and jianpu (numbered notation). There is no server and no neural network.

## What it does

- **Your curve is data.** Draw tension and brightness over the bars. Bars you leave blank are missing data.
- **Composers are priors.** Blend up to three of 14 styles, from Armstrong and Coltrane to Bach, Debussy and Sakamoto. They are weights on general habits; no one's melody is stored.
- **Your taste is a prior too.** Drop in MIDI files, or press "More like this".
- **Every take is a posterior draw.** You get four, with prior and posterior shown for each of 12 musical knobs.
- **Keep what you like.** Save WAV, MIDI, MusicXML and score images.

## Run it yourself

```bash
python3 -m http.server 8000          # then open http://localhost:8000
```

```bash
pip install -r requirements.txt      # or as a Streamlit app
streamlit run streamlit_app.py
```

```bash
node cli/compose.js --style davis:0.7,debussy:0.3 --curve 0.1,_,_,0.9,0.4 --out out/
```

To put your own copy online, see [Deploy](docs/GUIDE.md#deploy) in the guide.

## Is the inference right?

| Check | Result |
|---|---|
| Gradient against finite differences | relative error below 1e-7 |
| Exact sums and backward sampling against brute force | match |
| Same posterior rewritten in JAX | log densities differ only by a constant, to 1.6e-13 |
| Against NumPyro's NUTS, 44 unknowns | largest z-score 2.87, sd ratios 0.96 to 1.05 |
| 168 pieces in 14 styles | every bar full, every ending on the home chord |

`npm test` runs the JavaScript checks. The NumPyro comparison is in `python/verify.py`.

## Limits

- The resemblance check covers 12,393 public-domain tunes and files you add. Works in copyright are not in it, so listen again before you publish anything.
- Style weights are set by hand. Expect a family resemblance, not an imitation.
- Forms are AA′ and AABA, 8 to 32 bars, in 4/4 or 3/4.

## Credits

Code: [MIT](LICENSE). Piano: Salamander Grand Piano V3 by Alexander Holm, CC BY 3.0, downsampled. Staff notation: [abcjs](https://www.abcjs.net), MIT. Fingerprints built from the [music21](https://github.com/cuthbertLab/music21) corpus. The composers named here have no connection with this project.
