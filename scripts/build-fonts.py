"""
Gera vendor/fonts/Inter-{Regular,SemiBold,Bold}.ttf: subconjunto latino da fonte
Inter (SIL OFL 1.1) convertido de CFF para TrueType, formato aceito pelo jsPDF.

Uso (requer fontTools e a Inter instalada, ex.: pacote Debian fonts-inter):
    pip install fonttools
    python3 scripts/build-fonts.py [/usr/share/fonts/opentype/inter]
"""
import os
import sys

from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont, newTable

SRC = sys.argv[1] if len(sys.argv) > 1 else '/usr/share/fonts/opentype/inter'
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'vendor', 'fonts')
WEIGHTS = ['Regular', 'SemiBold', 'Bold']
UNICODES = (
    list(range(0x20, 0x7F))
    + list(range(0xA0, 0x100))
    + [0x2013, 0x2014, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2026, 0x20AC, 0x2122,
       0x2190, 0x2191, 0x2192, 0x2193, 0x2212, 0x2713, 0x2715, 0x25CF, 0x2605, 0x2606]
)


def otf_to_ttf(font):
    """Converte contornos cúbicos (CFF) em quadráticos (glyf)."""
    order = font.getGlyphOrder()
    font['loca'] = newTable('loca')
    font['glyf'] = glyf = newTable('glyf')
    glyf.glyphOrder = order
    glyf.glyphs = {}
    glyph_set = font.getGlyphSet()
    for name in order:
        pen = TTGlyphPen(glyph_set)
        glyph_set[name].draw(Cu2QuPen(pen, 1.0, reverse_direction=True))
        glyf[name] = pen.glyph()
    for tag in ('CFF ', 'VORG'):
        if tag in font:
            del font[tag]
    glyf.compile(font)
    font['maxp'] = maxp = newTable('maxp')
    maxp.tableVersion = 0x00010000
    for attr in ('maxZones', 'maxTwilightPoints', 'maxStorage', 'maxFunctionDefs',
                 'maxInstructionDefs', 'maxStackElements', 'maxSizeOfInstructions',
                 'maxComponentElements', 'maxComponentDepth'):
        setattr(maxp, attr, 0)
    maxp.maxZones = 1
    maxp.compile(font)
    post = font['post']
    post.formatType = 2.0
    post.extraNames = []
    post.mapping = {}
    post.glyphOrder = order
    font.sfntVersion = '\x00\x01\x00\x00'


def main():
    os.makedirs(OUT, exist_ok=True)
    for weight in WEIGHTS:
        font = TTFont(os.path.join(SRC, f'Inter-{weight}.otf'))
        opts = Options()
        opts.layout_features = ['kern', 'liga']
        opts.name_IDs = ['*']
        opts.notdef_outline = True
        sub = Subsetter(opts)
        sub.populate(unicodes=UNICODES)
        sub.subset(font)
        otf_to_ttf(font)
        dest = os.path.join(OUT, f'Inter-{weight}.ttf')
        font.save(dest)
        print(dest, os.path.getsize(dest), 'bytes')


if __name__ == '__main__':
    main()
