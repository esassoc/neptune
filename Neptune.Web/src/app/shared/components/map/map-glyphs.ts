/**
 * The fonts the map can draw label text with. Each is a folder of glyph ranges under src/assets/glyphs,
 * built by tools/build-map-glyphs.mjs. A layer whose `text-font` names anything else draws no text, and
 * MapLibre says nothing about it, so the style check holds every style to this list.
 */
export const MAP_FONT_BOLD_ITALIC = "Lato Bold Italic";

export const MAP_GLYPH_FONT_STACKS: readonly string[] = [MAP_FONT_BOLD_ITALIC];

/**
 * The map style's `glyphs` URL: MapLibre fills in the font stack and the range. The braces must reach
 * MapLibre as they are, so they are added after the URL is resolved.
 */
export function mapGlyphsUrl(baseURI: string): string {
    return `${new URL("assets/glyphs/", baseURI).href}{fontstack}/{range}.pbf`;
}
