"""Which cutout goes in which picture. (view id, label, cutout, set, size[, focus])
The soaps are not here: they lie on satin, see soaps.py.
sets: plinth, stand, flat (from above), hang, detail (close-up; focus = part of the product in the middle)
Not here, because no photo was supplied: dusty-rose, redwood, wild-ruby. They need a photo first.
"""
bottle = lambda s=.84, f=.66, group='Bottles together', label='Label close-up': [
    ('front', 'Front', 'front', 'plinth', .70), ('detail', label, 'front', 'detail', s, f), ('back', 'Back label', 'back', 'stand', .80), ('group', group, 'group', 'stand', .66)]
jar = lambda: [('lid', 'Lid', 'lid', 'flat', .62), ('open', 'Open jar', 'open', 'stand', .62), ('stack', 'Jars together', 'stack', 'stand', .62)]

VIEWS = {
 'classic-red': [('open', 'Open jar', 'open', 'stand', .64), ('label', 'Label and lid', 'label', 'stand', .68), ('angle', 'Jars from above', 'angle', 'flat', .78)],
 'velvet-red': [('open', 'Open jar', 'open', 'stand', .64), ('stack', 'Label and lid', 'stack', 'stand', .72)],
 'bare-glow': [('open', 'Open jar', 'open', 'stand', .64), ('lid', 'Lid', 'lid', 'flat', .60), ('label', 'Back label', 'label', 'flat', .60), ('stack', 'Jars together', 'stack', 'stand', .64)],
 'beetroot-glow': [('open', 'Open jar', 'open', 'stand', .64), ('lid', 'Lid', 'lid', 'flat', .60), ('label', 'Back label', 'label', 'flat', .60), ('stack', 'Jars together', 'stack', 'stand', .64)],
 'vanilla-perfume': jar(), 'lavender-perfume': jar(),
 'coffee-perfume': jar() + [('pile', 'A pile of jars', 'pile', 'flat', .78)],
 'chembarathi-shampoo': bottle(.74, .60), 'shankupushpam-shampoo': [v for v in bottle(.74, .60) if v[0] != 'back'],
 'magic-hair-oil': bottle(.74, .62), 'rubia-ritual': [('front', 'Front', 'front', 'plinth', .72), ('detail', 'Label close-up', 'front', 'detail', .84, .55), ('group', 'Three bottles', 'group', 'stand', .66), ('four', 'Four bottles', 'four', 'stand', .62)],
 'lavender-shower-gel': bottle(.86, .67), 'strawberry-shower-gel': bottle(.86, .67), 'herbal-hand-wash': bottle(.86, .66), 'pearly-hand-wash': bottle(.80, .68),
 'dish-wash': bottle(.84, .66), 'fabric-softener': bottle(.74, .63), 'laundry-liquid': bottle(1.0, .67),
 'vine-wash': [('green', 'Green', 'green', 'hang', .74), ('amber', 'Amber', 'amber', 'hang', .68), ('dark', 'Dark', 'dark', 'flat', .74)],
}
MAIN = {'vanilla-perfume': 'stack', 'lavender-perfume': 'stack', 'coffee-perfume': 'stack'}
# The plain cutout used on the home page and in lists.
CUTOUT = {'vanilla-perfume': 'stack', 'lavender-perfume': 'stack', 'coffee-perfume': 'stack'}
HELD = {'held-red-oval': ['front', 'group'], 'held-white-oval': ['front', 'group'], 'held-speckled-square': ['front', 'group']}
BGX = {'bare-glow': '#EBDDB9', 'held-red-oval': '#EBCDBF', 'held-white-oval': '#DDE3DC', 'held-speckled-square': '#E3D9C6'}
