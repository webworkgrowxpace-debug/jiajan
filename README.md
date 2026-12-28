# JiaJan

The shop for JiaJan: herbal lip colour, soaps, hair care, bath care, solid perfume and home care, made by hand in Chelamattom, Perumbavoor. Visitors fill a bag and send the order as one WhatsApp message to 75588 88422. There is no online payment.

## Run it

```
npm install
npm run dev      # http://localhost:5190
npm run build    # static site in dist/
npm run lint
```

## Setup on a new Windows laptop

1. Right-click the ZIP, choose **Extract All**, and open the new folder.
2. Double-click `setup.bat`. If a blue "Windows protected your PC" box opens, choose **More info**, then **Run anyway**.
3. It checks Node.js, installs a copy for this project if it is missing or too old, installs the packages, and opens the project. The first time needs internet.
4. Later, double-click `start.bat`.

## Before it goes live

Put the live address in `site.config.js`. Link previews on WhatsApp and Instagram, and the sitemap, need it.

## Pages

- `/`: home.
- `/shop`: all 29 products with search and sort. `?c=lips`, `soap`, `hair`, `bath`, `perfume` or `home` opens one range.
- `/product/<name>`: one page for each product.

The build writes a real HTML file for each page, so `dist/` can go on any static host at the domain root.

## Where things live

- `src/data/catalog.js`: every product, price and the contact details.
- `src/data/media.json`: which pictures and film each product has. The picture tools write it.
- `src/data/stage.js`: the products at the top of the home page, and where each one lies.
- `src/data/pages.js`: page titles, descriptions and share pictures.
- `src/pages/`, `src/components/`: the pages and their parts.
- `src/components/Satin.jsx`: the live cloth at the top of the home page.
- `src/lib/`: router, bag, WhatsApp message.
- `src/styles/`: `base.css` (shared) and `home.css` (home).
- `public/media/`: the pictures and films the site uses.
- `media/ASSETS.md`: the record of where every picture came from.
- `scripts/media/`: the tools that make the pictures and films.
- `assets/`: full-size cutouts, the owner's posters, and the pictures from the earlier site.
- A product without a photo has an empty `views` list in `src/data/media.json`. The site then shows coloured satin with "No photo yet", and puts it last in lists. To take a product off the site but keep its details, add it to `WAITING` in `src/data/catalog.js` (now: Dusty Rose, Redwood, Wild Ruby).
- `legacy/`: earlier versions of the site.

## Changing a price

Edit the product in `src/data/catalog.js`. A size with `price: null` shows "Ask the price".
