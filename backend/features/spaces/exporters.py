"""File generation & export engine for Bodhi Spaces.

Generates real, downloadable, beautifully formatted files:
  - Interactive HTML (.html) with embedded MathJax 3 + Bodhi styling + light/dark toggle
  - PDF Document (.pdf) via PyMuPDF Story (crisp layout, headings, tables, lists)
  - Word Document (.docx) via python-docx (styled headings, bullets, tables, callouts)
  - Spreadsheet (.csv) UTF-8-BOM (Excel-ready for Hindi/Indic & English text)
  - Markdown (.md) with LaTeX math preserved
"""
from __future__ import annotations

import csv
import html
import io
import logging
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any, Optional

from markdown_it import MarkdownIt

logger = logging.getLogger("bodhi.exporters")

_md = MarkdownIt("commonmark", {"html": False, "breaks": True}).enable("table")


_LATEX_SYMBOL_MAP = [
    (r"\\mid\b", "|"),
    (r"\\,|\\;|\\:|\\!|\\quad|\\qquad", " "),
    (r"\\times\b", "×"),
    (r"\\cdot\b", "·"),
    (r"\\pm\b", "±"),
    (r"\\mp\b", "∓"),
    (r"\\div\b", "÷"),
    (r"\\leq\b|\\le\b", "≤"),
    (r"\\geq\b|\\ge\b", "≥"),
    (r"\\neq\b|\\ne\b", "≠"),
    (r"\\approx\b", "≈"),
    (r"\\equiv\b", "≡"),
    (r"\\propto\b", "∝"),
    (r"\\infty\b", "∞"),
    (r"\\to\b|\\rightarrow\b", "→"),
    (r"\\leftarrow\b", "←"),
    (r"\\Rightarrow\b", "⇒"),
    (r"\\Leftrightarrow\b", "⇔"),
    (r"\\partial\b", "∂"),
    (r"\\nabla\b", "∇"),
    (r"\\int\b", "∫"),
    (r"\\sum\b", "∑"),
    (r"\\pi\b", "π"),
    (r"\\theta\b", "θ"),
    (r"\\phi\b|\\varphi\b", "φ"),
    (r"\\alpha\b", "α"),
    (r"\\beta\b", "β"),
    (r"\\gamma\b", "γ"),
    (r"\\delta\b", "δ"),
    (r"\\Delta\b", "Δ"),
    (r"\\omega\b", "ω"),
    (r"\\Omega\b", "Ω"),
    (r"\\lambda\b", "λ"),
    (r"\\mu\b", "μ"),
    (r"\\sigma\b", "σ"),
    (r"\\rho\b", "ρ"),
    (r"\\epsilon\b|\\varepsilon\b", "ε"),
    (r"\\degree\b|\^\\circ", "°"),
]


def humanize_latex(expr: str) -> str:
    """Convert raw LaTeX snippets into crisp, readable Unicode text for PDF/DOCX exports."""
    s = (expr or "").strip()
    # Unwrap \text{...}, \mathrm{...}, \textbf{...}, \mathbf{...}
    for _ in range(3):
        s = re.sub(r"\\(?:text|mathrm|textrm|textbf|mathbf|mathit|operatorname)\{([^{}]*)\}", r"\1", s)
        s = re.sub(r"\\hat\{([^{}]+)\}", lambda m: m.group(1) + "\u0302", s)
        s = re.sub(r"\\vec\{([^{}]+)\}", lambda m: m.group(1) + "\u20d7", s)
        s = re.sub(r"\\dot\{([^{}]+)\}", lambda m: m.group(1) + "\u0307", s)
        s = re.sub(r"\\ddot\{([^{}]+)\}", lambda m: m.group(1) + "\u0308", s)
        s = re.sub(r"\\frac\{([^{}]+)\}\{([^{}]+)\}", r"(\1)/(\2)", s)
        s = re.sub(r"\\sqrt\{([^{}]+)\}", r"√(\1)", s)
    s = re.sub(r"\\left|\\right", "", s)
    for pat, repl in _LATEX_SYMBOL_MAP:
        s = re.sub(pat, repl, s)
    s = s.replace("{", "").replace("}", "")
    s = re.sub(r"\\([a-zA-Z]+)", r"\1", s)
    s = re.sub(r"[ \t]+", " ", s).strip()
    return s


