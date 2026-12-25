# Kind of Bayes

**Draw a feeling. Choose your priors. Sample a song.** 画一条情绪曲线，挑几位作曲家当先验，从后验里抽一首曲子。

![The composing desk](docs/desk.jpg)

Everything runs in the browser: a No-U-Turn Sampler written from scratch, a structured model of harmony, rhythm and melody, a sampled piano, staff notation and 简谱. Nothing to install, no server, no neural network, no training data.

全部在浏览器里运行：从零写的 NUTS、和声节奏旋律的结构化模型、采样钢琴、五线谱和简谱。不用安装，没有服务器，没有神经网络，也没有训练数据。

## Start 开始

```bash
python3 -m http.server 8000     # then open http://localhost:8000
```

Opening `index.html` directly also works; sampling then runs without workers and the page pauses while it does.

Command line 命令行：

```bash
node cli/compose.js --list
node cli/compose.js --style davis:0.7,debussy:0.3 --curve 0.1,_,_,0.9,0.4 --bars 16 --out out/
```

`_` means “no opinion”: those bars are missing data. 下划线表示“没想法”，这些小节按缺失数据处理。

## Three questions 三个问题

**What is the prior, concretely? 先验具体是什么？** Twelve knobs with distributions you can see and drag (swing, density, leap size, tempo …), a chord transition table and a rhythm table. 十二个看得见、拖得动的分布，加一张和弦转移表和一张节奏表。

**Can I put music I love into the prior? 能把喜欢的音乐放进先验吗？** Four ways: blend up to three styles; drop in MIDI files; press “多来点这样的” on a take; drag the knobs. 四种办法：混合风格、喂 MIDI、给喜欢的曲子点“多来点这样的”、直接拖旋钮。

**How do I draw a feeling? 情绪曲线怎么画？** One line for tension, one for brightness, with a finger or a mouse. Draw only the part you care about, and say how sure you are. 一条张力，一条明暗。只画你在意的那一段，再告诉它你有几成把握。

![A sampled score](docs/score.jpg)

## Styles 风格

Armstrong, Holiday, Ellington, Parker, Davis, Coltrane; Bach, Mozart, Chopin, Schumann, Rachmaninoff, Debussy; 久石让, 坂本龙一. Names point to general features (harmonic motion, rhythmic habits, texture). No melody by anyone is stored in the code. All weights are hand-set and live in `js/theory.js`.

## Is the inference right? 推断对不对？

| Check | Result |
|---|---|
| Gradient against finite differences | relative error below 1e-7 |
| Tree sums, marginals and backward sampling against brute force | match |
| Same posterior rewritten in JAX | log densities differ by a constant to 1.6e-13 |
| Posterior against NumPyro's NUTS, 44 unknowns | largest z-score 2.87; sd ratios 0.96 to 1.05 |
| 168 pieces, 14 styles × 2 metres × 2 modes | every bar full, every ending on the tonic |
| MusicXML in music21 and Verovio, 56 files | all valid |

```bash
npm test
node tools/export_model.js > /tmp/model.json && python python/verify.py /tmp/model.json
```

The model is described in [docs/MODEL.md](docs/MODEL.md).

## Limits 局限

- The resemblance check covers 12,393 public-domain tunes and files you add. It lowers the risk of a clash and cannot exclude one. This is not legal advice.
- Forms are AA′ and AABA, 8 to 32 bars, in 4/4 or 3/4. Triplets are heard as swing but not written.
- Style is a set of hand-set tendencies. Expect a family resemblance, not an imitation.

## Files 文件

`js/theory.js` styles and vocabularies · `js/model.js` posterior and gradient · `js/nuts.js` sampler · `js/compose.js` melody, texture, performance · `js/learn.js` priors from MIDI · `js/guard.js` resemblance · `js/score.js`, `js/jianpu.js` notation and export · `js/audio.js` sound · `js/app.js` page

## Credits 致谢

Code: MIT. Piano: Salamander Grand Piano V3 by Alexander Holm, CC BY 3.0, downsampled. Staff notation: [abcjs](https://www.abcjs.net), MIT. Fingerprints: built from the [music21](https://github.com/cuthbertLab/music21) corpus. The composers named here have no connection with this project.
