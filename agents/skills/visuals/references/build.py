"""Build one self-contained Duo page from trusted local panels and media."""
import argparse
import base64
import json
import mimetypes
import os
import re
from pathlib import Path
import sys

sys.dont_write_bytecode = True
from numbering import allocation

kit = Path(__file__).resolve().parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("source", type=Path, help="Panels in JS, with optional sibling CSS")
parser.add_argument("assets", type=Path, nargs="*", help="Local media referenced by basename")
parser.add_argument("--out", type=Path, help="Defaults to the source with .html extension")
parser.add_argument("--issue", required=True, help="Reuse a key when refining the same panels")
parser.add_argument("--count", type=int, help="Optional check on the number of panels")
parser.add_argument("--previous", type=int, default=0)
parser.add_argument("--session", default=os.environ.get("T3CODE_THREAD_ID"))
args = parser.parse_args()
if not args.session or not args.issue.strip() or args.previous < 0:
    parser.error("Provide a session, issue and non-negative previous number")
source = args.source
out = args.out or source.with_suffix(".html")
if source.suffix != ".js" or out.suffix != ".html":
    parser.error("Use a .js source and .html output")

files = {}
for path in args.assets:
    mime = mimetypes.guess_type(path.name)[0]
    if path.name in files or not mime or not mime.startswith(("image/", "video/")):
        parser.error(f"Duplicate or unsupported media name: {path.name}")
    files[path.name] = f"data:{mime};base64,{base64.b64encode(path.read_bytes()).decode('ascii')}"

css = (kit / "ui.css").read_text()
custom = source.with_suffix(".css")
if custom.exists():
    # The mock's own styles reach nothing outside a crop.
    css += "\n@scope (.draw) {\n" + custom.read_text() + "}\n"
panels = source.read_text()
count = len(re.findall(r"^\s*panel\s*\(", panels, re.MULTILINE))
if not count or args.count not in (None, count):
    parser.error(f"Found {count} panels. Start each panel(...) call on its own line")
if "</style" in css.lower() or "</script" in panels.lower():
    parser.error("Escape closing HTML tags in the source")
first = allocation(args.session, args.issue, count, args.previous)
script = "\n".join([
    f"const FIRST={first},COUNT={count},files={json.dumps(files)};",
    (kit / "engine.js").read_text(),
    "{", panels, "}",
    "if(cursor!==COUNT) throw Error('Incorrect section count')"
])
out.write_text(
    '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
    '<meta name="viewport" content="width=device-width,initial-scale=1">\n<title>Duo</title>\n'
    f"<style>\n{css}</style>\n</head>\n<body>\n<script>\n{script}\n</script>\n</body>\n</html>\n"
)
print(f"{out.resolve()}  {first}–{first + count - 1}")