def _clean_md_for_static_doc(md_text: str) -> str:
    """Replace $$...$$ and $...$ with clean humanized Unicode before PDF/DOCX rendering."""
    out = re.sub(r"\$\$([\s\S]*?)\$\$", lambda m: f"\n\n{humanize_latex(m.group(1))}\n\n", md_text or "")
    out = re.sub(r"\\\[([\s\S]*?)\\\]", lambda m: f"\n\n{humanize_latex(m.group(1))}\n\n", out)
    out = re.sub(r"\\\(([\s\S]*?)\\\)", lambda m: humanize_latex(m.group(1)), out)
    out = re.sub(r"(?<![\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\$)", lambda m: humanize_latex(m.group(1)), out)
    # Also catch stray unwrapped \text{...} / \mid accidentally emitted outside $...$
    if re.search(r"\\(?:text|mid|mathrm|frac|sqrt)\b", out):
        out = humanize_latex(out) if "\n" not in out else "\n".join(
            humanize_latex(ln) if re.search(r"\\(?:text|mid|mathrm|frac|sqrt)\b", ln) else ln
            for ln in out.splitlines()
        )
    return out


# ---------------------------------------------------------------------------
# Helpers: Protect LaTeX math while converting Markdown -> HTML
# ---------------------------------------------------------------------------
def markdown_to_html_with_math(md_text: str) -> str:
    tokens: list[str] = []

    def _stash(match: re.Match) -> str:
        idx = len(tokens)
        tokens.append(match.group(0))
        return f"@@BODHI_MATH_{idx}@@"

    safe = re.sub(r"\$\$[\s\S]*?\$\$", _stash, md_text or "")
    safe = re.sub(r"\\\[[\s\S]*?\\\]", _stash, safe)
    safe = re.sub(r"\\\([\s\S]*?\\\)", _stash, safe)
    safe = re.sub(r"(?<![\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\$)", _stash, safe)

    rendered = _md.render(safe)

    def _restore(match: re.Match) -> str:
        expr = tokens[int(match.group(1))]
        return html.escape(expr, quote=False)

    return re.sub(r"@@BODHI_MATH_(\d+)@@", _restore, rendered)


