#!/usr/bin/env python3
"""Assemble the standalone HTML game from template + vendored three + game.js."""
import re, subprocess, sys, pathlib

ROOT = pathlib.Path(__file__).parent
OUT = ROOT / "rx7-drift-garage.html"

template = (ROOT / "template.html").read_text()
three = (ROOT / "three.module.min.js").read_text()
game = (ROOT / "game.js").read_text()

# Parse the trailing `export{X as Canonical, Y as Z, ...}` mapping so we can
# re-expose canonical names (WebGLRenderer, Scene, ...) as local bindings.
i = three.rfind("export{")
if i == -1:
    sys.exit("FATAL: no export block found in three.module.min.js")
tail = three[i:]
if not tail.rstrip().endswith(";"):
    sys.exit("FATAL: export block does not end with ';'")
body = tail[len("export{"):tail.rfind("}")]

pairs = []
for entry in body.split(","):
    entry = entry.strip()
    if not entry:
        continue
    m = re.fullmatch(r"([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)", entry)
    if m:
        pairs.append((m.group(1), m.group(2)))
    elif re.fullmatch(r"[A-Za-z_$][\w$]*", entry):
        pairs.append((entry, entry))
    else:
        sys.exit(f"FATAL: unparsable export entry: {entry!r}")
if len(pairs) < 300:
    sys.exit(f"FATAL: implausibly few exports parsed ({len(pairs)})")

shim = (
    "const {" + ",".join(c for _, c in pairs) + "} = {" +
    ",".join(f"{c}:{n}" for n, c in pairs) + "};"
)
three_stripped = three[:i]

# The shim MUST live at module top level (outside the game IIFE): inside the
# IIFE, the shim's reads of three's *internal* names (e.g. `H`) would resolve
# to the game's own same-named consts declared later in the IIFE -> TDZ error.
game_full = shim + "\n" + game
if "(() => {" not in game:
    sys.exit("FATAL: game.js IIFE opening not found")

for marker in ("/*@@THREE@@*/", "/*@@GAME@@*/"):
    if marker not in template:
        sys.exit(f"FATAL: marker {marker} missing")
html = template.replace("/*@@THREE@@*/", three_stripped, 1).replace("/*@@GAME@@*/", game_full, 1)
OUT.write_text(html)

# sanity: every canonical name the shim binds must appear at most once as a key
canon = [c for _, c in pairs]
if len(canon) != len(set(canon)):
    sys.exit("FATAL: duplicate canonical export names")

check = subprocess.run(
    ["node", "--input-type=module", "--check"],
    input=three_stripped + game_full, capture_output=True, text=True,
)
size_kb = OUT.stat().st_size / 1024
print(f"built {OUT} ({size_kb:.0f} KB), {len(pairs)} exports aliased")
if check.returncode != 0:
    print("SYNTAX CHECK FAILED:\n" + check.stderr[:4000])
    sys.exit(1)
print("syntax check: OK")
