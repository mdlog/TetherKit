"""Build the TetherKit README logo: the app's existing mark (tether-deck/public/favicon.svg)
plus the word "TetherKit" set in Inter Display Bold and converted to outlines, so it renders the
same everywhere (GitHub serves README images without web fonts).

usage: make_logo.py OUT_DIR  (needs `pip install uharfbuzz fonttools` and Inter Display on the machine)
"""
import sys
import uharfbuzz as hb
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

FONT = '/usr/share/fonts/opentype/inter/InterDisplay-Bold.otf'
OUT = sys.argv[1]

# The mark, as in tether-deck/public/favicon.svg (64 x 64), drawn at 2x.
MARK = '''<g transform="scale(2)">
    <rect width="64" height="64" rx="14" fill="#0b0f17"/>
    <rect x="22" y="10" width="20" height="36" rx="5" fill="none" stroke="#5ce1e6" stroke-width="4"/>
    <path d="M32 46 C32 56 46 54 52 58" fill="none" stroke="#5ce1e6" stroke-width="4" stroke-linecap="round"/>
    <circle cx="32" cy="22" r="4" fill="#ff4d6d"/>
  </g>'''

font = TTFont(FONT)
upem = font['head'].unitsPerEm
cap = font['OS/2'].sCapHeight
glyphs = font.getGlyphSet()
order = font.getGlyphOrder()

blob = hb.Blob.from_file_path(FONT)
face = hb.Face(blob)
hbfont = hb.Font(face)

CAP_PX = 58.0
scale = CAP_PX / cap
BASELINE = 64 + CAP_PX / 2
X0 = 128 + 30


def outline(text: str, x_start: float) -> tuple[str, float]:
    buf = hb.Buffer()
    buf.add_str(text)
    buf.guess_segment_properties()
    hb.shape(hbfont, buf, {'kern': True, 'liga': True})
    pen = SVGPathPen(glyphs)
    x = 0.0
    for info, pos in zip(buf.glyph_infos, buf.glyph_positions):
        name = order[info.codepoint]
        tpen = TransformPen(pen, (scale, 0, 0, -scale, x_start + (x + pos.x_offset) * scale, BASELINE))
        glyphs[name].draw(tpen)
        x += pos.x_advance
    return pen.getCommands(), x_start + x * scale


def shaped_width(text: str) -> float:
    buf = hb.Buffer()
    buf.add_str(text)
    buf.guess_segment_properties()
    hb.shape(hbfont, buf, {'kern': True})
    return sum(p.x_advance for p in buf.glyph_positions)


# Shape the whole word once so the kerning across "r|K" is kept, then split the colours.
full_w = shaped_width('TetherKit')
tether_w = shaped_width('Tether')
kern_rk = full_w - tether_w - shaped_width('Kit')
d_tether, _ = outline('Tether', X0)
d_kit, end = outline('Kit', X0 + (tether_w + kern_rk) * scale)
width = round(end + 6)

VARIANTS = {
    # file name: (word colour, accent colour)
    'tetherkit-logo-light.svg': ('#0b0f17', '#0a8c94'),  # for light backgrounds
    'tetherkit-logo-dark.svg': ('#e8ecf3', '#5ce1e6'),   # for dark backgrounds
}
EDGE = '<rect x="0.5" y="0.5" width="127" height="127" rx="28" fill="none" stroke="#ffffff" stroke-opacity="0.16" stroke-width="1"/>'
for name, (word, accent) in VARIANTS.items():
    # On a dark page the tile's own dark fill disappears; a faint edge keeps its shape.
    edge = EDGE if 'dark' in name else ''
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} 128" width="{width}" height="128" role="img" aria-label="TetherKit">
  <title>TetherKit</title>
  {MARK}
  {edge}
  <path fill="{word}" d="{d_tether}"/>
  <path fill="{accent}" d="{d_kit}"/>
</svg>
'''
    open(f'{OUT}/{name}', 'w').write(svg)
    print(name, width, len(svg))
