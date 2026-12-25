# Kind of Bayes

[English](README.md) | **简体中文**

画一条情绪曲线，挑几位作曲家当先验，从后验里抽一首曲子。

**[打开网页应用](https://sinceoctober.github.io/Kind-of-Bayes/?lang=zh)** | [使用说明书](docs/GUIDE.zh-CN.md) | [模型说明](docs/MODEL.zh-CN.md) | 姊妹项目：[NUTcracker 胡桃夹子](https://github.com/SinceOctober/NUTcracker/blob/main/README.zh-CN.md)

全部在浏览器里运行：从零写的 NUTS 采样器，和声、节奏、旋律的结构化模型，采样钢琴，五线谱和简谱。没有服务器，也没有神经网络。

## 它能做什么

- **曲线是数据。** 在小节上画张力和明暗，没画的小节按缺失数据处理。
- **作曲家是先验。** 14 种风格最多混三种，从 Armstrong、Coltrane 到巴赫、德彪西、坂本龙一。写进去的是通用习惯的权重，没有任何人的旋律。
- **你的口味也是先验。** 喂几首 MIDI，或者点“多来点这样的”。
- **每首曲子都是后验的一次抽样。** 一次给四首，12 个音乐旋钮的先验和后验都画给你看。
- **喜欢就留下。** 可以保存 WAV、MIDI、MusicXML 和谱面图片。

## 在自己电脑上运行

```bash
python3 -m http.server 8000          # 然后打开 http://localhost:8000
```

```bash
pip install -r requirements.txt      # 或者用 Streamlit
streamlit run streamlit_app.py
```

```bash
node cli/compose.js --style davis:0.7,debussy:0.3 --curve 0.1,_,_,0.9,0.4 --out out/
```

想部署自己的一份，看说明书里的[部署](docs/GUIDE.zh-CN.md#部署)。

## 推断对不对

| 检查 | 结果 |
|---|---|
| 梯度与有限差分对照 | 相对误差低于 1e-7 |
| 精确求和、反向采样与暴力枚举对照 | 一致 |
| 用 JAX 重写同一个后验 | 对数密度只差一个常数，误差 1.6e-13 |
| 与 NumPyro 的 NUTS 对照，44 个未知量 | 最大 z 值 2.87，标准差之比 0.96 到 1.05 |
| 14 种风格共 168 首 | 小节全部完整，都收在主和弦上 |

`npm test` 运行 JavaScript 部分的检查，与 NumPyro 的对照在 `python/verify.py`。

## 局限

- 相似度检查只覆盖 12,393 首公版旋律和你上传的文件，不含版权期内的作品，公开发表前请自己再听一遍。
- 风格权重是手工设的，听感是“有点像”，不是模仿。
- 曲式只有 AA′ 和 AABA，8 到 32 小节，4/4 或 3/4。

## 致谢

代码采用 [MIT](LICENSE) 许可证。钢琴采样来自 Alexander Holm 的 Salamander Grand Piano V3（CC BY 3.0，已降采样）。五线谱由 [abcjs](https://www.abcjs.net)（MIT）绘制。指纹库由 [music21](https://github.com/cuthbertLab/music21) 语料生成。文中提到的作曲家与本项目无关。
