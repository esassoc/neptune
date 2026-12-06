import { circle } from "@turf/turf";
import { MapBounds } from "src/app/shared/components/map/map-bounds";
import { MapLayerStyleLayer, OVTA_SCORE_RULES } from "src/app/shared/components/map/map-layer-styles";
import { NearbyAssetDto } from "src/app/shared/generated/model/nearby-asset-dto";

/** The asset types drawn as their real shape. A BMP is a point and keeps a pin. */
export type ShapeAssetType = "WQMP" | "OVTA";

/** The feature attribute that holds each type's id in the map layer it is fetched from. */
export const SHAPE_ASSET_ID_ATTRIBUTE: Record<ShapeAssetType, string> = {
    WQMP: "WaterQualityManagementPlanID",
    OVTA: "OnlandVisualTrashAssessmentAreaID",
};

/** The pink WQMP boundaries are drawn in across the app. */
const WQMP_COLOR = "#de54b2";

const METERS_PER_DEGREE_LATITUDE = 111320;
/** How much further than the search radius the map shows, so the circle isn't hard against the frame. */
const VIEW_MARGIN = 1.25;

const SHAPE_FILL_OPACITY = 0.1;
/** A shape keeps its colour while hovered and deepens its fill, as the other maps do. */
const SHAPE_HOVER_FILL_OPACITY = 0.5;

export function assetKey(asset: NearbyAssetDto): string {
    return `${asset.AssetType}-${asset.AssetID}`;
}

export function isShapeAsset(asset: NearbyAssetDto): asset is NearbyAssetDto & { AssetType: ShapeAssetType } {
    return asset.AssetType === "WQMP" || asset.AssetType === "OVTA";
}

/** Where the panel's map opens: a little more than the search radius around the user. */
export function boundsAround(location: { latitude: number; longitude: number }, radiusMeters: number): MapBounds {
    const reach = radiusMeters * VIEW_MARGIN;
    const latitudeReach = reach / METERS_PER_DEGREE_LATITUDE;
    const longitudeReach = reach / (METERS_PER_DEGREE_LATITUDE * Math.cos((location.latitude * Math.PI) / 180));
    return [location.longitude - longitudeReach, location.latitude - latitudeReach, location.longitude + longitudeReach, location.latitude + latitudeReach];
}

/** The search radius around the user, as a shape to draw. */
export function radiusCircle(location: { latitude: number; longitude: number }, radiusMeters: number): GeoJSON.Feature<GeoJSON.Polygon> {
    return circle([location.longitude, location.latitude], radiusMeters, { units: "meters", steps: 64 });
}

/** An OVTA area's colour: that of its most recent score, and grey when it has never been assessed. */
function ovtaColor(score: unknown): string {
    const rule = OVTA_SCORE_RULES.find((x) => x.score !== null && x.score === score) ?? OVTA_SCORE_RULES.find((x) => x.score === null)!;
    return rule.color;
}

/** The shapes fetched for the rows' WQMPs and OVTA areas, each as the map layer returned them. */
export interface FetchedAssetShapes {
    WQMP: GeoJSON.FeatureCollection | null;
    OVTA: GeoJSON.FeatureCollection | null;
}

/**
 * What the map draws for the rows that are areas: each one's shape, in its colour, marked when its row or
 * the shape itself is hovered. `withoutShape` lists the rows whose shape did not come back (not fetched
 * yet, or the fetch failed), which fall back to a pin so no row is missing from the map.
 */
export function assetShapes(
    assets: readonly NearbyAssetDto[],
    fetched: FetchedAssetShapes,
    hoveredKey: string | null
): { shapes: GeoJSON.FeatureCollection; withoutShape: NearbyAssetDto[] } {
    const features: GeoJSON.Feature[] = [];
    const withoutShape: NearbyAssetDto[] = [];
    for (const asset of assets) {
        if (!isShapeAsset(asset)) {
            continue;
        }
        const idAttribute = SHAPE_ASSET_ID_ATTRIBUTE[asset.AssetType];
        const found = fetched[asset.AssetType]?.features.find((feature) => feature.geometry && Number(feature.properties?.[idAttribute]) === asset.AssetID);
        if (!found) {
            withoutShape.push(asset);
            continue;
        }
        const key = assetKey(asset);
        features.push({
            type: "Feature",
            geometry: found.geometry,
            properties: {
                assetKey: key,
                assetName: asset.AssetName ?? "",
                color: asset.AssetType === "WQMP" ? WQMP_COLOR : ovtaColor(found.properties?.["Score"]),
                hovered: key === hoveredKey,
            },
        });
    }
    return { shapes: { type: "FeatureCollection", features }, withoutShape };
}

/** How the asset shapes are drawn: outlined and washed in their own colour, the wash deeper when hovered. */
export const ASSET_SHAPE_STYLE_LAYERS: MapLayerStyleLayer[] = [
    {
        id: "fill",
        type: "fill",
        paint: { "fill-color": ["get", "color"], "fill-opacity": ["case", ["boolean", ["get", "hovered"], false], SHAPE_HOVER_FILL_OPACITY, SHAPE_FILL_OPACITY] },
    },
    { id: "line", type: "line", paint: { "line-color": ["get", "color"], "line-width": 2, "line-opacity": 0.65 } },
];

/** The search radius: a faint teal wash inside a dashed teal ring. */
export const RADIUS_CIRCLE_STYLE_LAYERS: MapLayerStyleLayer[] = [
    { id: "fill", type: "fill", paint: { "fill-color": "#0099ab", "fill-opacity": 0.06 } },
    { id: "line", type: "line", paint: { "line-color": "#0099ab", "line-width": 1.5, "line-dasharray": [4, 4] } },
];
