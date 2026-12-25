"""Shrinks the Devanagari Mukta fonts to the few characters the app really draws.

The app shows Marathi *digits* next to route numbers (for example 203 as ०२०३) and nothing else in Devanagari, so the
full 100 KB-per-weight fonts are almost entirely unused. This keeps digits, danda marks and joiners (about 2 KB each).
If the app ever shows real Marathi text, widen KEEP and the unicode-range in scripts/fetch-fonts.js, then rerun.

  pip install fonttools brotli
  node scripts/fetch-fonts.js && python scripts/subset-fonts.py
"""
import glob, os
from fontTools import subset

KEEP = "U+0020,U+00A0,U+0964-0965,U+0966-096F,U+200C-200D,U+25CC"
for path in sorted(glob.glob(os.path.join(os.path.dirname(__file__), "..", "fonts", "mukta-*-devanagari.woff2"))):
    before = os.path.getsize(path)
    opts = subset.Options(); opts.flavor = "woff2"; opts.layout_features = ["*"]; opts.notdef_outline = True
    font = subset.load_font(path, opts)
    s = subset.Subsetter(opts); s.populate(unicodes=subset.parse_unicodes(KEEP)); s.subset(font)
    subset.save_font(font, path, opts)
    print(f"{os.path.basename(path)}: {before:,} -> {os.path.getsize(path):,} bytes")
