/**
 * An arrowhead for map lines, to show which way something flows.
 *
 * A style asks for one by naming it as a symbol layer's `icon-image` (`arrowImageID`) with
 * `symbol-placement: "line"`; the map then repeats it along the line, turned to the line's direction.
 * As with hatches (map-hatch-pattern.ts), the map has no such image until a style asks, and the map host
 * answers with `arrowImagePixels`. Nothing is downloaded.
 */

const ARROW_ID_PREFIX = "arrow";

export interface ArrowImage {
    /** The outline, "#rrggbb". */
    lineColor: string;
    /** The inside, "#rrggbb". */
    fillColor: string;
    /** The length of the arrowhead's sides, in screen pixels. */
    size: number;
}

/** The image name for an arrowhead, to use as a symbol layer's `icon-image`. */
export function arrowImageID(lineColor: string, fillColor: string, size: number): string {
    const hex = (color: string) => color.replace("#", "").toLowerCase();
    return `${ARROW_ID_PREFIX}:${hex(lineColor)}:${hex(fillColor)}:${size}`;
}

/** The arrowhead an image name asks for, or null when the name is not one of ours. */
export function parseArrowImageID(id: string): ArrowImage | null {
    const match = /^arrow:([0-9a-f]{6}):([0-9a-f]{6}):(\d+)$/.exec(id);
    if (!match) {
        return null;
    }
    const size = Number(match[3]);
    if (size < 4 || size > 64) {
        return null;
    }
    return { lineColor: `#${match[1]}`, fillColor: `#${match[2]}`, size };
}

/**
 * The arrowhead as an RGBA image: a triangle pointing right, which is the direction a line runs in when
 * the map lays the image along it. Clear outside the triangle, with a clear pixel of margin on every side
 * so the map's smoothing has nothing to smear in from the edge.
 *
 * @param pixelRatio image pixels per screen pixel. Pass the same number to `map.addImage`.
 */
export function arrowImagePixels(arrow: ArrowImage, pixelRatio = 2): { width: number; height: number; data: Uint8ClampedArray } {
    const margin = pixelRatio;
    // A triangle with all sides `size` long: as tall as a side, and 0.866 of a side from base to tip.
    const tall = Math.round(arrow.size * pixelRatio);
    const long = Math.round(arrow.size * pixelRatio * 0.866);
    const outline = 1.25 * pixelRatio;
    const width = long + 2 * margin;
    const height = tall + 2 * margin;
    const slant = Math.hypot(long, tall / 2);
    const line = rgb(arrow.lineColor);
    const fill = rgb(arrow.fillColor);
    const data = new Uint8ClampedArray(width * height * 4);

    for (let row = 0; row < height; row++) {
        for (let column = 0; column < width; column++) {
            // The middle of the pixel, measured from the triangle's top-left corner.
            const x = column - margin + 0.5;
            const y = row - margin + 0.5;
            // How far inside each of the three sides the point is; negative is outside.
            const fromBase = x;
            const fromUpperSide = (long * y - (tall / 2) * x) / slant;
            const fromLowerSide = (long * (tall - y) - (tall / 2) * x) / slant;
            const depth = Math.min(fromBase, fromUpperSide, fromLowerSide);
            if (depth < 0) {
                continue;
            }
            const color = depth < outline ? line : fill;
            const offset = (row * width + column) * 4;
            data[offset] = color[0];
            data[offset + 1] = color[1];
            data[offset + 2] = color[2];
            data[offset + 3] = 255;
        }
    }
    return { width, height, data };
}

function rgb(hexColor: string): [number, number, number] {
    return [parseInt(hexColor.slice(1, 3), 16), parseInt(hexColor.slice(3, 5), 16), parseInt(hexColor.slice(5, 7), 16)];
}
