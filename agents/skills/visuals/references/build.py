"""Bundle a thin Duo HTML page with duo.css, optional repo design-system CSS, and base64-inlined local media."""
import argparse
import base64
import mimetypes
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

sys.dont_write_bytecode = True

kit = Path(__file__).resolve().parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("source", type=Path, help="HTML fragment/document, or approved Duo HTML for --frame")
parser.add_argument("assets", type=Path, nargs="*", help="Local PNG/JPG/WebP/MP4/WOFF2 media referenced by filename")
parser.add_argument("--out", type=Path, help="Output HTML path (defaults to <source>.bundled.html)")
parser.add_argument("--css", type=Path, help="Optional extra stylesheet scoped to .draw")
parser.add_argument("--ds", type=Path, help="Optional design-system entry stylesheet scoped to .draw")
parser.add_argument(
    "--frame",
    nargs=2,
    metavar=("SECTION", "CHOICE"),
    help="Extract one approved frame ([data-section=N] [data-choice=A|B|C|After|Only]) for handoff",
)
parser.add_argument("--step", type=int, help="Optional 1-based [data-step=S] to isolate inside --frame")
parser.add_argument("--viewport", type=int, help="Reviewed comparison width in CSS pixels for --frame extraction")
args = parser.parse_args()


def save(path: Path, html: str) -> None:
    try:
        with path.open("x", encoding="utf-8") as output:
            output.write(html)
    except FileExistsError:
        if path.read_text(encoding="utf-8") != html:
            parser.error(f"{path} already holds a different page. Choose a new --out path.")


def inline_system_css(entry: Path) -> str:
    web = entry.parent

    def load(name: str) -> str:
        text = (web / name).read_text(encoding="utf-8")
        return re.sub(
            r"@import ['\"]\./([a-z0-9-]+\.css)['\"];",
            lambda m: "" if m[1] == "fonts.css" else load(m[1]),
            text,
        )

    text = load(entry.name)
    keyframes = "".join(re.findall(r"@keyframes [\w-]+ \{(?:[^{}]|\{[^{}]*\})*\}", text))
    text = re.sub(r"@keyframes [\w-]+ \{(?:[^{}]|\{[^{}]*\})*\}", "", text)
    text = re.sub(r"(?::where\(:root\)|:root|html\[data-design='house'\])", ":scope", text)
    text = re.sub(
        r"(\d+(?:\.\d+)?)[dls]?v(h|w|min|max)\b",
        lambda m: f"calc({m[1]} * {'100%' if m[2] == 'w' else 'var(--h)'} / 100)",
        text,
    )
    return f"{keyframes}\n@scope (.draw) {{\n{text}\n}}\n"


TAG_RE = re.compile(
    r"<style\b[^>]*>.*?</style\s*>"
    r"|<[a-zA-Z][^\s>/]*(?:\s+[^\s=>/]+(?:\s*=\s*(?:\"[^\"]*\"|'[^']*'|[^\s>]+))?)*\s*/?>",
    re.DOTALL | re.IGNORECASE,
)


def replace_media_refs(html: str, name: str, uri: str) -> str:
    """Rewrite only real src/poster/href attributes and CSS url() inside <style> or style="", never text or other attributes."""
    escaped = re.escape(name)
    url_re = re.compile(rf"(url\(\s*)([\"']?){escaped}\2(\s*\))")
    attr_re = re.compile(rf"""(?<![\w-])(src|poster|href|style)(\s*=\s*)(\"[^\"]*\"|'[^']*')""", re.IGNORECASE)

    def css(text: str) -> str:
        return url_re.sub(lambda m: f"{m[1]}{m[2] or ''}{uri}{m[2] or ''}{m[3]}", text)

    def attr(m: re.Match) -> str:
        quote, value = m[3][0], m[3][1:-1]
        if m[1].lower() == "style":
            value = css(value)
        elif value == name:
            value = uri
        return f"{m[1]}{m[2]}{quote}{value}{quote}"

    def tag(m: re.Match) -> str:
        text = m[0]
        if text[:6].lower() == "<style":
            open_end = text.index(">") + 1
            close = text.lower().rindex("</style")
            return text[:open_end] + css(text[open_end:close]) + text[close:]
        return attr_re.sub(attr, text)

    return TAG_RE.sub(tag, html)


VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}


class Spans(HTMLParser):
    """Record [start, end) offsets of each element so frame checks stay inside the exact section and choice subtree."""

    def __init__(self, page: str) -> None:
        super().__init__(convert_charrefs=False)
        self.lines = [0]
        for line in page.splitlines(keepends=True):
            self.lines.append(self.lines[-1] + len(line))
        self.stack: list[tuple[str, dict, int]] = []
        self.elements: list[tuple[dict, int, int]] = []
        self.feed(page)
        self.close()

    def at(self) -> int:
        line, col = self.getpos()
        return self.lines[line - 1] + col

    def handle_starttag(self, tag, attrs):
        if tag in VOID:
            self.elements.append((dict(attrs), self.at(), self.at()))
        else:
            self.stack.append((tag, dict(attrs), self.at()))

    def handle_startendtag(self, tag, attrs):
        self.elements.append((dict(attrs), self.at(), self.at()))

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i][0] == tag:
                for _, attrs, start in self.stack[i:]:
                    self.elements.append((attrs, start, self.at()))
                del self.stack[i:]
                return

    def find(self, key: str, value: str, within: tuple[int, int] | None = None) -> tuple[int, int] | None:
        for attrs, start, end in sorted(self.elements, key=lambda e: e[1]):
            if attrs.get(key) == value and (within is None or within[0] < start < within[1]):
                return start, end
        return None


if args.frame:
    if args.source.suffix != ".html" or args.assets or args.out or args.css or args.ds:
        parser.error("Use --frame with the approved Duo HTML alone")
    if not args.viewport or args.viewport <= 0:
        parser.error("Pass --viewport with the reviewed comparison width")
    section, choice = args.frame
    if not re.fullmatch(r"[1-9][0-9]*", section):
        parser.error("Use a positive section number")
    if not re.fullmatch(r"[A-Z]|After|Only", choice):
        parser.error("Choose a variant letter, After or Only")
    if args.step is not None and args.step < 1:
        parser.error("--step starts at 1")
    page = args.source.read_text(encoding="utf-8")
    spans = Spans(page)
    sec_span = spans.find("data-section", section)
    if not sec_span:
        parser.error(f"Section data-section={section!r} not found in {args.source}")
    choice_span = spans.find("data-choice", choice, sec_span)
    if not choice_span:
        parser.error(f"Choice data-choice={choice!r} not found in section {section}")
    if args.step is not None and not spans.find("data-step", str(args.step), choice_span):
        parser.error(f"Step data-step={args.step!r} not found in section {section} choice {choice}")

    sec_html = page[sec_span[0] : sec_span[1]]
    cols = 3 if re.search(r"""\bclass=(["'])[^"']*\bcols-3\b""", sec_html) else 2
    min_col = 220 if cols == 3 else 260
    # Reviewed content width at --viewport: 16px body gutter, 2px grid padding per side, 12px gaps,
    # then the frame's 11px padding and 1px border per side that extraction strips.
    col_w = max(min_col, (args.viewport - 16 - 4 - (cols - 1) * 12) / cols)
    inner_w = int(col_w - 24)
    step_css = ""
    if args.step is not None:
        step_css = (
            f"[data-section='{section}'] [data-choice='{choice}'] [data-step] {{ display: none !important; }}\n"
            f"[data-section='{section}'] [data-choice='{choice}'] [data-step='{args.step}'] {{ display: flex !important; flex-direction: column; gap: 7px; }}\n"
        )
    isolate = (
        "\n<style>\n"
        "body > :not([data-section]), [data-section] { display: none !important; }\n"
        f"[data-section='{section}'] {{ display: block !important; padding: 0 !important; border: 0 !important; }}\n"
        f"[data-section='{section}'] > header {{ display: none !important; }}\n"
        f"[data-section='{section}'] .cols-2, [data-section='{section}'] .cols-3 {{ display: block !important; padding: 0 !important; overflow: visible !important; }}\n"
        f"[data-section='{section}'] [data-choice] {{ display: none !important; }}\n"
        f"[data-section='{section}'] [data-choice='{choice}'] {{ display: block !important; width: {inner_w}px !important; max-width: 100% !important; }}\n"
        f"[data-section='{section}'] [data-choice='{choice}'] > .cap {{ display: none !important; }}\n"
        f"[data-section='{section}'] [data-choice='{choice}'] > .frame {{ border: 0 !important; padding: 0 !important; background: transparent !important; opacity: 1 !important; }}\n"
        f"[data-section='{section}'] [data-choice='{choice}'] .step {{ display: none !important; }}\n"
        f"{step_css}"
        "[data-mark] { outline: none !important; }\n"
        "</style>\n"
    )
    if "</head>" not in page:
        parser.error("Expected an HTML page with </head>")
    suffix = f".{section}-{choice}" + (f"-s{args.step}" if args.step is not None else "") + f"-{args.viewport}.html"
    out = args.source.with_suffix(suffix)
    save(out, page.replace("</head>", f"{isolate}</head>", 1))
    print(out.resolve())
    sys.exit(0)

