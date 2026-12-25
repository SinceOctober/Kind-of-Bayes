# The model 模型

A piece is one draw from a posterior. 一首曲子是后验的一次抽样。

## Unknowns 未知量

| Symbol | Meaning | Prior |
|---|---|---|
| θ (12) | colour, density, syncopation, motif repetition, leap size, chord adherence, register, register span, swing, laid-back timing, rubato, tempo | Normal around the weighted mean of the chosen styles, on the scale in `js/theory.js` |
| τ, ν (one per bar) | latent tension and brightness 潜在的张力与明暗 | Gaussian process with an RBF kernel and a gentle default arch |
| chords | 32 functional chords on a tree that follows AABA | softmax transition table, blended log-linearly across styles |
| rhythm | 30 half-bar cells (22 whole-bar cells in 3/4) | noisy copies of the opening bar |
| melody | pitch chain with memory of the last note and the last kind of move | log-linear potentials, normalised exactly |

## Data 数据

1. **Your curve 你画的曲线**: `y_b ~ Normal(τ_b, σ_y)` for the bars you drew. Bars left blank are missing data. The slider “这条曲线我有几成把握” sets `σ_y`.
2. **Virtual evidence 虚拟证据**: harmony and rhythm must express the curve, `τ_b | chord ~ Normal(T(chord), σ_H)` and likewise for brightness and rhythmic activity.
3. **Motif 动机**: your notes are observed. Their likelihood under each chord enters the chord tree, so the motif is harmonised by inference and also informs leap size, register and chord adherence.
4. **Locked chords 锁住的和弦** and **cadences 终止式** are evidence on chord nodes.

## Computation 计算

`p(θ, τ, ν | data) ∝ p(θ) p(τ) p(ν) p(y | τ, ν) · Z_chords(θ, τ, ν) · Z_rhythm(θ, τ)`

`Z_chords` and `Z_rhythm` are exact sums over every chord sequence and every rhythm, by upward message passing on trees. The gradient uses Fisher's identity: the derivative of a log marginal is the expected derivative of the log joint, which the downward pass supplies. NUTS samples (θ, τ, ν). Then the chords and cells are drawn backward from their exact conditional, and the melody is drawn from its own normalised chain, which integrates to one and so never enters the NUTS target.

## Decisions worth knowing 几个值得知道的取舍

- **σ_H is set, not inferred. 听话程度是给定的，不是推断的。** Virtual evidence cannot reveal its own scale. In an early version it was a parameter and collapsed to zero, 4.5 prior standard deviations out, which made the harmony chase the curve exactly.
- **Style proportions are fixed by you. 风格配比由你定。** Letting NUTS move them gave a bimodal posterior (R-hat 8.7 on one 32-bar blend) that overruled the user.
- **Some knobs have no data. 有些旋钮没有数据。** Swing, laid-back timing, rubato and tempo keep their prior. The page says so.
- **The curves are preconditioned.** Coordinates are whitened with an approximate posterior covariance. It is a linear change of variables, and cut leapfrog steps from about 32 to 8 per draw.
- The tension and brightness numbers for chords, and all style weights, are hand-set judgements, not estimates from data.

## Learning a prior from music you like 用你喜欢的音乐学 prior

A MIDI file is reduced to counts and averages: chord moves and rhythm cells update Dirichlet priors (worth 5 moves and 16 cells of the base style); tempo, swing, register, leap size and seventh-chord use update Normal priors. Pressing “多来点这样的” treats a generated piece as one more observation. The notes are discarded; only hashes of 8-note fragments are kept, for the resemblance check. Files on a quantised grid work best, since free-tempo recordings blur the rhythm counts.

## Resemblance check 相似度检查

Runs of notes that share intervals and rhythm shape with one of 12,393 public-domain tunes are scored by how surprising they are, in bits. From 30 bits the discrete layers are redrawn, up to 20 times; if it still matches, the page says so. The library is a Bloom filter with about 1% false positives per fragment. Works in copyright are **not** in it, so it cannot rule out a resemblance to them.
