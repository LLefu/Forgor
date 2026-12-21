// The game's name, set when Forgor is built (never in the public repo): FORGOR_GAME_NAME, a GitHub
// secret for releases (release.yml), locally ~/.tauri/forgor-game.json (read by vite.config.ts).
// Forgor only uses it for the plugin's own name and description: the game itself (its bundle,
// built in the crinkle repo) has the name and its data's address baked in.
//
// The name is one word for one and for many ("a wild crinkle", "3 crinkle wait"): every text a
// player reads uses it instead of "creature"/"creatures". Ids, storage keys and tables keep
// `creatures`, so renaming never touches a save.

declare const __GAME_NAME__: string | undefined;

const built = (typeof __GAME_NAME__ === "string" ? __GAME_NAME__ : "").trim();

/** The name in lower case, as inside a sentence ("a wild crinkle"). Without a build value: "creature". */
export const NAME = (built || "creature").toLowerCase();
/** The name with a capital, as a title or the start of a sentence ("Crinkle"). */
export const Name = NAME.charAt(0).toUpperCase() + NAME.slice(1);
/** "a" or "an" for the name ("a crinkle", "an otter"). */
export const A_NAME = `${/^[aeiou]/.test(NAME) ? "an" : "a"} ${NAME}`;
/** The same at the start of a sentence. */
export const A_NAME_START = A_NAME.charAt(0).toUpperCase() + A_NAME.slice(1);

