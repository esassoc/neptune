/** A corner or an edge this close to the pointer, in pixels, takes the point. The Leaflet editors used the same distance. */
export const SNAP_PIXELS = 20;

/**
 * A run of corners a point can snap to, with the box it lies in so a pointer nowhere near it is ruled out
 * without measuring every corner. A ring repeats its first corner at the end, so its last edge is in the run.
 * A lone point is a run of one.
 */
export interface SnapLine {
    coordinates: GeoJSON.Position[];
    west: number;
    south: number;
    east: number;
    north: number;
}

export interface SnapView {
    /** Longitude and latitude to pixels on the map. */
    project: (longitude: number, latitude: number) => { x: number; y: number };
    /** Pixels on the map to longitude and latitude. */
    unproject: (x: number, y: number) => { lng: number; lat: number };
    /** How close, in pixels, the pointer has to be. */
    pixels?: number;
    /** Decimal places the answer is rounded to; the drawing tool refuses a coordinate with more than it was set up with. */
    precision?: number;
    /**
     * The size, in pixels, of the picture a lone point is drawn with: a pin standing on the point, centred
     * over it. A pointer anywhere on the picture is taken to the point, however far its top is from the point.
     */
    pointPicture?: { width: number; height: number };
}

export function snapLineOf(coordinates: readonly GeoJSON.Position[]): SnapLine | null {
    const usable = coordinates.filter((position) => Number.isFinite(position[0]) && Number.isFinite(position[1]));
    if (usable.length === 0) {
        return null;
    }
    const line: SnapLine = { coordinates: usable, west: Infinity, south: Infinity, east: -Infinity, north: -Infinity };
    for (const [longitude, latitude] of usable) {
        line.west = Math.min(line.west, longitude);
        line.east = Math.max(line.east, longitude);
        line.south = Math.min(line.south, latitude);
        line.north = Math.max(line.north, latitude);
    }
    return line;
}

/** Every outline, line and point of a shape as runs to snap to. A polygon's holes count: they are edges too. */
export function snapLinesOfGeometry(geometry: GeoJSON.Geometry | null | undefined): SnapLine[] {
    if (!geometry) {
        return [];
    }
    const runs: GeoJSON.Position[][] = [];
    switch (geometry.type) {
        case "Point":
            runs.push([geometry.coordinates]);
            break;
        case "MultiPoint":
            geometry.coordinates.forEach((position) => runs.push([position]));
            break;
        case "LineString":
            runs.push(geometry.coordinates);
            break;
        case "MultiLineString":
        case "Polygon":
            runs.push(...geometry.coordinates);
            break;
        case "MultiPolygon":
            geometry.coordinates.forEach((polygon) => runs.push(...polygon));
            break;
        case "GeometryCollection":
            return geometry.geometries.flatMap(snapLinesOfGeometry);
    }
    return runs.map(snapLineOf).filter((line): line is SnapLine => line !== null);
}

export function snapLinesOfFeatures(shapes: GeoJSON.FeatureCollection | null | undefined): SnapLine[] {
    return (shapes?.features ?? []).flatMap((feature) => snapLinesOfGeometry(feature.geometry));
}

function round(value: number, precision: number | undefined): number {
    return precision == null ? value : Number(value.toFixed(precision));
}

/**
 * Where a point at `pointer` (pixels on the map) snaps to: the nearest corner within reach, or failing that
 * the nearest spot on an edge within reach. Undefined when nothing is close enough, and the point stays
 * where the pointer is.
 *
 * A corner wins over an edge even when the edge is nearer, so two shapes meant to share a corner end up
 * sharing it and not a spot a pixel along from it.
 *
 * A pin's point within reach is a corner like any other: of a pin and an outline's corner both within reach,
 * the nearer wins. A pin whose point is out of reach but whose picture is under the pointer (`pointPicture`)
 * comes between corners and edges: it loses to any corner within reach and wins over an edge.
 */
export function snapPosition(pointer: { x: number; y: number }, lines: readonly SnapLine[], view: SnapView): GeoJSON.Position | undefined {
    const pixels = view.pixels ?? SNAP_PIXELS;
    const picture = view.pointPicture;
    // A pin's point lies under its picture, so the reach goes further down, and as wide as half the picture.
    const beside = Math.max(pixels, (picture?.width ?? 0) / 2);
    const below = Math.max(pixels, picture?.height ?? 0);

    // The pointer's reach as a box in longitude and latitude. All four corners are taken, so a rotated map is covered too.
    const reach = [
        view.unproject(pointer.x - beside, pointer.y - pixels),
        view.unproject(pointer.x + beside, pointer.y - pixels),
        view.unproject(pointer.x + beside, pointer.y + below),
        view.unproject(pointer.x - beside, pointer.y + below),
    ];
    const west = Math.min(...reach.map((corner) => corner.lng));
    const east = Math.max(...reach.map((corner) => corner.lng));
    const south = Math.min(...reach.map((corner) => corner.lat));
    const north = Math.max(...reach.map((corner) => corner.lat));

    let corner: GeoJSON.Position | undefined;
    let cornerDistance = Infinity;
    let pin: GeoJSON.Position | undefined;
    let pinDistance = Infinity;
    let onEdge: GeoJSON.Position | undefined;
    let edgeDistance = Infinity;

    for (const line of lines) {
        if (line.east < west || line.west > east || line.north < south || line.south > north) {
            continue;
        }
        let previous: { x: number; y: number } | null = null;
        for (let index = 0; index < line.coordinates.length; index++) {
            const position = line.coordinates[index];
            const point = view.project(position[0], position[1]);

            const toCorner = Math.hypot(pointer.x - point.x, pointer.y - point.y);
            if (toCorner <= pixels && toCorner < cornerDistance) {
                corner = position;
                cornerDistance = toCorner;
            }

            // A lone point is a pin: its picture stands on the point, and the pointer may be anywhere on it.
            if (picture && line.coordinates.length === 1 && toCorner < pinDistance) {
                const isOnPicture = Math.abs(pointer.x - point.x) <= picture.width / 2 && pointer.y <= point.y && pointer.y >= point.y - picture.height;
                if (isOnPicture) {
                    pin = position;
                    pinDistance = toCorner;
                }
            }

            if (previous) {
                const dx = point.x - previous.x;
                const dy = point.y - previous.y;
                const lengthSquared = dx * dx + dy * dy;
                // How far along the edge the nearest spot to the pointer lies: 0 at one corner, 1 at the other.
                const along = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((pointer.x - previous.x) * dx + (pointer.y - previous.y) * dy) / lengthSquared));
                const toEdge = Math.hypot(pointer.x - (previous.x + along * dx), pointer.y - (previous.y + along * dy));
                if (toEdge <= pixels && toEdge < edgeDistance) {
                    // The spot is read back from its pixel, so it lies on the edge as the map draws it. An edge is
                    // drawn straight in pixels, which on a map is not evenly spaced in latitude.
                    const spot = view.unproject(previous.x + along * dx, previous.y + along * dy);
                    onEdge = [spot.lng, spot.lat];
                    edgeDistance = toEdge;
                }
            }
            previous = point;
        }
    }

    const snapped = corner ?? pin ?? onEdge;
    return snapped ? [round(snapped[0], view.precision), round(snapped[1], view.precision)] : undefined;
}
