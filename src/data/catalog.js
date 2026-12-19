// Every price, weight and claim here is printed on a JiaJan label, tag or poster.
// A price that is not printed is null, and the shop shows "Ask the price".

import MEDIA from './media.json' with { type: 'json' }

export const HOUSE = {
  brand: 'JiaJan',
  motto: 'Nature in Home',
  phoneDisplay: '75588 88422',
  phoneHref: '+917558888422',
  whatsappNumber: '917558888422',
  addressLines: ['Thottungal House, Chelamattom', 'Okkal P.O., Perumbavoor 683550'],
}

// cloth: the colour of satin each range lies on.
export const RANGES = [
  { id: 'lips', name: 'Lips & cheeks', text: 'Tints and balms in 8 g glass jars', cloth: '#8A2231' },
  { id: 'soap', name: 'Soaps', text: 'Handmade bars, wrapped and tagged', cloth: '#5E3523' },
  { id: 'hair', name: 'Hair', text: 'Herbal shampoos and hair oil', cloth: '#3E5A32' },
  { id: 'bath', name: 'Face & bath', text: 'Face wash and shower gels', cloth: '#57459A' },
  { id: 'perfume', name: 'Solid perfume', text: 'Pocket-sized fragrance balms', cloth: '#8F6238' },
  { id: 'home', name: 'Hands & home', text: 'Hand wash, dishes and laundry', cloth: '#2A5D70' },
]

const OUTSIDE = 'For external use only. Keep away from eyes.'
const PATCH = 'For external use only. Natural product, so colour and aroma may vary. Do a patch test before first use.'

const product = ({ slug, claims = [], plants = [], details, ...rest }) => ({
  slug,
  ...rest,
  claims,
  plants,
  details: details.filter(([, text]) => text),
  // Pictures come from the media build: scripts/media, see media/ASSETS.md.
  media: MEDIA[slug],
})

const one = (sku, weight, price) => [{ sku, weight, price }]

function tint({ slug, name, tagline, price, color, howTo, plants }) {
  return product({
    slug,
    kind: 'tint',
    range: 'lips',
    name,
    type: 'Lip & Cheek Tint',
    tagline,
    color,
    plants,
    variants: one(`tint-${slug}`, '8 g', price),
    claims: ['100% Natural', 'Moisturizing', 'Lip-safe'],
    details: [
      ['How to use', howTo || 'Apply evenly on lips or cheeks for a soft, tinted shine. Suitable for daily use.'],
      ['Storage', 'Store in a cool, dry place away from sunlight.'],
      ['Shelf life', '6 – 8 months'],
      ['Jar', 'Square glass jar with a gold lid'],
    ],
  })
}

function balm({ slug, name, type, tagline, color, claims, howTo, plants, madeFor }) {
  return product({
    slug,
    kind: 'balm',
    range: 'lips',
    name,
    type,
    tagline,
    color,
    plants,
    variants: one(`balm-${slug}`, '8 g', 150),
    claims,
    details: [
      ['How to use', howTo],
      ['Made for', madeFor],
      ['Storage', 'Store in a cool, dry place away from sunlight.'],
      ['Shelf life', '6 – 8 months'],
      ['Jar', 'Square glass jar with a gold lid'],
    ],
  })
}

function perfume({ slug, scent, notes, color, plants }) {
  return product({
    slug,
    kind: 'perfume',
    range: 'perfume',
    name: `${scent} Solid Perfume`,
    short: scent,
    type: 'Solid Perfume',
    tagline: `${notes.join('. ')}.`,
    about: 'A pocket-sized fragrance balm crafted to leave your skin delicately scented. Carry your favourite fragrance wherever you go.',
    color,
    plants,
    variants: one(`perfume-${scent.toLowerCase()}`, '8 g', 100),
    claims: notes,
    details: [
      ['How to use', 'Gently apply a small amount to pulse points, such as the wrists and behind the ears.'],
      ['Ingredients', 'Beeswax, jojoba oil, fractionated coconut oil, shea butter, vitamin E, essential oil.'],
      ['Caution', 'For external use only. Avoid contact with eyes and broken or irritated skin. Stop using it if irritation occurs. Keep out of reach of children.'],
      ['Storage', 'Store in a cool, dry place away from direct sunlight and excessive heat.'],
      ['Best before', '12 months'],
    ],
  })
}

