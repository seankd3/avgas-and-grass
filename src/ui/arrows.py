# Draws arrows.woff2: the arrows IBM Plex's Latin files leave out, all from one hand, so that every
# button name matches on every computer. Run: python3 src/ui/arrows.py (needs fonttools and brotli)
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

mid, half, stem, reach, wing = 345, 300, 37, 215, 195  # sat on the middle of Plex's capitals
right = [(-half, stem), (reach - 28, stem), (half - 48 - wing, wing - 6), (half - wing, wing + 42), (half, 0),
         (half - wing, -wing - 42), (half - 48 - wing, -wing + 6), (reach - 28, -stem), (-half, -stem)]
head = [(-190, 240), (215, 0), (-190, -240)]
turns = {'right': lambda x, y: (x, y), 'left': lambda x, y: (-x, -y), 'up': lambda x, y: (-y, x), 'down': lambda x, y: (y, -x)}
shapes = {'.notdef': (right, 'right'), **{d: (right, d) for d in turns}, 'more': (head, 'right'), 'less': (head, 'left')}


def glyph(points, turn):
    pen = TTGlyphPen(None)
    for i, p in enumerate(points):
        x, y = turns[turn](*p)
        (pen.lineTo if i else pen.moveTo)((350 + x, mid + y))
    pen.closePath()
    return pen.glyph()


font = FontBuilder(1000, isTTF=True)
font.setupGlyphOrder(list(shapes))
font.setupCharacterMap({0x2190: 'left', 0x2191: 'up', 0x2192: 'right', 0x2193: 'down', 0x25B6: 'more', 0x25C0: 'less'})
font.setupGlyf({name: glyph(*shape) for name, shape in shapes.items()})
font.setupHorizontalMetrics({name: (700, font.font['glyf'][name].xMin) for name in shapes})
font.setupHorizontalHeader(ascent=1025, descent=-275)
font.setupNameTable({'familyName': 'Bush Arrows', 'styleName': 'Regular'})
font.setupOS2(sTypoAscender=1025, sTypoDescender=-275, usWinAscent=1025, usWinDescent=275)
font.setupPost()
font.font.flavor = 'woff2'
font.save(__file__.replace('.py', '.woff2'))
