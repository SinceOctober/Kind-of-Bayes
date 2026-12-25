# User guide

**English** | [简体中文](GUIDE.zh-CN.md)

[Open the app](https://sinceoctober.github.io/Kind-of-Bayes/). It opens in English, or in Chinese if that is your browser's language. Switch at the top right.

## Your first piece

1. When the page opens it samples four takes by itself. Press **Play**.
2. Draw a new line on the board with a mouse or finger.
3. Choose one to three styles and set their proportions.
4. Press **Sample 4**. It usually takes a few seconds.

## Draw a feeling

| Control | What it does |
|---|---|
| **Tension** | High bars get tenser chords, more notes and a higher tune |
| **Light and shade** | High is bright and leans to major; low is dark and leans to minor |
| **Eraser** | Turns bars into missing data, which the prior fills in |
| **Arch, Rise, Ebb …** | Ready-made curves to start from |
| **About this curve I am …** | How exactly your line is trusted |
| **The music follows it …** | How strictly harmony and rhythm must express the line |

After sampling, the band shows the posterior's 80% interval and the white dots show what the chosen take really does. With the keyboard, arrow keys choose and move a bar and Delete clears it.

## Shape the prior

- **Styles:** click to add or remove. Three at most.
- **Knobs:** in "What the prior looks like", drag a slider to move the centre of that prior. Grey is the prior, coral the posterior. "No data reaches it" means that only you can change that knob.
- **Your MIDI files:** drop them into "Feed it some MIDI". The program keeps counts and averages plus an unreadable fingerprint, and discards the notes. Files on a steady grid work best.
- **More like this:** counts the current take as one more observation of your taste.

## Give it data

- **Motif:** click squares to write one bar. The opening keeps it note for note.
- **Locked chords:** click any chord, then sample again.

## Listen, read, save

Press space to play or pause. **Piano only** mutes bass and drums. Switch between staff and jianpu. **Everything (zip)** holds WAV, MIDI, MusicXML, ABC and both score images. **Save** keeps a take in this browser only.

## If something goes wrong

| Problem | Try |
|---|---|
| No sound | Press Play once more, and check that the tab and phone are not muted |
| "The chains do not fully agree" | Sample again, or loosen "The music follows it" |
| Slow on a phone | Use 8 or 16 bars |
| A MIDI file is refused | It must be a standard `.mid` file with at least 16 notes |

## Deploy

### GitHub Pages (recommended)

The page is static, so Pages serves it free of charge and it never sleeps.

1. In the repository open **Settings → Pages**. Under **Build and deployment**, set **Source** to **GitHub Actions**. This is needed once, and only the owner can do it.
2. Open **Actions → test and deploy → Run workflow**, or push any commit.
3. After a minute or two the site is at `https://sinceoctober.github.io/Kind-of-Bayes/`. Add `?lang=zh` for Chinese.

If you skip step 1, the workflow passes its tests and shows a warning that the site is not deployed yet.

### Streamlit Community Cloud

1. Sign in at [share.streamlit.io](https://share.streamlit.io) with GitHub and choose **Create app**.
2. Pick this repository, branch `main`, main file `streamlit_app.py`, then **Deploy**.

Streamlit only delivers the page; the work still happens in the browser. Free apps go to sleep when nobody visits, and the first visitor then has to wake them, so Pages is the better public link.
