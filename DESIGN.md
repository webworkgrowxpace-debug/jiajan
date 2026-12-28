# JiaJan shop

Satin. JiaJan's own posters lay each soap on its own colour of satin, so the shop does too. Deep cloth, warm low light, and the real product large. Phone first.

- **Type:** Belleza for headings, names and prices (close to the flared letters on the posters). Instrument Sans for everything you read or press. Both are self-hosted with their licences. The ₹ sign comes from Overpass, because neither font has one.
- **Colour:** white page, dark brown ink `#2b1613`, hibiscus wine `#7c1a24` for the main action, green for the WhatsApp button only. On satin the main button is white. Each range has its own cloth (`cloth` in `src/data/catalog.js`) and each product its own background (`bg` in `src/data/media.json`).
- **Satin:** one cloth, used everywhere. `cloth-map.webp` holds its folds, and the home page lights it live in any colour (`src/components/Satin.jsx`). `cloth.webp` is the same cloth in grey, coloured with CSS (`.satin`) where nothing moves. Text always lies on the quiet part of the cloth.
- **Pictures:** every product picture is 4:5. Soaps lie on satin, seen from above. Everything else stands in soft window light. Real cutouts, never redrawn. A picture is never shown larger than its photo is sharp. Pictures have square corners and run to the edge of the page where they can.
- **Films:** 6 seconds, silent, looping. The light moves over the cloth or the bottle while the camera moves in. They play only while on screen.
- **Home page:** ten sections, each with its own layout: one product of every range except home care in an arched window, its neighbours half behind it, on live satin in the colour of the photo (they take turns every 4.6 seconds; no prices here; the list is `src/data/stage.js`), six folded cloths for the ranges, ingredient finder, strips of soap, shade finder, hibiscus shampoo, perfume, doses, ordering, story.
- **Motion:** a new colour rolls over the satin, the arched windows move along, the strips open. The hero stops changing while a mouse is on its products, and has a pause button. All of it is off under reduced motion. A weak computer gets a still cloth.
- **Phone:** two columns, swipe gallery, strips become a row to swipe, a bag bar at the bottom, controls at least 44px tall.
- **Words:** plain short English. Prices, weights and claims only as printed on labels and posters. No price printed means "Ask the price".
