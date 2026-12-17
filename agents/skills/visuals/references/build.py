"""Build one self-contained Duo page from trusted local panels and media."""
import argparse
import base64
import json
import mimetypes
import re
from pathlib import Path
import sys

sys.dont_write_bytecode = True

kit = Path(__file__).resolve().parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("source", type=Path, help="Panels in JS, or the approved Duo HTML for --frame")
parser.add_argument("assets", type=Path, nargs="*", help="Local media referenced by basename")
parser.add_argument("--out", type=Path, help="Output page, defaulting to .html or .SECTION-CHOICE-STEP-WIDTH.html")
parser.add_argument("--frame", nargs=3, metavar=("SECTION", "CHOICE", "STEP"),
                    help="Isolate one approved still by section, letter/After/Only and one-based step")
parser.add_argument("--viewport", type=int, help="Width of the approved comparison in CSS pixels")
parser.add_argument("--first", type=int, default=1, help="Number of the first section: one past the highest number already in the thread")
args = parser.parse_args()
source = args.source


def save(path, html):
    # A revision must never change the page behind an earlier approval.
    try:
        with path.open("x") as output:
            output.write(html)
    except FileExistsError:
        if path.read_text() != html:
            parser.error(f"{path} already holds a different page. Choose a new --out path.")


if args.frame:
    if source.suffix != ".html" or args.assets or args.out or args.first != 1:
        parser.error("Use --frame with the approved Duo HTML alone")
    if not args.viewport or args.viewport <= 0:
        parser.error("Pass --viewport with the approved comparison width")
    number, choice, step = args.frame
    if not re.fullmatch(r"[1-9][0-9]*", number) or not re.fullmatch(r"[1-9][0-9]*", step):
        parser.error("Use positive section and step numbers")
    if not re.fullmatch(r"[A-Z]|After|Only", choice):
        parser.error("Choose a variant letter, After or Only")
    page = source.read_text()
    marker = "\nconst FRAME=null; // viewport\n"
    if page.count(marker) != 1:
        parser.error("Expected an original Duo page with frame support")
    frame = {"section": int(number), "choice": choice, "step": int(step), "viewport": args.viewport}
    out = source.with_suffix("." + "-".join(args.frame) + f"-{args.viewport}.html")
    save(out, page.replace(marker, f"\nconst FRAME={json.dumps(frame)};\n"))
    print(out.resolve())
    sys.exit()

if args.viewport is not None:
    parser.error("--viewport requires --frame")
if args.first < 1:
    parser.error("--first starts at 1")
out = args.out or source.with_suffix(".html")
if source.suffix != ".js" or out.suffix != ".html":
    parser.error("Use a .js source and .html output")

files = {}
for path in args.assets:
    if path.suffix == ".html":
        parser.error(f"Pass the page as --out {path}, not as media")
    mime = mimetypes.guess_type(path.name)[0]
    if path.name in files or not mime or not mime.startswith(("image/", "video/", "font/")):
        parser.error(f"Duplicate or unsupported media name: {path.name}")
    files[path.name] = f"data:{mime};base64,{base64.b64encode(path.read_bytes()).decode('ascii')}"

def system_css():
    """The web design system's own sheets, scoped to the mocks so a mock composes the real primitives (`ui-*` classes) on the real tokens."""
    web = kit.parents[3] / "packages/components/src/web"

    def inline(name):
        text = (web / name).read_text()
        # Fonts arrive as media named after their family; every other import is inlined in order.
        return re.sub(r"@import '\./([a-z-]+\.css)';", lambda found: "" if found[1] == "fonts.css" else inline(found[1]), text)

    text = inline("system.css")
    # Keyframes stay global; the page root of the app is the mock's root.
    keyframes = "".join(re.findall(r"@keyframes [\w-]+ \{(?:[^{}]|\{[^{}]*\})*\}", text))
    text = re.sub(r"@keyframes [\w-]+ \{(?:[^{}]|\{[^{}]*\})*\}", "", text)
    text = re.sub(r"(?::where\(:root\)|:root|html\[data-design='house'\])", ":scope", text)
    # A mock's viewport is its frame, so a sheet's viewport units, such as a menu's 40dvh, measure the frame's height cap and the drawn width instead; the preview refuses the page's own viewport units.
    text = re.sub(
        r"(\d+(?:\.\d+)?)[dls]?v(h|w|min|max)\b",
        lambda found: f"calc({found[1]} * {'100%' if found[2] == 'w' else 'var(--h)'} / 100)",
        text,
    )
    if re.search(r"\d[dls]?v(?:h|w|min|max)\b", text):
        raise SystemExit("A design-system sheet still uses a viewport unit")
    return keyframes + "\n@scope (.draw) {\n" + text + "}\n"


css = (kit / "ui.css").read_text() + system_css()
custom = source.with_suffix(".css")
if custom.exists():
    # The mock's own styles reach nothing outside a crop.
    css += "\n@scope (.draw) {\n" + custom.read_text() + "}\n"
panels = source.read_text()
count = len(re.findall(r"^\s*panel\s*\(", panels, re.MULTILINE))
if not count:
    parser.error(f"Found {count} panels. Start each panel(...) call on its own line")
if "</style" in css.lower() or "</script" in panels.lower():
    parser.error("Escape closing HTML tags in the source")
first = args.first
script = "\n".join([
    f"const FIRST={first},COUNT={count},files={json.dumps(files)};",
    "const FRAME=null; // viewport",
    (kit / "engine.js").read_text(),
    "{", panels, "}",
    "if(cursor!==COUNT) throw Error('Incorrect section count')"
])
save(out,
    '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
    '<meta name="viewport" content="width=device-width,initial-scale=1">\n<title>Duo</title>\n'
    f"<style>\n{css}</style>\n</head>\n<body>\n<script>\n{script}\n</script>\n</body>\n</html>\n"
)
print(f"{out.resolve()}  {first}–{first + count - 1}")