function soap({ slug, name, type = 'Herbal Bar', tagline, about, color, claims, goodFor, plants, variants, details }) {
  return product({
    slug,
    kind: 'soap',
    range: 'soap',
    name,
    type,
    tagline,
    about,
    color,
    claims,
    plants,
    variants: variants || one(`soap-${slug}`, '100 g', 90),
    details: details || [
      ['Skin type', 'Gentle for all skin types'],
      ['Good for', goodFor],
      ['Made', 'Handmade at home'],
    ],
  })
}

const TAGGED = ['100% Herbal', 'Chemical-free', 'Handcrafted']
const HANDMADE = [['Made', 'Handmade at home']]
const BATH_BAR = [['About', 'Purifying herbal bath bar, handcrafted with natural ingredients.']]

function showerGel({ slug, name, tagline, price, color, plants }) {
  return product({
    slug,
    kind: 'bath',
    range: 'bath',
    name,
    type: 'Shower Gel',
    tagline,
    about: 'A refreshing shower gel formulated with aloe vera, vitamin E and vegetable glycerin. Its cleansing formula helps leave your skin feeling clean, soft and refreshed.',
    color,
    plants,
    variants: one(`bath-${slug}`, '250 ml', price),
    claims: tagline.split('. ').map((word) => word.replace('.', '')),
    details: [
      ['How to use', 'Apply a small amount to wet skin using your hands, a washcloth or a loofah. Gently massage to create a lather and rinse thoroughly with water.'],
      ['Ingredients', 'Shower gel base, aqua (DM water), aloe vera, vegetable glycerin, vitamin E and essential oil.'],
      ['Storage', 'Store in a cool place away from direct sunlight. Keep the bottle tightly closed.'],
      ['Best before', '12 months'],
    ],
  })
}

// Off the site until there is a photo. Take a name out of this list to sell it again.
const WAITING = ['dusty-rose', 'redwood', 'wild-ruby']

