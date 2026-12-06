/**
 * A shape taken apart into its rings and put back together.
 *
 * terra-draw edits a polygon's one outline and refuses a polygon with holes, so `MapDrawService` gives it
 * every ring as a polygon of its own, each remembering which part of the shape it belongs to and whether it
 * is that part's outline or one of its holes. Kept apart from the service so it can be tested without a map.
 */

type RingGeometry = GeoJSON.Polygon | GeoJSON.MultiPolygon;

/** One ring of a shape. */
export interface DrawRing {
    /** Which polygon of the shape the ring belongs to; null for a polygon drawn since the shape was loaded. */
    part: number | null;
    /** 0 for the polygon's outline, 1 and up for its holes. */
    ring: number;
    coordinates: GeoJSON.Position[];
}

/** The ring's area, in the square of whatever its coordinates are in. Only good for telling a larger ring from a smaller one. */
export function ringArea(coordinates: readonly GeoJSON.Position[]): number {
    let twiceArea = 0;
    for (let index = 0; index < coordinates.length - 1; index++) {
        twiceArea += coordinates[index][0] * coordinates[index + 1][1] - coordinates[index + 1][0] * coordinates[index][1];
    }
    return Math.abs(twiceArea) / 2;
}

/** Whether the point is inside the ring. A point exactly on the ring's edge may come out either way. */
export function isInsideRing(point: GeoJSON.Position, coordinates: readonly GeoJSON.Position[]): boolean {
    const [x, y] = point;
    let inside = false;
    for (let index = 0, previous = coordinates.length - 1; index < coordinates.length; previous = index++) {
        const [x1, y1] = coordinates[index];
        const [x2, y2] = coordinates[previous];
        if (y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) {
            inside = !inside;
        }
    }
    return inside;
}

/**
 * Of a shape's rings, the one a click means: the smallest ring the click is inside, or beside. A hole lies
 * inside its outline, so a click in a hole is inside both and the hole, the smaller, is the one meant.
 * "Beside" is the caller's to say (so many pixels from the ring's edge); it is what lets a hole with no
 * width, a sliver, be picked at all. Null when the click is in or beside none of them.
 */
export function ringUnderClick<T extends { coordinates: readonly GeoJSON.Position[] }>(rings: readonly T[], point: GeoJSON.Position, isBeside: (ring: T) => boolean): T | null {
    let picked: T | null = null;
    let pickedArea = Number.POSITIVE_INFINITY;
    for (const ring of rings) {
        const area = ringArea(ring.coordinates);
        if (area < pickedArea && (isInsideRing(point, ring.coordinates) || isBeside(ring))) {
            picked = ring;
            pickedArea = area;
        }
    }
    return picked;
}

/** Every ring of the shape, outlines and holes alike, in the shape's own order. */
export function ringsOfGeometry(geometry: RingGeometry): DrawRing[] {
    const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
    return polygons.flatMap((rings, part) => rings.map((coordinates, ring) => ({ part, ring, coordinates })));
}

/**
 * The rings as one shape again: a Polygon when they make one polygon, a MultiPolygon when they make
 * several. Each part's outline comes first and its holes after, in their numbered order; a ring with no part
 * is a polygon by itself. A hole whose outline is gone is left out. Null when there is no outline at all.
 */
export function geometryOfRings(rings: readonly DrawRing[]): RingGeometry | null {
    const loadedParts = new Map<number, DrawRing[]>();
    const polygons: (DrawRing[] | DrawRing)[] = [];
    for (const ring of rings) {
        if (ring.part == null) {
            polygons.push(ring);
            continue;
        }
        let part = loadedParts.get(ring.part);
        if (!part) {
            part = [];
            loadedParts.set(ring.part, part);
            polygons.push(part);
        }
        part.push(ring);
    }

    const coordinates: GeoJSON.Position[][][] = [];
    for (const polygon of polygons) {
        if (!Array.isArray(polygon)) {
            coordinates.push([polygon.coordinates]);
            continue;
        }
        const ordered = [...polygon].sort((first, second) => first.ring - second.ring);
        if (ordered[0].ring !== 0) {
            continue;
        }
        coordinates.push(ordered.map((ring) => ring.coordinates));
    }

    if (coordinates.length === 0) {
        return null;
    }
    return coordinates.length === 1 ? { type: "Polygon", coordinates: coordinates[0] } : { type: "MultiPolygon", coordinates };
}
