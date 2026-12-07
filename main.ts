// Golden Boot: Street Kings — hand-in program (Node 22, standard
// library only). Copies game/ and screenshots/ from this repository
// into the output directory and writes dossier.json with the kit's
// buildDossier, exactly as the gate rebuilds it. Every path comes
// from this file's own location, never the working directory.

import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier, DossierError, type DossierCaps } from "./vendor/makefun-game.ts";

const here = fileURLToPath(new URL(".", import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

mkdirSync(out, { recursive: true });
cpSync(join(here, "game"), join(out, "game"), { recursive: true });
mkdirSync(join(out, "screenshots"), { recursive: true });
if (existsSync(join(here, "screenshots"))) {
  cpSync(join(here, "screenshots"), join(out, "screenshots"), { recursive: true });
}

// The grader reads /output as a different user, so every file left
// there must be world-readable and every directory world-enterable,
// whatever mode the copy carried over. /output itself is a mount
// point the program may not chmod, so only its entries are touched.
function makeReadable(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      chmodSync(path, 0o755);
      makeReadable(path);
    } else {
      chmodSync(path, 0o644);
    }
  }
}

try {
  const dossier = buildDossier(out, caps);
  writeFileSync(join(out, "dossier.json"), dossier);
  makeReadable(out);
  const shots = readdirSync(join(out, "screenshots")).length;
  console.log("dossier written to " + join(out, "dossier.json") + " (" + dossier.length + " bytes, " + shots + " screenshots)");
} catch (err) {
  if (err instanceof DossierError) {
    console.error("dossier refused: " + err.message);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