const EVERYTHING = [
  tint({ slug: 'classic-red', name: 'Classic Red', tagline: 'Bold. Timeless. Effortless.', price: 200, color: '#B0121F', howTo: 'Apply directly to lips or dab on cheeks and blend for a deeper colour.' }),
  tint({ slug: 'velvet-red', name: 'Velvet Red', tagline: 'Natural tint. Healthy glow. Everyday you.', price: 200, color: '#900308' }),
  tint({ slug: 'dusty-rose', name: 'Dusty Rose', tagline: 'Naturally soft. Effortlessly elegant.', price: null, color: '#A75654' }),
  tint({ slug: 'redwood', name: 'Redwood', tagline: 'Naturally you, beautifully tinted.', price: 200, color: '#861010', howTo: 'Apply evenly on lips as needed. Suitable for daily use.' }),
  tint({ slug: 'wild-ruby', name: 'Wild Ruby', tagline: 'Untamed colour. Natural confidence.', price: null, color: '#631914' }),
  balm({ slug: 'beetroot-glow', name: 'Beetroot Glow', type: 'Herbal Lip Balm', tagline: 'Tinted shine.', color: '#4A0F1C', claims: ['100% Natural', 'Moisturizing', 'Lip-safe'], plants: ['Beetroot'], howTo: 'Apply evenly on lips as needed for a soft, tinted shine. Suitable for daily use.' }),
  balm({ slug: 'bare-glow', name: 'Bare Glow', type: 'Vegan Soft Lip Balm', tagline: 'Natural gloss.', color: '#E4D093', claims: ['100% Natural', 'Moisturizing', 'Nourishing'], madeFor: 'Men and women', howTo: 'Apply a small amount onto lips. Reapply as needed. Suitable for daily use.' }),

  soap({ slug: 'papaya', name: 'Papaya Herbal Bar', tagline: 'Reveal your natural glow.', color: '#C4842D', claims: ['Renews skin', 'Evens skin tone', 'Gentle & revitalizing'], goodFor: 'Your daily glow booster.', plants: ['Papaya'] }),
  soap({ slug: 'shankupushpam', name: 'Shankupushpam Herbal Bar', tagline: 'Let your skin bloom.', color: '#1F6C7A', claims: ['Brightens complexion', 'Boosts collagen', 'Fights dullness'], goodFor: 'Everyday freshness and calm skin.', plants: ['Butterfly pea'] }),
  soap({ slug: 'ramacham', name: 'Ramacham + Karimanjal', tagline: 'Earth’s cool touch.', color: '#2C594B', claims: ['Purifies skin', 'Reduces tan', 'Cools + refreshes'], goodFor: 'Cooling therapy for glowing skin.', plants: ['Vetiver', 'Turmeric'] }),
  soap({
    slug: 'charcoal', name: 'Charcoal Detox Soap', type: 'Detox Soap', tagline: 'Balance your skin, naturally.', color: '#2B2B2B',
    claims: ['Pulls out dirt & impurities', 'Controls excess oil', 'Cleans pores deeply', 'Helps reduce acne'], goodFor: 'Oily, dull or acne-prone skin.', plants: ['Charcoal'],
    variants: [
      { sku: 'soap-charcoal-100', weight: '100 g', price: 120, view: 'tag' },
      { sku: 'soap-charcoal-75', weight: '75 g', price: 80, view: 'tag75' },
    ],
  }),
  soap({ slug: 'aloe-goat-milk', name: 'Aloe Vera & Goat Milk', tagline: 'A soft green bar, tied and tagged by hand.', color: '#6FB85A', claims: TAGGED, plants: ['Aloe vera'], details: HANDMADE }),
  soap({ slug: 'sandal-multani', name: 'Sandal & Multani Mitti', tagline: 'Sandal and fuller’s earth in one bar.', color: '#A58468', claims: TAGGED, plants: ['Sandal'], variants: one('soap-sandal-multani', '100 g', 150), details: HANDMADE }),
  soap({ slug: 'baby-care', name: 'Baby Care Herbal Bar', tagline: 'A plain white herbal bar for little ones.', color: '#8FA6B2', claims: TAGGED, variants: one('soap-baby-care', '100 g', 180), details: HANDMADE }),
  soap({ slug: 'coffee-honey', name: 'Coffee & Honey', type: 'Herbal Bath Bar', tagline: 'Leaves skin feeling smooth, refreshed and moisturized.', color: '#5A2E18', plants: ['Coffee', 'Honey'], claims: ['Smooth', 'Refreshed', 'Moisturized'], variants: one('soap-coffee-honey', '100 g', null), details: HANDMADE }),
  soap({ slug: 'redsandal-almond', name: 'Redsandal & Almond Oil', type: 'Herbal Bath Bar', tagline: 'Gently cleanses and refreshes.', color: '#9C3B20', plants: ['Sandal', 'Almond'], claims: ['Gently cleanses', 'Refreshes', 'Bright-looking skin'], variants: one('soap-redsandal-almond', '75 g', null), details: BATH_BAR }),
  soap({
    slug: 'neem-kasthurimanjal', name: 'Neem & Kasthurimanjal', type: 'Herbal Bath Bar', tagline: 'Gently cleanses and refreshes.', color: '#5E7A24', plants: ['Neem', 'Turmeric'],
    claims: ['Gently cleanses', 'Refreshes', 'Healthy-looking skin'], details: BATH_BAR,
    variants: [
      { sku: 'soap-neem-75', weight: '75 g', price: null, view: 'front' },
      { sku: 'soap-neem-65', weight: '65 g', price: null, view: 'front65' },
    ],
  }),

  product({
    slug: 'chembarathi-shampoo', kind: 'hair', range: 'hair', name: 'Chembarathi Herbal Shampoo', short: 'Chembarathi Shampoo', type: 'Herbal Shampoo', color: '#8E1B22',
    tagline: 'Reduces hair fall and breakage.',
    about: 'Enriched with hibiscus extract, aloe vera gel, tea tree oil and vitamin E. Hibiscus helps add shine and volume, while tea tree oil purifies the scalp for fresher, healthier hair.',
    plants: ['Hibiscus', 'Aloe vera'],
    claims: ['100% Natural', 'Sulphate free', 'Paraben free', 'Silicone free'],
    variants: one('hair-chembarathi', '100 ml', 150),
    details: [
      ['How to use', 'Apply a small amount to wet hair and scalp. Massage gently to form a rich lather. Rinse thoroughly and repeat if needed.'],
      ['Ingredients', 'Chembarathi extracted liquid, aloe vera gel, tea tree oil, vitamin E, natural herbal surfactants base, natural colour and fragrance.'],
      ['Storage', 'Keep away from direct sunlight. Keep tightly closed when not in use.'],
      ['Caution', PATCH],
    ],
  }),
  product({
    slug: 'shankupushpam-shampoo', kind: 'hair', range: 'hair', name: 'Shankupushpam Herbal Shampoo', short: 'Shankupushpam Shampoo', type: 'Herbal Shampoo', color: '#6B4BB0',
    tagline: 'Strengthens hair and adds shine.',
    plants: ['Butterfly pea'],
    claims: ['100% Natural', 'Sulphate free', 'Paraben free', 'Silicone free'],
    variants: one('hair-shankupushpam', '100 ml', null),
    details: [['Made with', 'Shankupushpam, the butterfly pea flower']],
  }),
  product({
    slug: 'magic-hair-oil', kind: 'hair', range: 'hair', name: 'Magic Hair Oil', type: 'Hair Oil', color: '#8A7A12',
    tagline: 'Naturally restores your hair’s youthful black shine.',
    about: 'Ayurvedic herbs infused in nourishing coconut oil. The blend strengthens roots, nourishes the scalp and helps reduce premature greying, without chemicals or artificial dyes.',
    plants: ['Hibiscus', 'Neem', 'Aloe vera'],
    claims: ['100% Natural', 'Chemical-free'],
    variants: one('hair-magic-oil', '100 ml', 230),
    details: [
      ['How to use', 'Apply a generous amount of oil to scalp and hair. Massage gently in circular motions for 5–10 minutes. Leave on for at least one hour for best results. Wash off with mild herbal shampoo.'],
      ['Ingredients', 'Pure coconut oil, amla, neem, bringaraj, curry leaves, mailanji, kesavardhini, hibiscus, neelamari, panikoorka, keezhanelli, fenugreek, cloves, cumin seeds, black cumin, small onion, black pepper, aloe vera, katha powder.'],
      ['Storage', 'Store in a cool, dry place. Keep away from direct sunlight.'],
      ['Caution', PATCH],
    ],
  }),

  product({
    slug: 'rubia-ritual', kind: 'bath', range: 'bath', name: 'Rubia Ritual', type: 'Face Wash', color: '#8C2F27',
    tagline: 'Cleanser inspired by Rubia cordifolia.',
    about: 'A refreshing face wash with aloe vera and manjistha, the root of Rubia cordifolia.',
    plants: ['Manjistha', 'Aloe vera'],
    claims: [],
    variants: one('bath-rubia-ritual', '100 ml', null),
    details: [['How to use', 'Apply a small amount to damp skin. Massage gently in circular motions, avoiding the eye area, then rinse with water.']],
  }),
  showerGel({ slug: 'lavender-shower-gel', name: 'Lavender Shower Gel', tagline: 'Clean. Soft. Calm.', price: null, color: '#6A3E9C', plants: ['Lavender', 'Aloe vera'] }),
  showerGel({ slug: 'strawberry-shower-gel', name: 'Strawberry Shower Gel', tagline: 'Sweet. Fruity. Fresh.', price: 355, color: '#D4483F', plants: ['Strawberry', 'Aloe vera'] }),

  perfume({ slug: 'vanilla-perfume', scent: 'Vanilla', notes: ['Warm', 'Creamy', 'Comforting'], color: '#B98A3C', plants: ['Vanilla'] }),
  perfume({ slug: 'lavender-perfume', scent: 'Lavender', notes: ['Floral', 'Soft', 'Serene'], color: '#8F6BB3', plants: ['Lavender'] }),
  perfume({ slug: 'coffee-perfume', scent: 'Coffee', notes: ['Rich', 'Warm', 'Bold'], color: '#5C1F17', plants: ['Coffee'] }),

  product({
    slug: 'herbal-hand-wash', kind: 'hand', range: 'home', name: 'Herbal Hand Wash', type: 'Hand Wash', color: '#B9921B',
    tagline: 'Gentle. Natural. Safe.',
    about: 'Cleans effectively while being gentle on your skin, leaving your hands fresh, soft and protected.',
    claims: ['Gentle', 'Natural', 'Safe'],
    variants: one('hand-herbal', '250 ml', 70),
    details: [
      ['How to use', 'Apply 1–2 pumps on wet hands, lather well and rinse with water.'],
      ['Storage', 'Store in a cool, dry place.'],
      ['Caution', `${OUTSIDE} In case of contact, rinse thoroughly.`],
    ],
  }),
  product({
    slug: 'pearly-hand-wash', kind: 'hand', range: 'home', name: 'Pearly Herbal Hand Wash', short: 'Pearly Hand Wash', type: 'Hand Wash', color: '#D97A2B',
    tagline: 'Gentle purity. Natural radiance.',
    about: 'Combines the richness of natural herbs with the soft glow of pearl essence. Its gentle cleansing formula nourishes your skin while leaving your hands feeling silky smooth and fresh.',
    claims: ['Gentle purity', 'Natural radiance'],
    variants: one('hand-pearly', '250 ml', 80),
    details: [
      ['How to use', 'Apply one pump, lather and rinse thoroughly.'],
      ['Storage', 'Store in a cool, dry place.'],
      ['Caution', `${OUTSIDE} In case of contact, rinse thoroughly.`],
    ],
  }),
  product({
    slug: 'vine-wash', kind: 'hand', range: 'home', name: 'Herbal Vine Wash', type: 'Grape-shaped Hand Soap', color: '#4F6B1F',
    tagline: 'A bunch of grapes that washes your hands.',
    claims: ['Effective hand cleansing', 'Gentle on skin', 'Suitable for all ages'],
    variants: [
      { sku: 'hand-vine-green', weight: 'Green', price: 80, view: 'green' },
      { sku: 'hand-vine-amber', weight: 'Amber', price: 80, view: 'amber' },
      { sku: 'hand-vine-dark', weight: 'Dark', price: 80, view: 'dark' },
    ],
    details: [['Made for', 'Everyday use'], ['Comes as', 'A bunch on a cord, wrapped and tagged']],
  }),
  product({
    slug: 'dish-wash', kind: 'home', range: 'home', name: 'Organic Dish Wash Liquid', short: 'Dish Wash Liquid', type: 'Dish Wash', color: '#3E8E2F',
    tagline: 'Tough on grease, gentle on hands.',
    about: 'Crafted with natural ingredients and herbal extracts that remove stubborn grease and stains. It keeps your hands soft and leaves your utensils sparkling clean.',
    claims: ['Natural herbal formula'],
    variants: one('home-dish-wash', '500 ml', 160),
    details: [
      ['How to use', 'Mix a small amount in a bowl of water. Dip the scrub or sponge and clean utensils as usual. Rinse thoroughly with clean water.'],
      ['Caution', 'For external use only. Keep away from children. Avoid contact with eyes. If contact occurs, rinse with water immediately.'],
    ],
  }),
  product({
    slug: 'laundry-liquid', kind: 'home', range: 'home', name: 'Organic Laundry Detergent Liquid', short: 'Laundry Liquid', type: 'Laundry', color: '#4C7FC4',
    tagline: 'Deep clean. Gentle care.',
    about: 'Made with natural, plant-derived ingredients that clean effectively without harsh chemicals. Perfect for both machine and hand wash.',
    claims: ['Deep clean', 'Gentle care'],
    variants: one('home-laundry', '500 ml', 160),
    details: [
      ['Machine wash', 'Add 40–50 ml per regular load (5–6 kg).'],
      ['Hand wash', 'Mix 20 ml in 5 litres of water, soak clothes and wash as usual.'],
      ['Suitable for', 'All types of fabrics and water'],
      ['Caution', 'For external use only. Keep away from children. Avoid contact with eyes. In case of contact, rinse thoroughly with water.'],
    ],
  }),
  product({
    slug: 'fabric-softener', kind: 'home', range: 'home', name: 'Organic Fabric Softener', short: 'Fabric Softener', type: 'Laundry', color: '#4D9DB0',
    tagline: 'Soft. Fresh. Gentle.',
    about: 'Made using natural ingredients to keep your clothes soft, fresh and comfortable, with a long-lasting, pleasant fragrance.',
    claims: ['Soft', 'Fresh', 'Gentle'],
    variants: one('home-softener', '500 ml', 190),
    details: [
      ['How to use', 'Add 20–30 ml to the final rinse of your laundry. Gently swirl clothes in the water to distribute softener evenly.'],
      ['Caution', 'Keep out of reach of children. For external use on fabrics only. Avoid contact with eyes. Rinse thoroughly if contact occurs.'],
    ],
  }),
]

export const PRODUCTS = EVERYTHING.filter((p) => !WAITING.includes(p.slug))
export const bySlug = (slug) => PRODUCTS.find((p) => p.slug === slug)
export const inRange = (range) => PRODUCTS.filter((p) => p.range === range)
export const SHADES = inRange('lips')

// Some products still wait for a photo. They stay on sale and come last in a list.
export const hasPhoto = (product) => product.media.views.length > 0
export const photoFirst = (list) => [...list].sort((a, b) => hasPhoto(b) - hasPhoto(a))

export const SKUS = Object.fromEntries(
  PRODUCTS.flatMap((item) => item.variants.map((variant) => [variant.sku, { product: item, variant }])),
)
