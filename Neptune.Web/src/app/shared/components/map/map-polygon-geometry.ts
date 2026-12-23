import type { MapDrawGeometry } from "src/app/shared/components/map/map-draw.service";

/**
 * Getting a record's shape into and out of `map-polygon-editor`, which holds one Polygon or MultiPolygon.
 * The API hands shapes over in several wrappings (a feature collection, a feature, a bare geometry, the
 * text of any of those) and takes them back as a feature.
 */

function polygonPartsOf(geojson: GeoJSON.GeoJSON | null | undefined): GeoJSON.Position[][][] {
    if (!geojson || typeof geojson !== "object") {
        return [];
    }
    switch (geojson.type) {
        case "FeatureCollection":
            return (geojson.features ?? []).flatMap((feature) => polygonPartsOf(feature));
        case "Feature":
            return polygonPartsOf(geojson.geometry);
        case "GeometryCollection":
            return (geojson.geometries ?? []).flatMap((geometry) => polygonPartsOf(geometry));
        case "Polygon":
            return geojson.coordinates?.length ? [geojson.coordinates] : [];
        case "MultiPolygon":
            return (geojson.coordinates ?? []).filter((polygon) => polygon?.length);
        default:
            return [];
    }
}

/**
 * Every polygon in the GeoJSON as one geometry: a Polygon when there is one, a MultiPolygon when there are
 * several. Points and lines are left out. Null when it holds no polygon, or is text that isn't GeoJSON.
 */
export function polygonGeometryOf(geojson: GeoJSON.GeoJSON | string | null | undefined): MapDrawGeometry | null {
    let parsed: GeoJSON.GeoJSON | null | undefined;
    if (typeof geojson === "string") {
        try {
            parsed = JSON.parse(geojson) as GeoJSON.GeoJSON;
        } catch {
            return null;
        }
    } else {
        parsed = geojson;
    }
    const polygons = polygonPartsOf(parsed);
    if (polygons.length === 0) {
        return null;
    }
    return polygons.length === 1 ? { type: "Polygon", coordinates: polygons[0] } : { type: "MultiPolygon", coordinates: polygons };
}

/** How many corners the shape's outlines have, counting each ring's closing corner as GeoJSON does. Zero for anything but polygons. */
export function countPolygonCorners(geometry: GeoJSON.Geometry | null | undefined): number {
    return polygonPartsOf(geometry).reduce((total, polygon) => total + polygon.reduce((sum, ring) => sum + ring.length, 0), 0);
}

/** The shape as a GeoJSON feature, which is how the API's save endpoints take one. */
export function featureOfGeometry(geometry: MapDrawGeometry, properties: Record<string, unknown> = {}): GeoJSON.Feature<MapDrawGeometry> {
    return { type: "Feature", geometry, properties };
}
