import { bbox } from "@turf/turf";

/** [west, south, east, north] in longitude/latitude. */
export type MapBounds = [number, number, number, number];

/** How far a view reaches past the outermost point on each side, in degrees (about 100 metres). */
export const POINT_VIEW_MARGIN_DEGREES = 0.001;

export function isSameMapBounds(first: MapBounds | null | undefined, second: MapBounds | null | undefined): boolean {
    if (!first || !second) {
        return first === second;
    }
    return first.every((value, index) => value === second[index]);
}

/**
 * Reads a box written as "west,south,east,north", which is how the API writes a record's bounding box
 * (it calls the four Left, Bottom, Right and Top). Null for anything else, and for a record with no shape.
 */
export function parseMapBounds(text: string | null | undefined): MapBounds | null {
    if (!text) {
        return null;
    }
    const parts = text.split(",").map((part) => (part.trim() === "" ? NaN : Number(part)));
    if (parts.length !== 4 || !parts.every(Number.isFinite)) {
        return null;
    }
    const [west, south, east, north] = parts;
    return west <= east && south <= north ? [west, south, east, north] : null;
}

/**
 * The smallest box that holds every point, with a margin around it so that one point, or several in a row,
 * still make a box with some area. Null when there are no points.
 */
export function boundsOfPoints(points: readonly { longitude: number; latitude: number }[], marginDegrees = POINT_VIEW_MARGIN_DEGREES): MapBounds | null {
    const located = points.filter((point) => Number.isFinite(point.longitude) && Number.isFinite(point.latitude));
    if (located.length === 0) {
        return null;
    }
    const longitudes = located.map((point) => point.longitude);
    const latitudes = located.map((point) => point.latitude);
    return [Math.min(...longitudes) - marginDegrees, Math.min(...latitudes) - marginDegrees, Math.max(...longitudes) + marginDegrees, Math.max(...latitudes) + marginDegrees];
}

/** The box around some GeoJSON (a geometry, a feature or a collection). Null when it holds no coordinates. */
export function boundsOfGeoJSON(geojson: GeoJSON.GeoJSON | null | undefined): MapBounds | null {
    if (!geojson) {
        return null;
    }
    try {
        const [west, south, east, north] = bbox(geojson);
        return [west, south, east, north].every(Number.isFinite) ? [west, south, east, north] : null;
    } catch {
        // GeoJSON too malformed to walk has no box.
        return null;
    }
}

/**
 * The box in one of the API's BoundingBoxDto values. Some of those are written with Left and Right the
 * wrong way round (the larger longitude in Left), so the sides are sorted here and not trusted by name.
 * A box that is a single point is given some room. Null when a side is missing.
 */
export function boundsOfBoundingBox(box: { Left?: number | null; Bottom?: number | null; Right?: number | null; Top?: number | null } | null | undefined): MapBounds | null {
    if (!box || ![box.Left, box.Bottom, box.Right, box.Top].every(Number.isFinite)) {
        return null;
    }
    const west = Math.min(box.Left!, box.Right!);
    const east = Math.max(box.Left!, box.Right!);
    const south = Math.min(box.Bottom!, box.Top!);
    const north = Math.max(box.Bottom!, box.Top!);
    if (west === east && south === north) {
        return boundsOfPoints([{ longitude: west, latitude: south }]);
    }
    return [west, south, east, north];
}
