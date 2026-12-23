/**
 * Diagonal hatching for map fills, the MapLibre stand-in for the GeoServer styles' `shape://slash` fill.
 *
 * A style asks for a hatch by naming it in `fill-pattern` (`hatchPatternID`). MapLibre has no such image,
 * so it asks the map for one, and the map host answers with `hatchPatternPixels`. Nothing is downloaded:
 * the pattern is a few hundred pixels worked out here.
 */

const HATCH_ID_PREFIX = "hatch";

export interface HatchPattern {
    /** "#rrggbb". */
    color: string;
    /** The pattern repeats every this many screen pixels. */
    size: number;
    /** Line thickness in screen pixels. */
    lineWidth: number;
}

/** The image name for a hatch, to use as a style's `fill-pattern`. */
export function hatchPatternID(color: string, size: number, lineWidth: number): string {
    return `${HATCH_ID_PREFIX}:${color.replace("#", "").toLowerCase()}:${size}:${lineWidth}`;
}

/** The hatch an image name asks for, or null when the name is not one of ours. */
export function parseHatchPatternID(id: string): HatchPattern | null {
    const match = /^hatch:([0-9a-f]{6}):(\d+):(\d+(?:\.\d+)?)$/.exec(id);
    if (!match) {
        return null;
    }
    const size = Number(match[2]);
    const lineWidth = Number(match[3]);
    if (size < 2 || size > 64 || lineWidth <= 0 || lineWidth >= size) {
        return null;
    }
    return { color: `#${match[1]}`, size, lineWidth };
}

/**
 * The hatch as a square RGBA image: lines rising left to right ("/"), transparent between. It tiles
 * without a seam, because a pixel is on a line by where `x + y` falls in each `size`.
 *
 * @param pixelRatio image pixels per screen pixel. Pass the same number to `map.addImage`.
 */
export function hatchPatternPixels(pattern: HatchPattern, pixelRatio = 2): { width: number; height: number; data: Uint8ClampedArray } {
    const side = Math.round(pattern.size * pixelRatio);
    // A line drawn at 45 degrees covers 1.414 times its thickness along a row of pixels.
    const band = Math.max(1, Math.round(pattern.lineWidth * pixelRatio * Math.SQRT2));
    const red = parseInt(pattern.color.slice(1, 3), 16);
    const green = parseInt(pattern.color.slice(3, 5), 16);
    const blue = parseInt(pattern.color.slice(5, 7), 16);
    const data = new Uint8ClampedArray(side * side * 4);
    for (let y = 0; y < side; y++) {
        for (let x = 0; x < side; x++) {
            if ((x + y) % side < band) {
                const offset = (y * side + x) * 4;
                data[offset] = red;
                data[offset + 1] = green;
                data[offset + 2] = blue;
                data[offset + 3] = 255;
            }
        }
    }
    return { width: side, height: side, data };
}

/** The same hatch as a CSS background, for a legend swatch. */
export function hatchPatternCss(color: string): string {
    return `repeating-linear-gradient(-45deg, ${color} 0 1.5px, transparent 1.5px 5px)`;
}
