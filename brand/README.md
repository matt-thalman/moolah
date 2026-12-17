# Moolah brand

<img src="logo/moolah-horizontal-color.svg" alt="Moolah logo: a square cow on a deep blue tile beside the word moolah" height="96">

Moolah's logo is a square cow whose two nostrils are the "oo" in its name. The name is the playful part. Everything else stays as calm, plain and square as the app.

In color, the cow always sits on its deep blue tile, so its yellow muzzle is only ever against deep blue.

## Files

All logos are SVG. `logo/make-logo.py` draws every one of them, so change the drawing there and run `python make-logo.py .` in `logo`.

| File                                                 | What it is                                          | Use it on                                  |
| ---------------------------------------------------- | --------------------------------------------------- | ------------------------------------------ |
| `logo/moolah-horizontal-color.svg`                   | The cow's tile beside the name                      | White or light backgrounds. The main logo. |
| `logo/moolah-stacked-color.svg`                      | The cow's tile above the name                       | Square spaces, such as a social card       |
| `logo/moolah-symbol-color.svg`                       | The cow's tile alone                                | Where the name is already written nearby   |
| `logo/*-reversed.svg`                                | White cow with a yellow muzzle, white name, no tile | Deep blue or other dark backgrounds        |
| `logo/*-blue.svg`, `*-black.svg`, `*-white.svg`      | One color, no tile                                  | Printing in one ink, or inside the app     |
| `logo/moolah-wordmark-*.svg`                         | The name alone                                      | Rarely. Prefer a logo with the cow.        |
| `icons/icon.svg`, `icons/favicon.ico`                | The cow's tile                                      | The browser tab                            |
| `icons/icon-180.png`, `icon-192.png`, `icon-512.png` | The same, as PNG                                    | Home screens and app stores                |

`hero/hero.html` draws the README's hero image: the reversed logo on deep blue, with a line about the app below it. Run `node brand/hero/render.ts` from the repo's root to save it as `docs/hero.png`.

`board/slides` shows the logo in use, and `concepts` keeps the first round: the three concepts (A, Moo, an early draft of the chosen cow; B, Tile m; C, Says oo), the first wordmark, and `concepts.png`, which compares them.

## Colors

| Name      | HEX       | RGB         | Where it comes from                      |
| --------- | --------- | ----------- | ---------------------------------------- |
| Deep blue | `#12205a` | 18 32 90    | The app's board (`board` in `DESIGN.md`) |
| Yellow    | `#ffcf3f` | 255 207 63  | The app's "this one" marker (`mark`)     |
| White     | `#ffffff` | 255 255 255 |                                          |

Yellow and white are too close to tell apart: 1.5 to 1 against white, but 10 to 1 against deep blue. So yellow only ever touches deep blue:

- **Light backgrounds:** a white cow with a yellow muzzle on a deep blue tile, beside a deep blue name.
- **Dark backgrounds:** the same cow and a white name, with no tile. Its eyes and nostrils are cut out, so the background shows through.
- **One color:** the cow alone, with no tile and no yellow.

## Inside the app

Use the reversed logo on the board: a white cow with its yellow muzzle, and a white name. The board is the same deep blue as the tile, so the muzzle keeps its contrast. It is the one yellow in the app that doesn't mean "this one" (the This One Rule in `DESIGN.md`). It is part of the logo and always in the same corner, so it can't be mistaken for the current screen or month. The browser tab shows the tile.

## Size and space

- The cow is drawn on a grid of 16 by 16 squares. Show the symbol and icon at 16, 32, 48 or 64 pixels, or any multiple of 16, so every square lands on whole pixels.
- The symbol is never smaller than 16 pixels, and the horizontal logo is never shorter than 24 pixels.
- Leave at least two grid squares of space around the logo, the width of one nostril, or an eighth of the tile. The files without a tile already include that space. The color files end at the tile's edge, so add it around them.

## The name

- Write the name as "Moolah" in sentences.
- The logo's lowercase letters are drawn, not typed. Don't set "moolah" in a font to stand in for the logo.
- Everything else, including headings beside the logo, uses Geist like the app.

## Don't

- Round the corners. Everything in Moolah is square.
- Take the yellow muzzle off its tile on a white or light background, where it fades away.
- Put the blue one-color logo on deep blue, where it disappears. Use the reversed one.
- Add outlines, shadows, gradients or other colors.
- Stretch it, tilt it or rearrange the cow and the name.
- Scale the cow to sizes between the multiples of 16 when it's under 64 pixels, where it turns blurry.

## Before going public

Nobody has run a trademark search on the name or the logo yet. Do one before the repo is public.
