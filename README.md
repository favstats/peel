# Peel

**[Open Peel](https://favstats.github.io/peel/)**

Drop in a picture, get a sticker or emoji for Telegram, WhatsApp, Discord or Slack. Free, runs entirely in the browser, and your files never leave your device.

- Opens PSD, PSB, PNG, JPG, WebP, AVIF and GIF, several at once, or a picture you paste
- Makes one sticker per file, or one per layer, group or artboard
- Hides or removes plain backgrounds, trims empty space, and adds an optional outline and shadow
- Spots stray pixels that would get an outline of their own, and cleans them up if you ask
- Makes moving stickers from animated GIFs and WebPs, from Photoshop's frame animation, from layers used as pages of a flipbook, or by adding one of 14 ready-made movements
- Moves single parts too: paint over an ear or a tail, drag it the way it should go, and it keeps going that way, curves and loops included. Or make an eye blink. Every moving part shows up in a list with a small picture, so it's easy to find, change, switch off or delete
- Dresses stickers up with 36 accessories in six themes, each drawn three ways: glossy, puffy or doodled. Drag, resize and turn them right on the preview, and let each swing, bounce, grow, spin or wave
- Adds words in chunky sticker lettering
- Throws a party to match the theme, with confetti, hearts, sparkles, bubbles, music, snow, petals, bats or a rainbow outline
- Gives every sticker its own movement and outfit, or shares one with all of them
- Shows how large the result will look in a chat, at the press of a button
- Remembers your outline, movement and target for next time
- Saves files that meet each app's rules (table below)
- Downloads a whole pack as a ZIP, numbered in the order you drag the stickers into
- Asks before you close the page with something you haven't downloaded
- Comes in blue, pink, mint and night
- Works offline after the first visit, and can be installed like an app

## What it saves

| For | Size | Still | Moving |
| --- | --- | --- | --- |
| [Telegram sticker](https://core.telegram.org/stickers) | longest side 512 px | PNG, 512 KB | WebM, 256 KB, under 3 s |
| [Telegram emoji](https://core.telegram.org/stickers) | 100 × 100 px | PNG | WebM, 256 KB, under 3 s |
| [WhatsApp sticker](https://github.com/WhatsApp/stickers/tree/main/Android) | 512 × 512 px | WebP, 100 KB | WebP, 500 KB |
| [Discord](https://support.discord.com/hc/en-us/articles/360036479811-How-to-Add-Custom-Emojis-on-Discord) or [Slack](https://slack.com/help/articles/206870177-Add-custom-emoji-and-aliases-to-your-workspace) emoji | 128 × 128 px | PNG, 128 KB | GIF, 128 KB, 50 frames |
| Animated GIF, for anywhere else | longest side 512 px | GIF | GIF, 8 MB |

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
| `js/order.js`, `js/drag.js` | Changing the order of stickers |
| `sw.js`, `manifest.webmanifest` | Working offline, and installing |
| `js/worker.js` | Runs the heavy work off the main thread |
| `js/artwork.js` | Measures, tidies and crops artwork from any file |
| `js/document.js` | Opens a PSD, finds its stickers and backgrounds |
| `js/picture.js` | Opens everyday pictures and animated ones |
| `js/compositor.js` | Redraws layers: blending, masks, clipping, effects |
| `js/effects.js`, `js/gradient.js`, `js/curves.js` | Shapes of shadows, glows, strokes, bevels, satin and gradients |
| `js/adjust.js`, `js/lut.js` | Adjustment layers |
| `js/colour.js`, `js/icc.js` | Blend mode maths, and converting colour profiles to sRGB |
| `js/specks.js`, `js/backdrop.js` | Finds stray pixels and plain backgrounds |
| `js/sticker.js` | Outline, shadow and layout |
| `js/motion.js`, `js/party.js` | Movements, and the confetti |
| `js/accessories.js`, `js/shapes.js` | The accessories and themes, as plain shapes |
| `js/craft.js`, `js/lettering.js` | Draws those shapes and words as glossy, puffy or doodled |
| `js/dress.js` | Finds where things go on a sticker |
| `js/shape.js`, `js/marks.js` | Finds the shape someone painted and how it moves, and shows it on the preview |
| `js/bend.js`, `js/puppet.js` | Bends the artwork like rubber, and moves parts and accessories by themselves |
| `js/hands.js`, `js/live.js` | Painting and dragging on the preview, drawn at the screen's own pace |
| `js/targets.js`, `js/save.js` | Each app's rules, and fitting a file to them |
| `js/video.js`, `js/webm.js` | Encodes VP9 with transparency and writes the WebM file |
| `js/webp.js`, `js/gif.js` | Writes WebP (Safari can't by itself) and GIF |

When nothing is hidden, Peel uses the picture Photoshop saved in the file, so it matches exactly. Otherwise it redraws the layers itself.

## Limits

- Redrawn layers were compared with Photoshop's own picture on about 680 test files. 554 of them match to within one colour level out of 255 on average. The biggest differences come from rare features: Dissolve, knockout, noise gradients, 32-bit files, and adjustment layers in CMYK files.
- Bevels, satin, vibrance, color balance and photo filter are very close but not identical. Peel says so when a sticker depends on something it can't match exactly.
- Only plain backgrounds can be removed. A person cut out of a photo needs another tool first.
- WhatsApp takes moving stickers only through a sticker-maker app.
- GIFs have no half see-through pixels, so they have harder edges and no soft shadow. That includes moving Discord and Slack emoji.
- Telegram and WhatsApp turn GIFs into videos, which fills in the see-through parts. Stickers don't have that problem.
- Moving stickers can't use Photoshop's video timeline (keyframes), only frame animation.
- Lab, Duotone and Multichannel files need converting to RGB.
- Needs a browser from about 2024 or later: Safari 16.4, Chrome 105, Firefox 121. Moving stickers need one that can encode VP9 video, and Peel says so if yours can't.

To add an accessory, describe its shapes in `js/accessories.js` and put it in a theme. `card.png` is the picture shown when someone shares the link.

Run the tests with `npm test`. New files must be listed in `sw.js` to work offline; a test checks that.

## Credits

PSD reading by [ag-psd](https://github.com/Agamnentzar/ag-psd) (MIT). Much of the blending and adjustment maths is ported from [psd-tools](https://github.com/psd-tools/psd-tools) (MIT, Copyright (c) 2019 Kota Yamaguchi). Typefaces: Bagel Fat One and Onest (SIL Open Font License). Not affiliated with Telegram, WhatsApp, Discord, Slack or Adobe.
