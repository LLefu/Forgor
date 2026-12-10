// Bundled by scripts/adblock.mjs into the helper's JavaScriptCore context:
// turns a scriptlet name + arguments into its code, with AdGuard's own library.
import { scriptlets, SCRIPTLETS_VERSION } from "@adguard/scriptlets";

globalThis.forgorScriptletCode = (name, args) =>
  scriptlets.invoke({ engine: "safari-extension", name, args, version: SCRIPTLETS_VERSION, verbose: false }) || "";