# ---------------------------------------------------------------------------
# 1. Interactive Self-Contained HTML Page (with MathJax 3 + Print + Theme!)
# ---------------------------------------------------------------------------
def build_html_document(title: str, subtitle: str, md_content: str, language: str = "en-IN") -> bytes:
    body_html = markdown_to_html_with_math(md_content)
    safe_title = html.escape(title)
    safe_sub = html.escape(subtitle)
    lang_attr = (language or "en-IN").split("-")[0]

    page = f"""<!DOCTYPE html>
<html lang="{lang_attr}" data-theme="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{safe_title} — Bodhi</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Hind:wght@400;500;600&family=Poppins:wght@500;600;700&family=Tiro+Devanagari+Hindi&display=swap" rel="stylesheet" />
  <script>
    window.MathJax = {{
      tex: {{
        inlineMath: [["$", "$"], ["\\\\(", "\\\\)"]],
        displayMath: [["$$", "$$"], ["\\\\[", "\\\\]"]],
        processEscapes: true
      }},
      options: {{ skipHtmlTags: ["script", "noscript", "style", "textarea", "pre", "code"] }},
      chtml: {{ scale: 1.04 }}
    }};
  </script>
  <script id="MathJax-script" async src="https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/tex-chtml.js" integrity="sha384-AHAnt9ZhGeHIrydA1Kp1L7FN+2UosbF7RQg6C+9Is/a7kDpQ1684C2iH2VWil6r4" crossorigin="anonymous"></script>
  <style>
    :root {{
      --bg: #0b0a0e; --card: #131218; --text: #f7f5f0; --muted: rgba(247,245,240,0.6);
      --accent: #f6b25e; --border: rgba(247,245,240,0.1); --math-bg: rgba(246,178,94,0.08);
    }}
    [data-theme="light"] {{
      --bg: #faf8f4; --card: #ffffff; --text: #18161a; --muted: #615b53;
      --accent: #c86428; --border: rgba(24,22,26,0.12); --math-bg: rgba(200,100,40,0.06);
    }}
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0; padding: 36px 20px 64px; background: var(--bg); color: var(--text);
      font-family: "Hind", "Noto Sans Devanagari", "Noto Sans Bengali", "Noto Sans Tamil", system-ui, sans-serif;
      font-size: 16px; line-height: 1.75; -webkit-font-smoothing: antialiased;
    }}
    .wrap {{ max-width: 820px; margin: 0 auto; }}
    .toolbar {{
      display: flex; justify-content: space-between; align-items: center; margin-bottom: 22px; gap: 12px;
    }}
    .brand {{
      font-family: "Poppins", sans-serif; font-size: 13px; font-weight: 600; color: var(--accent); letter-spacing: 0.02em;
    }}
    .brand span {{ font-family: "Tiro Devanagari Hindi", serif; font-weight: 400; margin-left: 6px; }}
    .actions {{ display: flex; gap: 8px; }}
    .btn {{
      background: var(--card); color: var(--text); border: 1px solid var(--border);
      border-radius: 999px; padding: 6px 14px; font-size: 12px; font-family: "Poppins", sans-serif; cursor: pointer;
    }}
    .card {{
      background: var(--card); border: 1px solid var(--border); border-radius: 20px;
      padding: 36px 42px; box-shadow: 0 20px 60px rgba(0,0,0,0.2);
    }}
    h1.doc-title {{
      font-family: "Poppins", "Hind", sans-serif; font-size: 30px; line-height: 1.25;
      margin: 0 0 8px; letter-spacing: -0.02em;
    }}
    .doc-sub {{ color: var(--muted); font-size: 15px; margin: 0 0 24px; padding-bottom: 18px; border-bottom: 1px solid var(--border); }}
    h2, h3, h4 {{ font-family: "Poppins", "Hind", sans-serif; margin: 26px 0 10px; line-height: 1.35; }}
    h2 {{ font-size: 21px; }}
    h3 {{ font-size: 17px; color: var(--accent); }}
    ul, ol {{ padding-left: 22px; }}
    li {{ margin-bottom: 6px; }}
    li::marker {{ color: var(--accent); }}
    blockquote {{
      border-left: 3px solid var(--accent); background: var(--math-bg);
      padding: 10px 16px; border-radius: 0 10px 10px 0; margin: 14px 0;
    }}
    table {{ width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 14px; }}
    th, td {{ border: 1px solid var(--border); padding: 9px 12px; text-align: left; }}
    th {{ background: var(--math-bg); color: var(--accent); font-family: "Poppins", sans-serif; }}
    code {{ background: var(--math-bg); padding: 1px 6px; border-radius: 5px; font-size: 0.9em; }}
    pre {{ background: rgba(0,0,0,0.3); padding: 14px; border-radius: 10px; overflow-x: auto; }}
    [data-theme="light"] pre {{ background: #f2efe9; }}
    mjx-container[display="true"] {{
      display: block !important; overflow-x: auto; padding: 14px 18px; margin: 14px 0 !important;
      background: var(--math-bg); border: 1px solid var(--border); border-radius: 12px; text-align: center;
    }}
    footer {{ text-align: center; margin-top: 26px; font-size: 12px; color: var(--muted); }}
    @page {{ size: A4; margin: 14mm 15mm; }}
    @media print {{
      body {{ background: #fff !important; color: #181512 !important; padding: 0 !important; }}
      .wrap {{ max-width: none !important; }}
      .toolbar, footer {{ display: none !important; }}
      .card {{ box-shadow: none !important; border: none !important; padding: 4px 2px !important; background: #fff !important; }}
      .doc-sub {{ color: #57534e !important; border-bottom-color: #e4ddd2 !important; }}
      .brand {{ color: #181512 !important; }}
      mjx-container[display="true"] {{
        background: transparent !important; border: none !important;
        padding: 4px 0 !important; margin: 8px 0 8px 12px !important;
        overflow: visible !important; overflow-x: visible !important;
        max-width: 100% !important; text-align: left !important;
        font-size: 92% !important;
        break-inside: avoid; page-break-inside: avoid;
      }}
      mjx-container {{ overflow: visible !important; max-width: 100% !important; }}
      mjx-math {{ white-space: normal !important; }}
      table, blockquote, pre {{ break-inside: avoid; page-break-inside: avoid; }}
      h2, h3, h4 {{ break-after: avoid; page-break-after: avoid; color: #b45309 !important; }}
      th {{ background: #fdf2e3 !important; color: #92400e !important; }}
    }}
  </style>
</head>
<body>
  <div class="wrap">
    <div class="toolbar">
      <div class="brand">Bodhi<span>बोधि</span></div>
      <div class="actions">
        <button class="btn" onclick="const r=document.documentElement;r.dataset.theme=r.dataset.theme==='dark'?'light':'dark'">Theme</button>
        <button class="btn" onclick="window.print()">Print / Save PDF</button>
      </div>
    </div>
    <article class="card">
      <h1 class="doc-title">{safe_title}</h1>
      <p class="doc-sub">{safe_sub}</p>
      {body_html}
    </article>
    <footer>Created with Bodhi · बोधि</footer>
  </div>
</body>
</html>"""
    return page.encode("utf-8")


