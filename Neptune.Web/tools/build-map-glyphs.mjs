// Builds the map's glyphs: the signed-distance-field font ranges MapLibre draws label text with (the parcel
// numbers on the Parcels layer). The basemaps are raster tiles with no glyphs of their own, so the app serves
// them itself from src/assets/glyphs/{fontstack}/{start}-{end}.pbf.
//
// The font is Lato, the app's own UI face, as Google Fonts serves it (the same source the app's stylesheet
// loads it from), under the SIL Open Font License (src/assets/glyphs/OFL.txt).
//
// The files are committed. Run this again only to add a font stack: add it to FONTS below and to
// MAP_GLYPH_FONT_STACKS in src/app/shared/components/map/map-glyphs.ts, which the style check reads.
//
// fontnik builds natively and has prebuilt binaries for Linux, not Windows, so run it in the devcontainer
// (or any Linux Node container), from the repository root:
//
//     mkdir -p /tmp/glyphtool && (cd /tmp/glyphtool && npm init -y && npm install fontnik@0.7.7)
//     FONTNIK_DIR=/tmp/glyphtool node Neptune.Web/tools/build-map-glyphs.mjs
//
// Every range is written, empty ones too, so a label with a character the font lacks draws without it rather
// than failing to fetch a range.

import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const require = createRequire(join(process.env.FONTNIK_DIR ?? dirname(fileURLToPath(import.meta.url)), "package.json"));
const fontnik = require("fontnik");
const range = promisify(fontnik.range);

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "../src/assets/glyphs");

/** The fontstack names the map style asks for, and the Google Fonts axis values that select each one. */
const FONTS = [{ stack: "Lato Bold Italic", italic: 1, weight: 700 }];

const LICENSE_URL = "https://raw.githubusercontent.com/google/fonts/main/ofl/lato/OFL.txt";

/**
 * Google Fonts serves TrueType to a browser too old for WOFF2; MapLibre's glyph builder (FreeType, through
 * fontnik) reads TrueType. One static file per style.
 */
async function trueTypeUrl({ italic, weight }) {
    const css = await fetchText(`https://fonts.googleapis.com/css2?family=Lato:ital,wght@${italic},${weight}`, { "User-Agent": "Mozilla/4.0" });
    const url = css.match(/url\((https:[^)]+\.ttf)\)/)?.[1];
    if (!url) {
        throw new Error(`No TrueType file for Lato ${italic ? "italic " : ""}${weight} in:\n${css}`);
    }
    return url;
}

async function fetchText(url, headers = {}) {
    const response = await fetch(url, { headers });
    if (!response.ok) {
        throw new Error(`${url}: ${response.status}`);
    }
    return response.text();
}

async function fetchBytes(url) {
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error(`${url}: ${response.status}`);
    }
    return Buffer.from(await response.arrayBuffer());
}

for (const font of FONTS) {
    const bytes = await fetchBytes(await trueTypeUrl(font));
    const folder = join(OUT, font.stack);
    await mkdir(folder, { recursive: true });
    for (let start = 0; start < 65536; start += 256) {
        const end = start + 255;
        await writeFile(join(folder, `${start}-${end}.pbf`), await range({ font: bytes, start, end }));
    }
    console.log(`${font.stack}: 256 ranges`);
}

await writeFile(join(OUT, "OFL.txt"), await fetchText(LICENSE_URL));
console.log(`Licence: ${LICENSE_URL}`);
