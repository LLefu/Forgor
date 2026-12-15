// Where pictures and sounds live, in the same layout as PokeAPI's own
// repositories (PokeAPI/sprites and PokeAPI/cries on GitHub). An API built
// with build.ts points at `{spriteBase}sprites/pokemon/{id}.png` and so on,
// so a copy of that layout in your own repository just works.

const slash = (base: string) => (base.endsWith("/") ? base : `${base}/`);

/** Every creature picture PokeAPI lists, at the address PokeAPI uses for it. */
export function creatureSprites(spriteBase: string, id: number, opts: { female?: boolean } = {}) {
  const at = (path: string) => `${slash(spriteBase)}sprites/pokemon/${path}`;
  const f = (path: string) => (opts.female ? at(path) : null);
  return {
    front_default: at(`${id}.png`),
    back_default: at(`back/${id}.png`),
    front_shiny: at(`shiny/${id}.png`),
    back_shiny: at(`back/shiny/${id}.png`),
    front_female: f(`female/${id}.png`),
    back_female: f(`back/female/${id}.png`),
    front_shiny_female: f(`shiny/female/${id}.png`),
    back_shiny_female: f(`back/shiny/female/${id}.png`),
    other: {
      dream_world: { front_default: at(`other/dream-world/${id}.svg`), front_female: null },
      home: {
        front_default: at(`other/home/${id}.png`),
        front_female: f(`other/home/female/${id}.png`),
        front_shiny: at(`other/home/shiny/${id}.png`),
        front_shiny_female: f(`other/home/shiny/female/${id}.png`),
      },
      "official-artwork": { front_default: at(`other/official-artwork/${id}.png`), front_shiny: at(`other/official-artwork/shiny/${id}.png`) },
      showdown: {
        front_default: at(`other/showdown/${id}.gif`),
        back_default: at(`other/showdown/back/${id}.gif`),
        front_shiny: at(`other/showdown/shiny/${id}.gif`),
        back_shiny: at(`other/showdown/back/shiny/${id}.gif`),
        front_female: f(`other/showdown/female/${id}.gif`),
        back_female: f(`other/showdown/back/female/${id}.gif`),
        front_shiny_female: f(`other/showdown/shiny/female/${id}.gif`),
        back_shiny_female: f(`other/showdown/back/shiny/female/${id}.gif`),
      },
    },
    versions: {},
  };
}

export const itemSprite = (spriteBase: string, name: string) => `${slash(spriteBase)}sprites/items/${name}.png`;

/** PokeAPI's type badges: generation → version group → icons. */
export const typeSprites = (spriteBase: string, generation: string, versionGroup: string, id: number) => ({
  [generation]: {
    [versionGroup]: {
      name_icon: `${slash(spriteBase)}sprites/types/${generation}/${versionGroup}/${id}.png`,
      symbol_icon: `${slash(spriteBase)}sprites/types/${generation}/${versionGroup}/small/${id}.png`,
    },
  },
});

export const creatureCries = (criesBase: string, id: number) => ({
  latest: `${slash(criesBase)}cries/pokemon/latest/${id}.ogg`,
  legacy: null,
});

/** Shown where a picture is missing or doesn't load: a soft egg with a question mark. */
export const FALLBACK_SPRITE =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><ellipse cx="48" cy="86" rx="22" ry="4" fill="#000" opacity=".12"/><path d="M48 12c-17 0-28 24-28 42 0 17 12 28 28 28s28-11 28-28c0-18-11-42-28-42z" fill="#d9e2e0" stroke="#8a9a97" stroke-width="3"/><path d="M39 44a9 9 0 1 1 13 8c-3 2-4 3-4 7" fill="none" stroke="#6b7c79" stroke-width="5" stroke-linecap="round"/><circle cx="48" cy="69" r="3.5" fill="#6b7c79"/></svg>`,
  );
