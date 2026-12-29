# JiaJan

The shop for JiaJan: herbal lip colour, soaps, hair care, bath care, solid perfume and home care, made by hand in Chelamattom, Perumbavoor. Visitors fill a bag and order with Razorpay or Cash on Delivery. Shiprocket gives the delivery fee and collects the parcel.

React + Vite in front, Node.js (Express) + MySQL behind it.

## Run it

```
npm install
npm run dev      # http://localhost:5190
npm run build    # website into dist/
npm start        # the live server: website + API on port 3000, needs MySQL
npm run lint
```

`npm run dev` needs no MySQL. It keeps its data in `data/local-db.json`, and uses the accounts in `.env` if there are any. Orders on it with real keys are real.

## Setup on a new Windows laptop

1. Right-click the ZIP, choose **Extract All**, and open the new folder.
2. Double-click `setup.bat`. If a blue "Windows protected your PC" box opens, choose **More info**, then **Run anyway**.
3. It checks Node.js, installs a copy for this project if it is missing or too old, installs the packages, and opens the project. The first time needs internet.
4. Later, double-click `start.bat`.

## Before it goes live

Follow `docs/HOSTINGER-DEPLOY.md`. All settings are listed in `.env.example`. `SITE_URL` is the live address: links in messages, link previews and the sitemap need it.

## Pages

- `/`: home.
- `/shop`: all products with search and sort. `?c=lips`, `soap`, `hair`, `bath`, `perfume` or `home` opens one range.
- `/product/<name>`: one page for each product.
- `/account`, `/order/<number>`, `/admin`: customer account, order with tracking, and the owner's screen.

The build writes a real HTML file for each page. The server puts today's name, price and photo into the link preview of each product.

## Where things live

- `server/index.js`: starts the live server. `server/app.js` lists its addresses, `server/api/` answers them.
- `server/orders.js`: what happens after an order: messages, courier, tracking, reviews.
- `server/local-api.js`: the same API for `npm run dev`.
- `database/`: tables and first products for MySQL.
- `src/data/catalog.js`: the first list of products and prices, and the contact details.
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

Change it in `/admin`. A size without a price shows "Ask the price".
