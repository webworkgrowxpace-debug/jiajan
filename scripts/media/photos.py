"""Every supplied photo, grouped by the product it shows. W = WhatsApp folder, D = Drive folder, numbered by file name."""
def keys(text):
    out = []
    for part in text.split():
        letter, _, span = part[0], None, part[1:]
        a, _, b = span.partition('-')
        out += [f'{letter}{n:02d}' for n in range(int(a), int(b or a) + 1)]
    return out

PHOTOS = {slug: keys(text) for slug, text in {
    'classic-red': 'W48-49 W56 W76 W80-82',
    'velvet-red': 'W60 W62 W78-79',  # W60 and W62 are one jar, closed and open, in front of lip balm jars. Neither open jar has its shade printed: told apart by the old pictures, see media/ASSETS.md
    'bare-glow': 'W45-47 W51 W74 W77',
    'beetroot-glow': 'W55 W57-59',
    'vanilla-perfume': 'W50 W53 W61 W64 W67',
    'lavender-perfume': 'W54 W63 W65 W68',
    'coffee-perfume': 'W52 W66 W69-73 W75',
    'chembarathi-shampoo': 'W04-05 W09 D62-64',
    'shankupushpam-shampoo': 'W03 D68',
    'magic-hair-oil': 'W07-08 W11',
    'rubia-ritual': 'W01-02 W06 D65-67',
    'lavender-shower-gel': 'D01-05',
    'strawberry-shower-gel': 'D14-21',
    'herbal-hand-wash': 'D22-28',
    'pearly-hand-wash': 'D06-13',
    'dish-wash': 'D29-32',
    'fabric-softener': 'D33-36',
    'laundry-liquid': 'D37-40',
    'shankupushpam': 'D41-45',
    'charcoal': 'W15 W19-21 W26 D49-52',
    'vine-wash': 'D53-55',
    'sandal-multani': 'D56-61',
    'aloe-goat-milk': 'W10 W12 W14',
    'coffee-honey': 'W22-24',
    'redsandal-almond': 'W25 W27-28 W30',
    'neem-kasthurimanjal': 'W29 W31-35',
    'baby-care': 'W36-37',
    'held-red-oval': 'W13 W16-18',
    'held-white-oval': 'D46-48',
    'held-speckled-square': 'W38-44',
}.items()}
