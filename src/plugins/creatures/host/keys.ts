/**
 * Where game versions are published, and the public half of the key that signs them (the private
 * half is the crinkle repo's GAME_SIGNING_KEY secret; a local copy in ~/.tauri/crinkle-game-signing.pem).
 * Changing the key means apps built before can't take updates anymore: never change it lightly.
 */
export const GAME_RELEASES = "https://raw.githubusercontent.com/LLefu/crinkle-releases/main/game";
export const GAME_PUBLIC_KEY = "f6f6cac3bbdf7fc152d9933c719ccd6ec1885dafbe41f8325a30484ffbd7a292";