# ---------------------------------------------------------------------------
# 2. PDF Document (.pdf) — REAL MathJax 3 vector PDF via headless Chrome/Edge
#    (with automatic PyMuPDF Story fallback if no browser binary is installed)
# ---------------------------------------------------------------------------
def _find_headless_browser() -> Optional[str]:
    candidates = [
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        shutil.which("google-chrome"),
        shutil.which("chromium"),
        shutil.which("chromium-browser"),
        shutil.which("msedge"),
    ]
    for path in candidates:
        if path and os.path.exists(path):
            return path
    return None


def render_html_to_pdf_bytes(html_bytes: bytes, timeout_sec: int = 35) -> Optional[bytes]:
    """Render MathJax-enabled HTML to a crisp A4 vector PDF using headless Chrome/Edge."""
    browser = _find_headless_browser()
    if not browser:
        return None
    try:
        with tempfile.TemporaryDirectory(prefix="bodhi_pdf_") as tmp:
            html_path = Path(tmp) / "doc.html"
            pdf_path = Path(tmp) / "out.pdf"
            html_path.write_bytes(html_bytes)
            file_url = html_path.resolve().as_uri()
            cmd = [
                browser,
                "--headless=new",
                "--disable-gpu",
                "--no-sandbox",
                "--disable-dev-shm-usage",
                "--no-pdf-header-footer",
                "--virtual-time-budget=9000",
                "--run-all-compositor-stages-before-draw",
                f"--print-to-pdf={pdf_path}",
                file_url,
            ]
            proc = subprocess.run(cmd, capture_output=True, timeout=timeout_sec)
            if pdf_path.exists() and pdf_path.stat().st_size > 1000:
                data = pdf_path.read_bytes()
                if data[:4] == b"%PDF":
                    return data
            logger.warning("Headless PDF returned rc=%s size=%s", proc.returncode, pdf_path.stat().st_size if pdf_path.exists() else 0)
    except Exception as exc:
        logger.warning("Headless MathJax PDF failed (%s); falling back to PyMuPDF.", exc)
    return None


def build_pdf_document(title: str, subtitle: str, md_content: str, language: str = "en-IN") -> bytes:
    # Primary: render exact MathJax 3 HTML -> publication-grade PDF via headless Chrome/Edge!
    try:
        mjx_html = build_html_document(title, subtitle, md_content, language=language)
        # Ensure print starts in light theme with clean paper colors
        mjx_pdf = render_html_to_pdf_bytes(mjx_html)
        if mjx_pdf:
            return mjx_pdf
    except Exception as exc:
        logger.warning("MathJax PDF wrapper warning (%s); using PyMuPDF fallback.", exc)

    import fitz

    # Fallback: clean Unicode PyMuPDF Story
    pretty_md = _clean_md_for_static_doc(md_content or "")
    body_html = _md.render(pretty_md)

    css = """
      body { font-family: sans-serif; font-size: 10.5pt; line-height: 1.5; color: #1a181d; }
      h1 { font-size: 20pt; color: #16141a; margin-bottom: 4pt; }
      .sub { font-size: 10pt; color: #666; margin-bottom: 14pt; border-bottom: 1pt solid #e2ddd5; padding-bottom: 8pt; }
      h2 { font-size: 14pt; color: #b45309; margin-top: 14pt; margin-bottom: 4pt; }
      h3 { font-size: 12pt; color: #b45309; margin-top: 12pt; margin-bottom: 3pt; }
      p { margin-top: 0; margin-bottom: 6pt; }
      ul, ol { margin-top: 2pt; margin-bottom: 8pt; }
      li { margin-bottom: 3pt; }
      table { width: 100%; border-collapse: collapse; margin: 10pt 0; font-size: 9.5pt; }
      th, td { border: 0.6pt solid #d4cec4; padding: 5pt 6pt; text-align: left; }
      th { background-color: #fdf2e3; color: #92400e; }
      code { font-family: monospace; background-color: #f6f2ea; padding: 1pt 3pt; font-size: 9.5pt; }
      pre { background-color: #f6f2ea; padding: 8pt; border: 0.5pt solid #e2ddd5; }
      blockquote { border-left: 2.5pt solid #d97706; padding-left: 8pt; color: #444; margin: 8pt 0; }
      .brand { font-size: 8.5pt; color: #b45309; letter-spacing: 0.04em; margin-bottom: 6pt; }
    """
    full_html = (
        f"<div>"
        f"<p class='brand'>BODHI</p>"
        f"<h1>{html.escape(title)}</h1>"
        f"<p class='sub'>{html.escape(subtitle)}</p>"
        f"{body_html}"
        f"</div>"
    )

    story = fitz.Story(html=full_html, user_css=css)
    buf = io.BytesIO()
    writer = fitz.DocumentWriter(buf)
    mediabox = fitz.paper_rect("a4")
    margin = 48
    where = mediabox + (margin, margin, -margin, -margin)

    more = 1
    while more:
        device = writer.begin_page(mediabox)
        more, _ = story.place(where)
        story.draw(device)
        writer.end_page()
    writer.close()
    return buf.getvalue()


