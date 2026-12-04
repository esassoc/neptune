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
