# Peel

**[Open Peel](https://favstats.github.io/peel/)**

Drop in a Photoshop file, get a Telegram sticker. Free, runs entirely in the browser, and your files never leave your device.

- Opens `.psd` and `.psb`, several at once
- Makes one sticker per file, or one per layer, group or artboard
- Hides solid backgrounds, trims empty space, and adds an optional outline and shadow
- Saves a file that meets [Telegram's rules](https://core.telegram.org/stickers): transparent, one side exactly 512 px, 512 KB at most
- Downloads a whole pack as a ZIP

## Put it on GitHub Pages

There is nothing to build. Push this folder to a repository, then choose **Settings > Pages > Deploy from a branch > main / (root)**.

## Run it locally

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000>. Opening `index.html` directly won't work, because browsers block workers on `file://` pages.

## How it works

| File | Job |
| --- | --- |
| `js/app.js` | The page: files, previews, controls, downloads |
| `js/worker.js` | Runs the heavy work off the main thread |
| `js/document.js` | Opens a PSD, finds its stickers and backgrounds |
| `js/compositor.js` | Redraws layers: blending, masks, clipping, common effects |
| `js/sticker.js` | Outline, shadow, sizing, and the 512 KB limit |

When nothing is hidden, Peel uses the picture Photoshop saved in the file, so it matches exactly. Otherwise it redraws the layers itself.

## Limits

- When layers are redrawn, adjustment layers, bevels, satin, inner shadows and glows, gradient and pattern overlays, and "Blend If" are left out or approximated. Peel says so when it happens.
- Colour profiles are ignored, so wide-gamut files (Display P3, Adobe RGB) can look slightly different. Convert to sRGB first if it matters.
- Lab, Duotone and Multichannel files need converting to RGB.
- Static stickers only.
- Needs a browser from about 2024 or later: Safari 16.4, Chrome 105, Firefox 121.

Run the tests with `npm test`.

## Credits

PSD reading by [ag-psd](https://github.com/Agamnentzar/ag-psd) (MIT). Typefaces: Bagel Fat One and Onest (SIL Open Font License). Not affiliated with Telegram or Adobe.