# ---------------------------------------------------------------------------
# 3. Word Document (.docx) via python-docx
# ---------------------------------------------------------------------------
def build_docx_document(title: str, subtitle: str, md_content: str) -> bytes:
    from docx import Document
    from docx.shared import Pt, RGBColor

    doc = Document()
    h = doc.add_heading(title, level=0)
    for run in h.runs:
        run.font.color.rgb = RGBColor(0x18, 0x16, 0x1A)

    if subtitle:
        sub_p = doc.add_paragraph(subtitle)
        for run in sub_p.runs:
            run.italic = True
            run.font.color.rgb = RGBColor(0x61, 0x5B, 0x53)

    lines = _clean_md_for_static_doc(md_content or "").splitlines()
    table_buf: list[list[str]] = []

    def _flush_table() -> None:
        if not table_buf:
            return
        rows = [r for r in table_buf if not all(re.fullmatch(r":?-+:?", c.strip()) for c in r)]
        if rows:
            ncols = max(len(r) for r in rows)
            tbl = doc.add_table(rows=len(rows), cols=ncols)
            tbl.style = "Light Grid Accent 1"
            for ri, row in enumerate(rows):
                for ci in range(ncols):
                    cell_text = row[ci].strip() if ci < len(row) else ""
                    tbl.cell(ri, ci).text = re.sub(r"\*\*|\*|`|^\$|\$$", "", cell_text)
        table_buf.clear()

    def _add_formatted_runs(paragraph, raw: str) -> None:
        # Handle **bold** inline segments cleanly
        parts = re.split(r"(\*\*.*?\*\*)", raw)
        for part in parts:
            if not part:
                continue
            if part.startswith("**") and part.endswith("**"):
                r = paragraph.add_run(part[2:-2])
                r.bold = True
            else:
                r = paragraph.add_run(part.replace("`", ""))
            r.font.size = Pt(10.5)

    for raw in lines:
        line = raw.rstrip()
        if line.strip().startswith("|") and line.strip().endswith("|"):
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            table_buf.append(cells)
            continue
        _flush_table()

        s = line.strip()
        if not s:
            continue
        if s.startswith("### "):
            p = doc.add_heading(s[4:].strip(), level=2)
            for run in p.runs:
                run.font.color.rgb = RGBColor(0xB4, 0x53, 0x09)
        elif s.startswith("## "):
            doc.add_heading(s[3:].strip(), level=1)
        elif s.startswith("# "):
            doc.add_heading(s[2:].strip(), level=1)
        elif re.match(r"^[-*•]\s+", s):
            p = doc.add_paragraph(style="List Bullet")
            _add_formatted_runs(p, re.sub(r"^[-*•]\s+", "", s))
        elif re.match(r"^\d+[.)]\s+", s):
            p = doc.add_paragraph(style="List Number")
            _add_formatted_runs(p, re.sub(r"^\d+[.)]\s+", "", s))
        elif s.startswith("$$") and s.endswith("$$"):
            p = doc.add_paragraph()
            r = p.add_run(s.strip("$ "))
            r.italic = True
            r.font.size = Pt(11)
        else:
            p = doc.add_paragraph()
            _add_formatted_runs(p, s)

    _flush_table()
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


# ---------------------------------------------------------------------------
# 4. CSV Spreadsheet (.csv) UTF-8-BOM (Excel opens Indic scripts perfectly!)
# ---------------------------------------------------------------------------
def build_csv_document(headers: list[str], rows: list[list[Any]]) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf)
    if headers:
        writer.writerow([str(h) for h in headers])
    for row in rows:
        writer.writerow([str(c) for c in row])
    # UTF-8 BOM guarantees Excel renders Hindi, Bengali, Tamil, etc. cleanly!
    return ("\ufeff" + buf.getvalue()).encode("utf-8")


# ---------------------------------------------------------------------------
# 5. Markdown (.md)
# ---------------------------------------------------------------------------
def build_md_document(title: str, subtitle: str, md_content: str) -> bytes:
    text = f"# {title}\n\n*{subtitle}*\n\n---\n\n{md_content.strip()}\n"
    return text.encode("utf-8")
