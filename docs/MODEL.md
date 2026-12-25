# The model

**English** | [简体中文](MODEL.zh-CN.md)

A piece is one draw from a posterior.

## Unknowns

| Unknown | Prior |
|---|---|
| θ: 12 musical knobs (colour, density, syncopation, motif repetition, leap size, chord adherence, register, rise with tension, swing, laid-back timing, rubato, tempo) | Normal around the weighted mean of the chosen styles |
| τ, ν: hidden tension and brightness, one value per bar | Gaussian process with an RBF kernel and a gentle default arch |
| Chords: 32 functional chords | Softmax transition table on a tree that follows the form |
| Rhythm: 30 half-bar cells, or 22 whole-bar cells in 3/4 | Noisy copies of the opening bar |
| Melody | Pitch chain that remembers the last note and the last kind of move |

## Data

1. **Your curve:** `y_b ~ Normal(τ_b, σ_y)` for the bars you drew.
2. **Virtual evidence:** harmony and rhythm must express the curve, `τ_b | chord ~ Normal(T(chord), σ_H)`, and likewise for brightness and rhythmic activity.
3. **Motif:** your notes are observed. Their likelihood under each chord enters the chord tree.
4. **Locked chords and cadences:** evidence on chord nodes.

## Computation

`p(θ, τ, ν | data) ∝ p(θ) p(τ) p(ν) p(y | τ, ν) · Z_chords(θ, τ, ν) · Z_rhythm(θ, τ)`

Each `Z` is an exact sum over all sequences, by message passing on a tree. By Fisher's identity its gradient is an expectation that the downward pass supplies. NUTS samples (θ, τ, ν). Chords and rhythms are then drawn backward from their exact conditional. The melody comes from its own normalised chain, which integrates to one and so never enters the NUTS target.

## Decisions worth knowing

- **σ_H is set, not inferred.** Virtual evidence cannot reveal its own scale. As a free parameter it collapsed towards zero and made the harmony chase the curve exactly.
- **You fix the style proportions.** Letting NUTS move them split the posterior into two modes and overruled the user.
- **Some knobs have no data.** Swing, laid-back timing, rubato and tempo keep their prior, and the page says so.
- **The curves are preconditioned** by a linear change of variables, which cut leapfrog steps from about 32 to 8 per draw.
- Chord tension, chord brightness and all style weights are hand-set judgements, not estimates.

## Learning a prior from MIDI

Chord moves and rhythm cells update Dirichlet priors, worth 5 moves and 16 cells of the base style. Tempo, swing, register, leap size and use of seventh chords update Normal priors.

## Resemblance check

Runs of notes that share intervals and rhythm shape with one of 12,393 public-domain tunes are scored in bits by how surprising they are. From 30 bits the piece is redrawn, up to 20 times. If it still matches, the page says so. The library is a Bloom filter, so no melody can be read back from it.
