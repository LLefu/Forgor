import { describe, expect, it } from "vitest";
import { creatureArtwork, creatureSprites } from "./pictures";

const sprites = {
  front_default: "m.png",
  back_default: "m-back.png",
  front_shiny: "m-shiny.png",
  back_shiny: "m-back-shiny.png",
  front_female: "f.png",
  back_female: "f-back.png",
  front_shiny_female: "f-shiny.png",
  back_shiny_female: null,
  other: {
    "official-artwork": { front_default: "art.png", front_shiny: "art-shiny.png" },
    home: { front_default: "home.png", front_shiny: "home-shiny.png", front_female: "home-f.png", front_shiny_female: "home-f-shiny.png" },
  },
};
const plain = { ...sprites, front_female: null, back_female: null, front_shiny_female: null };

describe("a creature's pictures", () => {
  it("are the female ones where the species has them, else the usual ones", () => {
    expect(creatureSprites(sprites, "female")).toEqual({ front_default: "f.png", front_shiny: "f-shiny.png", back_default: "f-back.png", back_shiny: "m-back-shiny.png" });
    expect(creatureSprites(sprites, "male").front_default).toBe("m.png");
    expect(creatureSprites(plain, "female").front_shiny).toBe("m-shiny.png");
  });

  it("are a form's own where it has a form, shiny included", () => {
    const form = { front_default: "form.png", back_default: null, front_shiny: "form-shiny.png", back_shiny: null };
    expect(creatureSprites(sprites, null, form)).toEqual({ front_default: "form.png", front_shiny: "form-shiny.png", back_default: "m-back.png", back_shiny: "m-back-shiny.png" });
    expect(creatureArtwork(sprites, { shiny: true, gender: null }, form)).toEqual({ src: "form-shiny.png", pixel: true });
  });

  it("use the artwork: shiny, and Home's female one where she looks different", () => {
    expect(creatureArtwork(sprites, { shiny: false, gender: "male" })).toEqual({ src: "art.png", pixel: false });
    expect(creatureArtwork(sprites, { shiny: true, gender: "male" })).toEqual({ src: "art-shiny.png", pixel: false });
    expect(creatureArtwork(sprites, { shiny: false, gender: "female" })).toEqual({ src: "home-f.png", pixel: false });
    expect(creatureArtwork(sprites, { shiny: true, gender: "female" })).toEqual({ src: "home-f-shiny.png", pixel: false });
    expect(creatureArtwork(plain, { shiny: false, gender: "female" })).toEqual({ src: "art.png", pixel: false });
    // No artwork at all (the starter set's own API): the sprite.
    expect(creatureArtwork({ ...plain, other: undefined }, { shiny: true, gender: null })).toEqual({ src: "m-shiny.png", pixel: true });
  });
});
