import type { OwnedCreature } from "@/data/creatures";
import type { PokemonForm, Sprites } from "../dex/format";

// Which picture a creature gets: female, shiny, form (pure; the hooks are in shared.tsx).

export type FourSprites = { front_default: string | null; front_shiny: string | null; back_default: string | null; back_shiny: string | null };

/**
 * A variety's pictures for this creature: the female ones where the species looks different
 * (`front_female`…, null for most), a form's own where it has a form that isn't the default.
 */
export function creatureSprites(sprites: Sprites, gender: OwnedCreature["gender"], form?: PokemonForm["sprites"] | null): FourSprites {
  const female = gender === "female";
  const base: FourSprites = {
    front_default: (female && sprites.front_female) || sprites.front_default,
    front_shiny: (female && sprites.front_shiny_female) || sprites.front_shiny,
    back_default: (female && sprites.back_female) || sprites.back_default,
    back_shiny: (female && sprites.back_shiny_female) || sprites.back_shiny,
  };
  if (!form?.front_default) return base;
  return {
    front_default: form.front_default,
    front_shiny: form.front_shiny,
    back_default: form.back_default ?? base.back_default,
    back_shiny: form.back_shiny ?? (form.back_default ? null : base.back_shiny),
  };
}

/** Its big picture: the artwork (shiny or female where there is one), else its sprite. Forms have no artwork. */
export function creatureArtwork(sprites: Sprites, c: Pick<OwnedCreature, "shiny" | "gender">, form?: PokemonForm["sprites"] | null): { src: string | null; pixel: boolean } {
  if (form?.front_default) return { src: (c.shiny && form.front_shiny) || form.front_default, pixel: true };
  const other = sprites.other;
  const female = c.gender === "female" && (sprites.front_female || sprites.front_shiny_female);
  const art = female
    ? c.shiny
      ? other?.home?.front_shiny_female
      : other?.home?.front_female
    : c.shiny
      ? (other?.["official-artwork"]?.front_shiny ?? other?.home?.front_shiny)
      : other?.["official-artwork"]?.front_default;
  if (art) return { src: art, pixel: false };
  const small = creatureSprites(sprites, c.gender);
  return { src: (c.shiny && small.front_shiny) || small.front_default, pixel: true };
}

