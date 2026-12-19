# Product pictures and films: the record

Made on 19 December 2026 from 150 supplied photos. The supplied photos were only read, never changed.

- `assets.csv`: every picture on the site, the photo it came from, its cutout, and the old file it replaced.
- `photos.csv`: every supplied photo, the product it shows, where it is used, and its faults.

## Where things are

| What | Where | Count |
| --- | --- | --- |
| Product pictures, 960x1200 and 480x600 WebP | `public/media/products/<product>/` | 97 pictures |
| Product films, 720x900 MP4, 6 seconds, silent | the same folders | 29 |
| Cutouts for the site, and a 1200x630 share picture | the same folders | 29 sets |
| Satin for the pages, and the eight products lying on it at the top of the home page, in two sizes | `public/media/satin/` | 18 |
| Share picture for the home and shop pages | `public/media/scenes/` | 1 |
| Full-size cutouts, no background | `assets/cutouts/` | 101 |
| Pictures of products not on sale yet | `assets/held/` | 6 |
| Everything the old site used | `assets/previous-site-media/` | kept whole |
| Pictures made from photos that were not in the supplied folders, taken off the site | `assets/previous-site-media/old-photos-in-new-set/` | 4 products |
| The first studio pictures of the soaps, and the range scenes, both replaced the same day | `assets/previous-site-media/first-studio-set/` | 31 |

## What was done to a picture

The product is cut out of the real photo. Exposure and white balance are corrected. Soaps are laid on satin drawn in the colours of JiaJan's posters, and keep the real shadow from the photo where it was clean. Everything else gets a wall, window light, a stand and a shadow. Tags that hung sideways in the photo are turned so they can be read. Labels, logos, colours and shapes are never redrawn. Some outlines were traced by hand where the glass or a white cap blended into the table.

The films move the camera, not the product. No photo shows a product from every side, so a turning film would mean inventing the missing sides.

## Duplicates

No two files are identical. Seven WhatsApp photos are smaller copies of full-size photos in the Drive folder: W01 (D67), W02 (D66), W03 (D68), W04 (D64), W05 (D63), W06 (D65), W09 (D62). The larger one was used each time. Six more pairs are nearly the same shot. Only one of each was used. They are marked in `photos.csv`.

## Photos worth taking again

- **No photo, not on the site:** Dusty Rose, Redwood and Wild Ruby (`WAITING` in `src/data/catalog.js`). Their old pictures were taken off at the owner's request.
- **No photo, old picture kept:** Papaya and Ramacham + Karimanjal. Their pictures and films are the owner's posters 5 and 4 with the words taken off.
- **Name not printed in the photo:** the open jars of Classic Red (W49) and Velvet Red (W62). They were told apart by the pictures of the old site: Classic Red is smooth and glossy there, Velvet Red is matte with fine specks and has pink along the rim of the glass. A Beetroot Glow jar behind W79 was left out of the cutout.
- **Two photos in one picture:** Velvet Red, open jar. The jars behind it in W62 are lip balm, so at the owner's request the jar was cut out and stands in front of the closed Lip & Cheek Tint jars of W49. Nothing was recoloured.
- **Only a soft photo:** Aloe Vera & Goat Milk (W10, W14), Baby Care Herbal Bar (W36).
- **No photo of one bottle alone:** Shankupushpam Shampoo. Its front picture is the front bottle traced out of a group photo (D68). There is no photo of its back label.

## In the photos but not on sale

The name cannot be read in any photo, so these are not in the shop:

| Product | Photos | Cutouts and pictures |
| --- | --- | --- |
| Dark red oval soap | W13, W16 to W18 | `held-red-oval` |
| White oval soap | D46 to D48 | `held-white-oval` |
| Speckled square soap | W38 to W44 | `held-speckled-square` |

A tag in W36 reads "Goat Milk Herbal Bar, 100 g, 170". The bar itself is not clear enough to show.

The supplied video (IMG_8331.MOV, 2.5 seconds) was not used: the background is cluttered.
