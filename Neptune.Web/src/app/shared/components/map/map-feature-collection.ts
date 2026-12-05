/**
 * A GeoJSON FeatureCollection from an API answer. The API sends one, but the generated client types these
 * endpoints as a list of features and, depending on how the answer is read, hands back the collection, a
 * bare list, or the text of either.
 */
export function asFeatureCollection(response: unknown): GeoJSON.FeatureCollection {
    const body = typeof response === "string" ? JSON.parse(response) : response;
    if (Array.isArray(body)) {
        return { type: "FeatureCollection", features: body as GeoJSON.Feature[] };
    }
    const features = (body as { features?: unknown } | null)?.features;
    return { type: "FeatureCollection", features: Array.isArray(features) ? (features as GeoJSON.Feature[]) : [] };
}
