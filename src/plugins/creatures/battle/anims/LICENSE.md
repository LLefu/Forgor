# Battle animations: licences and credits

The move, generic and status animations in this folder come from
Pokémon Showdown's client (smogon/pokemon-showdown-client, `play.pokemonshowdown.com/src/`),
adapted to run on Forgor's own battle field (`scene.ts`, `play.ts`; the changes are listed at
the top of `showdown-moves.ts` and `showdown-other.ts`).

## Code

- `showdown-moves.ts` comes from `battle-animations-moves.ts`, by Guangcong Luo, marked
  `@license CC0-1.0`.
- `showdown-other.ts` comes from `battle-animations.ts`, by Guangcong Luo, marked `@license MIT`.
  That file says: "Most of this file is: CC0 (public domain)
  <http://creativecommons.org/publicdomain/zero/1.0/>".

Showdown's licensing note: "PS's client has complicated licensing: the client as a whole is
AGPLv3; the battle replay/animation engine (battle-*.ts) by itself is MIT." Only those
battle-animation files are used here.

MIT License

Copyright (c) 2011-2026 Guangcong Luo and other contributors <http://pokemonshowdown.com/>

Permission is hereby granted, free of charge, to any person obtaining a copy of this software
and associated documentation files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or
substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

`custom.ts` (moves Showdown has no animation for, stat arrows, weather and hazard damage, the
substitute, Transform) is Forgor's own, written in the same animation language.

## Pictures (`fx/`)

Every picture in `fx/` is Forgor's own pixel art, drawn by `scripts/creatures-fx.mjs` (same
names and roles as Showdown's effect pictures, so the animations above use them unchanged),
except `ball.svg`, also Forgor's own; so are the field pictures (`field-*`, `terrain-*`,
`screen-*`, `substitute*`, `statup`/`statdown`) the battle screen and `custom.ts` use. None of Showdown's pictures are shipped: not its effect
pictures, `alpha.png`/`omega.png`, `z-symbol.png`, `ultra.png`, its background pictures or its
creature sprites.
