// The products lying together at the top of the home page: at least one of every category. Later ones lie on top.
// x, y: the middle, h: the height, all in % of a square. turn: degrees.
// No prices here: choose cutouts that have no price tag.
// cut: width and height of the cutout in public/media/satin (made by scripts/media/webcloth.py).
export const STAGE = [
  { slug: 'strawberry-shower-gel', cloth: '#7D2D4C', x: 17, y: 39, h: 62, turn: -12, cut: [509, 1200] },
  { slug: 'laundry-liquid', cloth: '#2A5D70', x: 82, y: 37, h: 68, turn: 11, cut: [486, 1200] },
  { slug: 'chembarathi-shampoo', cloth: '#23463F', x: 41, y: 34, h: 60, turn: -5, cut: [411, 1200] },
  { slug: 'shankupushpam-shampoo', cloth: '#4B3C98', x: 61, y: 35, h: 60, turn: 3, cut: [429, 1200] },
  { slug: 'coffee-honey', cloth: '#5E3523', x: 27, y: 79, h: 28, turn: -5, cut: [748, 526], oval: true },
  { slug: 'shankupushpam', cloth: '#80551F', x: 77, y: 80, h: 29, turn: 7, cut: [900, 714], oval: true },
  { slug: 'classic-red', cloth: '#86202F', x: 52, y: 76, h: 17, turn: -6, cut: [298, 294] },
  { slug: 'lavender-perfume', cloth: '#3E5A32', x: 53, y: 92, h: 13, turn: 9, cut: [331, 331] },
]

// Every picture is a little larger than its product: it carries the shadow too.
export const ROOM = 0.16

// One picture for wide screens, one a good half as large for phones.
export function stagePicture({ slug, h, cut }) {
  const room = ROOM * Math.max(...cut)
  const wide = cut[0] + 2 * room
  const share = (h * wide) / cut[1]
  const url = (end) => `/media/satin/${slug}-lay${end}.webp`
  return {
    src: url(''),
    srcSet: `${url('-small')} ${Math.round(wide * 0.6)}w, ${url('')} ${Math.round(wide)}w`,
    sizes: `(min-width: 620px) ${(share * 0.5).toFixed(1)}vw, ${(share * 0.92).toFixed(1)}vw`,
  }
}
