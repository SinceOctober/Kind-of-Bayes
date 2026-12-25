"""Kind of Bayes on Streamlit.

The app itself is the static page in index.html, which does all its work in the reader's browser. This file packs the page
and its scripts into one HTML string and shows it full screen. Add ?lang=zh to the address for Chinese.

    pip install -r requirements.txt && streamlit run streamlit_app.py
"""
import re
from pathlib import Path

import streamlit as st

ROOT = Path(__file__).resolve().parent


@st.cache_resource
def build(lang: str) -> str:
    page = (ROOT / "index.html").read_text(encoding="utf-8")

    def inline(match: re.Match) -> str:
        src = match.group(1)
        code = (ROOT / src).read_text(encoding="utf-8").replace("</script", "<\\/script")
        return f'<script data-src="{src}">{code}</script>'

    page = re.sub(r'<script src="(js/[^"]+)"(?: async)?></script>', inline, page)
    return page.replace('<html lang="en">', f'<html lang="en" data-lang="{lang}">', 1) if lang else page


st.set_page_config(page_title="Kind of Bayes", page_icon=":material/music_note:", layout="wide")
st.html(
    "<style>header[data-testid=stHeader],footer{display:none}"
    ".stMainBlockContainer,.block-container{padding:0!important;max-width:none!important}"
    "[data-testid=stVerticalBlock]{gap:0!important}"
    "iframe{display:block;width:100%;height:100vh!important;border:0}</style>"
)
lang = st.query_params.get("lang", "")
html = build(lang if lang in ("en", "zh") else "")
if hasattr(st, "iframe"):
    st.iframe(html, height=900)
else:                                   # Streamlit before st.iframe
    import streamlit.components.v1 as components

    components.html(html, height=900, scrolling=True)
