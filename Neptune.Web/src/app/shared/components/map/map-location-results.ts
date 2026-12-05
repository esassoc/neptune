import { boundsOfPoints, MapBounds, POINT_VIEW_MARGIN_DEGREES } from "src/app/shared/components/map/map-bounds";

/** One place a location search found. */
export interface LocationSearchResult {
    id: string;
    /** The place's full name, as plain text. */
    name: string;
    /** Where the map goes when the place is picked. */
    bounds: MapBounds;
}

/**
 * The places in a search service's answer (GeoJSON features, each with a `bbox` and a `display_name`).
 * A place with no usable box is put on its point; one with neither a box nor a point, or no name, is left out.
 */
export function toLocationSearchResults(response: unknown): LocationSearchResult[] {
    const features = (response as { features?: unknown } | null)?.features;
    if (!Array.isArray(features)) {
        return [];
    }
    const results: LocationSearchResult[] = [];
    features.forEach((feature: GeoJSON.Feature | null, index) => {
        const name = String(feature?.properties?.["display_name"] ?? "").trim();
        const bounds = boundsOfFeature(feature);
        if (name && bounds) {
            results.push({ id: String(feature?.properties?.["place_id"] ?? index), name, bounds });
        }
    });
    return results;
}

function boundsOfFeature(feature: GeoJSON.Feature | null): MapBounds | null {
    const box = feature?.bbox;
    if (Array.isArray(box) && box.length === 4 && box.every(Number.isFinite)) {
        const [west, south, east, north] = box;
        if (west < east && south < north) {
            return [west, south, east, north];
        }
        if (west === east && south === north) {
            return boundsOfPoints([{ longitude: west, latitude: south }], POINT_VIEW_MARGIN_DEGREES);
        }
    }
    const geometry = feature?.geometry;
    if (geometry?.type === "Point") {
        return boundsOfPoints([{ longitude: geometry.coordinates[0], latitude: geometry.coordinates[1] }], POINT_VIEW_MARGIN_DEGREES);
    }
    return null;
}
