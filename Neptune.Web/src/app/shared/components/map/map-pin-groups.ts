/**
 * The property each point carries to the map: its place in the list the page gave. The map hands points
 * back from its tiles with rounded positions and re-encoded properties, so this number is how a point on
 * the map is matched to the one the page supplied.
 */
export const PIN_INDEX_PROPERTY = "__pinIndex";

/** A copy of the data in which every feature carries `PIN_INDEX_PROPERTY`. The data itself is not changed. */
export function withPinIndex(data: GeoJSON.FeatureCollection): GeoJSON.FeatureCollection {
    return {
        type: "FeatureCollection",
        features: data.features.map((feature, index) => ({ ...feature, properties: { ...(feature.properties ?? {}), [PIN_INDEX_PROPERTY]: index } })),
    };
}

/** A cluster as the map reports it: how many points it holds, and where it is. */
export interface ClusterSighting {
    pointCount: number;
    coordinates: readonly [number, number];
}

/**
 * Whether two sightings are of the same cluster: the same number of points in the same place. A cluster's
 * id alone does not say so, because the map reuses ids when it is given a new list of points.
 *
 * The place is compared within `toleranceDegrees`, not exactly: the map reports a cluster's position
 * rounded to the tile it was read from, so one cluster can come back a hair apart from itself.
 */
export function isSameCluster(a: ClusterSighting, b: ClusterSighting, toleranceDegrees: number): boolean {
    return (
        a.pointCount === b.pointCount &&
        Math.abs(a.coordinates[0] - b.coordinates[0]) <= toleranceDegrees &&
        Math.abs(a.coordinates[1] - b.coordinates[1]) <= toleranceDegrees
    );
}

/** The points that share one position, drawn as one pin. */
export interface PinGroup {
    /** Stable for as long as the same points are in the group, so a pin on the map can be kept between updates. */
    key: string;
    coordinates: [number, number];
    features: GeoJSON.Feature<GeoJSON.Point>[];
}

/**
 * The points at the given places in the list, gathered by position. Points with the same coordinates would
 * draw as pins exactly on top of each other at any zoom, so they share one pin, whose popup lists them all.
 * A place that is listed twice, or that holds no point, counts once or not at all.
 */
export function groupPinsByPosition(data: GeoJSON.FeatureCollection, indices: Iterable<number>): PinGroup[] {
    const byPosition = new Map<string, { coordinates: [number, number]; indices: number[] }>();
    for (const index of [...new Set(indices)].sort((a, b) => a - b)) {
        const feature = data.features[index];
        if (!feature || feature.geometry?.type !== "Point") {
            continue;
        }
        const [longitude, latitude] = feature.geometry.coordinates;
        const position = `${longitude}|${latitude}`;
        const group = byPosition.get(position) ?? { coordinates: [longitude, latitude], indices: [] };
        group.indices.push(index);
        byPosition.set(position, group);
    }
    return [...byPosition.values()].map((group) => ({
        key: group.indices.join(","),
        coordinates: group.coordinates,
        features: group.indices.map((index) => data.features[index] as GeoJSON.Feature<GeoJSON.Point>),
    }));
}

/** A point's id as text, so that 12 and "12" name the same record. Null when it has none. */
function idOf(feature: GeoJSON.Feature | undefined, idProperty: string): string | null {
    const value = feature?.properties?.[idProperty];
    return value === null || value === undefined || value === "" ? null : String(value);
}

/**
 * The point whose `idProperty` is `id`: the record picked in a grid, to find its pin. Null when the list has
 * no such point, or the record has no position.
 */
export function findPinByID(data: GeoJSON.FeatureCollection | null, idProperty: string | null, id: number | string | null): GeoJSON.Feature<GeoJSON.Point> | null {
    if (!data || !idProperty || id === null || id === "") {
        return null;
    }
    const wanted = String(id);
    const found = data.features.find((feature) => feature.geometry?.type === "Point" && idOf(feature, idProperty) === wanted);
    return (found as GeoJSON.Feature<GeoJSON.Point> | undefined) ?? null;
}

/** Whether one of the points sharing a pin is the one with this id. */
export function pinGroupHoldsID(group: PinGroup, idProperty: string | null, id: number | string | null): boolean {
    if (!idProperty || id === null || id === "") {
        return false;
    }
    const wanted = String(id);
    return group.features.some((feature) => idOf(feature, idProperty) === wanted);
}

/** The id a click on a pin picks: the first of its points that has one. Null when none does. */
export function pinGroupID(group: PinGroup, idProperty: string | null): number | string | null {
    if (!idProperty) {
        return null;
    }
    for (const feature of group.features) {
        const value = feature.properties?.[idProperty];
        if (idOf(feature, idProperty) !== null) {
            return value as number | string;
        }
    }
    return null;
}
