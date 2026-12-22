# Peel

**[Open Peel](https://favstats.github.io/peel/)**

Drop in a Photoshop file, get a Telegram sticker. Free, runs entirely in the browser, and your files never leave your device.

- Opens `.psd` and `.psb`, several at once
- Makes one sticker per file, or one per layer, group or artboard
- Hides solid backgrounds, trims empty space, and adds an optional outline and shadow
- Spots stray pixels that would get an outline of their own, and cleans them up if you ask
- Makes moving stickers from Photoshop's frame animation, from layers used as pages of a flipbook, or by adding a ready-made movement
- Saves files that meet [Telegram's rules](https://core.telegram.org/stickers): one side exactly 512 px, and 512 KB at most, or 256 KB and under 3 seconds for moving ones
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
| `js/compositor.js` | Redraws layers: blending, masks, clipping, effects |
| `js/effects.js`, `js/gradient.js`, `js/curves.js` | Shapes of shadows, glows, strokes, bevels, satin and gradients |
| `js/adjust.js`, `js/lut.js` | Adjustment layers |
| `js/colour.js`, `js/icc.js` | Blend mode maths, and converting colour profiles to sRGB |
| `js/specks.js` | Finds stray pixels |
| `js/sticker.js` | Outline, shadow, sizing, and the 512 KB limit |
| `js/motion.js` | Frames of moving stickers |
| `js/video.js`, `js/webm.js` | Encodes VP9 with transparency and writes the WebM file |

When nothing is hidden, Peel uses the picture Photoshop saved in the file, so it matches exactly. Otherwise it redraws the layers itself.

## Limits

- Redrawn layers were compared with Photoshop's own picture on about 680 test files. 554 of them match to within one colour level out of 255 on average. The biggest differences come from rare features: Dissolve, knockout, noise gradients, 32-bit files, and adjustment layers in CMYK files.
- Bevels, satin, vibrance, color balance and photo filter are very close but not identical. Peel says so when a sticker depends on something it can't match exactly.
- Moving stickers can't use Photoshop's video timeline (keyframes), only frame animation.
- Lab, Duotone and Multichannel files need converting to RGB.
- Needs a browser from about 2024 or later: Safari 16.4, Chrome 105, Firefox 121. Moving stickers need one that can encode VP9 video, and Peel says so if yours can't.

Run the tests with `npm test`.

## Credits

PSD reading by [ag-psd](https://github.com/Agamnentzar/ag-psd) (MIT). Much of the blending and adjustment maths is ported from [psd-tools](https://github.com/psd-tools/psd-tools) (MIT, Copyright (c) 2019 Kota Yamaguchi). Typefaces: Bagel Fat One and Onest (SIL Open Font License). Not affiliated with Telegram or Adobe.
