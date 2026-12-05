import { DelineationUpsertDto } from "src/app/shared/generated/model/delineation-upsert-dto";
import { TreatmentBMPDisplayDto } from "src/app/shared/generated/model/treatment-bmp-display-dto";

/** The property that ties a pin or a delineation on the map to its Treatment BMP. */
export const TREATMENT_BMP_ID_PROPERTY = "TreatmentBMPID";

const GEOMETRY_TYPES = new Set(["Polygon", "MultiPolygon", "GeometryCollection", "Point", "MultiPoint", "LineString", "MultiLineString"]);

/** A delineation's shape as the API sends it: a GeoJSON feature, or a bare geometry, as text. Null when it is neither. */
function parseShape(text: string | null | undefined): GeoJSON.Geometry | null {
    if (!text) {
        return null;
    }
    try {
        const parsed = JSON.parse(text) as GeoJSON.Feature | GeoJSON.Geometry;
        const geometry = parsed?.type === "Feature" ? (parsed as GeoJSON.Feature).geometry : (parsed as GeoJSON.Geometry);
        return geometry && GEOMETRY_TYPES.has(geometry.type) ? geometry : null;
    } catch {
        return null;
    }
}

/**
 * The project's delineations as shapes for the map, each carrying the id of the BMP it belongs to. A
 * delineation with no shape, or one that can't be read, is left out.
 */
export function projectDelineationFeatures(delineations: readonly DelineationUpsertDto[] | null | undefined): GeoJSON.Feature[] {
    const features: GeoJSON.Feature[] = [];
    for (const delineation of delineations ?? []) {
        const geometry = parseShape(delineation.Geometry);
        if (geometry) {
            features.push({ type: "Feature", geometry, properties: { [TREATMENT_BMP_ID_PROPERTY]: delineation.TreatmentBMPID } });
        }
    }
    return features;
}

/**
 * The delineations split by whether they belong to the selected BMP: the two are drawn differently.
 * `selected` is null when the selected BMP has no delineation, or no BMP is selected.
 */
export function splitDelineationsBySelection(
    features: readonly GeoJSON.Feature[],
    selectedTreatmentBMPID: number | null
): { selected: GeoJSON.FeatureCollection | null; others: GeoJSON.FeatureCollection } {
    const isSelected = (feature: GeoJSON.Feature) => selectedTreatmentBMPID !== null && feature.properties?.[TREATMENT_BMP_ID_PROPERTY] == selectedTreatmentBMPID;
    const selected = features.filter(isSelected);
    return {
        selected: selected.length > 0 ? { type: "FeatureCollection", features: selected } : null,
        others: { type: "FeatureCollection", features: features.filter((feature) => !isSelected(feature)) },
    };
}

/** The project's BMPs that have a location, as points for pins, each carrying its id, name and type. */
export function projectTreatmentBMPPins(treatmentBMPs: readonly TreatmentBMPDisplayDto[] | null | undefined): GeoJSON.FeatureCollection<GeoJSON.Point> {
    return {
        type: "FeatureCollection",
        features: (treatmentBMPs ?? [])
            // Zero is a field not yet filled in, not a place.
            .filter((bmp) => Number.isFinite(bmp.Latitude) && Number.isFinite(bmp.Longitude) && bmp.Latitude !== 0 && bmp.Longitude !== 0)
            .map((bmp) => ({
                type: "Feature",
                geometry: { type: "Point", coordinates: [bmp.Longitude!, bmp.Latitude!] },
                properties: {
                    [TREATMENT_BMP_ID_PROPERTY]: bmp.TreatmentBMPID,
                    TreatmentBMPName: bmp.TreatmentBMPName ?? "",
                    TreatmentBMPTypeName: bmp.TreatmentBMPTypeName ?? "",
                },
            })),
    };
}
