import { arrowImagePixels, parseArrowImageID } from "src/app/shared/components/map/map-arrow-image";
import { hatchPatternPixels, parseHatchPatternID } from "src/app/shared/components/map/map-hatch-pattern";

/**
 * The pictures map styles draw with: hatches (map-hatch-pattern.ts) and arrowheads (map-arrow-image.ts).
 * A style names one in `fill-pattern` or `icon-image`, and the name says how to draw it, so nothing is
 * downloaded and nothing has to be registered by hand.
 *
 * The picture must be on the map before a layer that names it is added. A map tile built while the picture
 * was missing keeps no pattern, and stays that way until the tile is fetched again, so a layer whose
 * picture arrived late shows its first screen of shapes unfilled.
 */

/** Drawn at twice screen resolution, so they stay crisp on a high-density display. */
export const STYLE_IMAGE_PIXEL_RATIO = 2;

interface StyleImage {
    width: number;
    height: number;
    data: Uint8ClampedArray;
}

/** The part of a MapLibre map this file uses. */
interface StyleImageMap {
    hasImage(id: string): boolean;
    addImage(id: string, image: StyleImage, options: { pixelRatio: number }): unknown;
}

/** The picture a name asks for, or null when the name is not a hatch or an arrowhead. */
export function drawStyleImage(id: string): StyleImage | null {
    const hatch = parseHatchPatternID(id);
    if (hatch) {
        return hatchPatternPixels(hatch, STYLE_IMAGE_PIXEL_RATIO);
    }
    const arrow = parseArrowImageID(id);
    return arrow ? arrowImagePixels(arrow, STYLE_IMAGE_PIXEL_RATIO) : null;
}

function isStyleImageID(text: string): boolean {
    return parseHatchPatternID(text) !== null || parseArrowImageID(text) !== null;
}

/**
 * Every hatch and arrowhead named anywhere in some style layers' paint and layout, each once. A name can
 * sit deep inside an expression (a hatch chosen by a shape's score, say), so the whole of each is searched.
 */
export function styleImageIDs(layers: readonly { paint?: unknown; layout?: unknown }[]): string[] {
    const found = new Set<string>();
    const search = (value: unknown): void => {
        if (typeof value === "string") {
            if (isStyleImageID(value)) {
                found.add(value);
            }
        } else if (Array.isArray(value)) {
            value.forEach(search);
        } else if (value && typeof value === "object") {
            Object.values(value).forEach(search);
        }
    };
    for (const layer of layers) {
        search(layer.paint);
        search(layer.layout);
    }
    return [...found];
}

/** Puts on the map every picture these style layers name that it doesn't have yet. Call it before adding the layers. */
export function addStyleImages(map: StyleImageMap, layers: readonly { paint?: unknown; layout?: unknown }[]): void {
    for (const id of styleImageIDs(layers)) {
        if (!map.hasImage(id)) {
            const image = drawStyleImage(id);
            if (image) {
                map.addImage(id, image, { pixelRatio: STYLE_IMAGE_PIXEL_RATIO });
            }
        }
    }
}