if args.viewport is not None or args.step is not None:
    parser.error("--viewport and --step require --frame")

source = args.source
if source.suffix != ".html":
    parser.error("Use an .html source file")
out = args.out or source.with_name(f"{source.stem}.bundled.html")
if out.suffix != ".html":
    parser.error("Output must be an .html file")

media: dict[str, str] = {}
fonts: list[str] = []
for path in args.assets:
    if path.suffix == ".html":
        parser.error(f"Pass the page as --out {path}, not as media")
    mime = mimetypes.guess_type(path.name)[0]
    if path.suffix == ".woff2":
        mime = "font/woff2"
    if path.name in media or not mime or not mime.startswith(("image/", "video/", "font/")):
        parser.error(f"Duplicate or unsupported media: {path.name}")
    uri = f"data:{mime};base64,{base64.b64encode(path.read_bytes()).decode('ascii')}"
    media[path.name] = uri
    if mime.startswith("font/"):
        family = path.stem.replace("-", " ")
        fonts.append(
            f'@font-face{{font-family:"{family}";src:url("{uri}") format("woff2");font-weight:100 900;font-display:swap;}}'
        )

css_parts = [(kit / "duo.css").read_text(encoding="utf-8")]
if fonts:
    css_parts.append("\n".join(fonts))

ds_entry = args.ds
if ds_entry is None:
    candidate = Path.cwd() / "packages/components/src/web/system.css"
    if candidate.exists():
        ds_entry = candidate
if ds_entry is not None:
    css_parts.append(inline_system_css(ds_entry))

if args.css:
    css_parts.append(f"\n@scope (.draw) {{\n{args.css.read_text(encoding='utf-8')}\n}}\n")

css = "\n".join(css_parts)
if "</style" in css.lower():
    parser.error("Escape closing </style> tags in CSS")

body = source.read_text(encoding="utf-8")
for name, uri in media.items():
    body = replace_media_refs(body, name, uri)

video_js = ""
if "<video" in body:
    video_js = (
        "<script>\n"
        "for (const btn of document.querySelectorAll('button.play[data-target]')) {\n"
        "  const v = document.getElementById(btn.dataset.target);\n"
        "  if (!v) continue;\n"
        "  const sync = () => { btn.dataset.playing = v.paused ? '0' : '1'; };\n"
        "  btn.addEventListener('click', () => (v.paused ? v.play() : v.pause()));\n"
        "  v.addEventListener('click', () => (v.paused ? v.play() : v.pause()));\n"
        "  v.addEventListener('play', sync); v.addEventListener('pause', sync); v.addEventListener('ended', sync);\n"
        "}\n"
        "</script>\n"
    )

if re.search(r"<!doctype\s+html|<html\b", body, re.IGNORECASE):
    if "<!-- duo:css -->" in body:
        html = body.replace("<!-- duo:css -->", f"<style>\n{css}\n</style>", 1)
    elif "</head>" in body:
        html = body.replace("</head>", f"<style>\n{css}\n</style>\n</head>", 1)
    else:
        parser.error("Full HTML document must contain </head> or <!-- duo:css -->")
    if video_js and "</body>" in html:
        html = html.replace("</body>", f"{video_js}</body>", 1)
else:
    html = (
        '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
        '<meta name="viewport" content="width=device-width,initial-scale=1">\n'
        f"<title>Duo</title>\n<style>\n{css}\n</style>\n</head>\n<body>\n"
        f"{body}\n{video_js}</body>\n</html>\n"
    )

save(out, html)
print(out.resolve())
