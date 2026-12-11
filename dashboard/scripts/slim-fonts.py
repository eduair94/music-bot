"""
Rebuild the site's three self-hosted fonts in src/app/fonts/ from the Google
Fonts "latin" files in scripts/fonts-src/.

    python -I scripts/slim-fonts.py        (needs: pip install fonttools brotli)

Each font is cut to the characters and weights the site uses: Latin-1 plus
common punctuation, the weight range below, and only the layout features that
show up in our text (JetBrains Mono's coding ligatures alone were ~25 KB).
Lighthouse's mobile simulation counts every byte requested before the first
paint, and these three files were 111 KB of it; slimmed they are ~73 KB.

When a page starts using a weight outside a range, or a character outside
UNICODES, widen it here and rerun. Characters outside the subset still show,
in the fallback font. All three fonts are SIL Open Font License 1.1.
"""

import os

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(ROOT, "fonts-src")
OUT = os.path.join(ROOT, "..", "src", "app", "fonts")

# ASCII, Latin-1, OE/oe, dotless i, a few spacing accents, general punctuation (dashes, quotes,
# bullet, ellipsis, thin spaces, guillemets), euro, trademark, arrows, minus, division slash.
UNICODES = (
    list(range(0x20, 0x7F))
    + list(range(0xA0, 0x100))
    + [0x131, 0x152, 0x153, 0x2C6, 0x2DA, 0x2DC]
    + list(range(0x2000, 0x2070))
    + [0x20AC, 0x2122, 0x2190, 0x2191, 0x2192, 0x2193, 0x2212, 0x2215, 0xFEFF, 0xFFFD]
)

FONTS = [
    # source, output, variation axes the site uses (range or pinned value), layout features to keep
    ("bricolage-grotesque-latin.woff2", "bricolage-grotesque.woff2", {"wght": (600, 700)}, ["kern", "ccmp", "locl", "pnum", "tnum"]),
    ("instrument-sans-latin.woff2", "instrument-sans.woff2", {"wght": (400, 700)}, ["kern", "ccmp", "locl", "liga", "pnum", "tnum"]),
    ("jetbrains-mono-latin.woff2", "jetbrains-mono.woff2", {"wght": (400, 700)}, ["kern", "ccmp", "locl"]),
    # The public site's festival-bill voice (DESIGN.md): Anybody condensed caps for names, titles
    # and times, Public Sans for everything read. Anybody's width is PINNED at 74: with a wdth
    # range the advances follow the default instance, so the metric-matched fallback (and, in
    # Chrome, layout) measured text far wider than it printed and the headline overflowed.
    ("anybody-latin.woff2", "anybody.woff2", {"wght": (700, 800), "wdth": 74}, ["kern", "ccmp", "locl", "tnum"]),
    ("public-sans-latin.woff2", "public-sans.woff2", {"wght": (400, 700)}, ["kern", "ccmp", "locl", "liga", "tnum"]),
]

for source, output, axes, features in FONTS:
    font = TTFont(os.path.join(SRC, source))
    font.flavor = None
    options = subset.Options()
    options.layout_features = features
    options.hinting = False
    options.desubroutinize = True
    options.name_IDs = ["*"]
    options.notdef_outline = True
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=UNICODES)
    subsetter.subset(font)
    # Subset first: instancing a full font trips over glyph names the subsetter later drops.
    font = instancer.instantiateVariableFont(font, axes)
    font.flavor = "woff2"
    path = os.path.join(OUT, output)
    font.save(path)
    print(f"{output}: {os.path.getsize(os.path.join(SRC, source))} -> {os.path.getsize(path)} bytes")
