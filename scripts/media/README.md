# Picture tools

Python 3.12 or later:

```
python -m venv .venv-media
.venv-media/Scripts/pip install pillow pillow-heif opencv-python-headless numpy rembg onnxruntime imageio-ffmpeg
```

`WORK` is any folder outside the project, for temporary files. `0 1` means "part 0 of 1". To use more of the computer, start `0 3`, `1 3` and `2 3` together.

## Soaps: on satin

`soaps.py` says which photo each soap comes from, the colour of its satin, and how it lies.

```
python scripts/media/soapcut.py  WORK "<WhatsApp folder>" "<Drive folder>" 0 1     # once: cut the soaps out of the photos
python scripts/media/soappics.py WORK . 0 1 charcoal       # pictures, cutouts and share picture
python scripts/media/soapfilm.py WORK . 0 1 charcoal       # film
python scripts/media/posters.py  .                         # Papaya and Ramacham, from the owner's posters
```

After a change of colour, put the same colour in `bg` in `src/data/media.json`. `satin.py` makes the cloth.

## Everything else: in window light

Edit `views.py` (which cutout goes in which picture) or `studio.py` (background colours), then:

```
python scripts/media/build.py WORK . 0 1 magic-hair-oil    # one product, or several with commas
python scripts/media/film.py  WORK . 0 1 magic-hair-oil
```

`velvetjar.py WORK` puts the open jar of Velvet Red in front of closed tint jars. Run it after `finish.py`.

Both use the cutouts in `assets/cutouts` and update `src/data/media.json`, which tells the site what exists.

## The satin on the pages

`webcloth.py .` writes `public/media/satin`: the cloth, and the eight products that lie on it at the top of the home page. `src/data/stage.js` says where each one lies. Choose cutouts at least as many pixels high as they are shown, or they look soft there. `webcloth.py . cloth` writes only the cloth, `webcloth.py . products` only the products.

## Add a product from a new photo

1. Cut the product out and save it as `assets/cutouts/jiajan-<product>-<view>.webp` with no background.
2. Add its colour to `BG` in `studio.py` and its pictures to `VIEWS` in `views.py`. A soap goes in `soaps.py` instead.
3. Make its pictures and film with the commands above.
4. Add the product to `src/data/catalog.js`.

## The other files

`audit.py` measures the supplied photos. `cut.py` and `raw.py` cut them out with the model named in the file. `finish.py` holds the hand-traced repairs. `photos.py` says which product each photo shows. `record.py` writes the two lists in `media/`. These need the original photo folders.
