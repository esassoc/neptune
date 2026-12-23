/**
 * What the planning maps draw from the lists the API gives them: BMPs as pins and delineations as shapes.
 * Kept apart from the page components so it can be tested without a map.
 */

/** A BMP as the planning maps list it: where it is and what a pin needs to say about it. */
export interface PlanningMapTreatmentBMP {
    TreatmentBMPID?: number;
    TreatmentBMPName?: string | null;
    TreatmentBMPTypeName?: string | null;
    ProjectID?: number | null;
    Longitude?: number | null;
    Latitude?: number | null;
}

/** A delineation as the API lists it: `Geometry` is a GeoJSON feature, as text. */
export interface PlanningMapDelineation {
    TreatmentBMPID?: number;
    Geometry?: string | null;
}

/** The BMPs as point features. A BMP with no position is left out; it has nowhere to be drawn. */
export function treatmentBMPPins(treatmentBMPs: readonly PlanningMapTreatmentBMP[]): GeoJSON.FeatureCollection {
    return {
        type: "FeatureCollection",
        features: treatmentBMPs
            .filter((bmp) => Number.isFinite(bmp.Longitude) && Number.isFinite(bmp.Latitude))
            .map((bmp) => ({
                type: "Feature",
                geometry: { type: "Point", coordinates: [bmp.Longitude as number, bmp.Latitude as number] },
                properties: {
                    TreatmentBMPID: bmp.TreatmentBMPID,
                    TreatmentBMPName: bmp.TreatmentBMPName,
                    TreatmentBMPTypeName: bmp.TreatmentBMPTypeName,
                    ProjectID: bmp.ProjectID,
                },
            })),
    };
}

/**
 * The delineations as features, each carrying its BMP's id. One whose shape is missing or isn't readable
 * GeoJSON is left out.
 */
export function delineationShapes(delineations: readonly PlanningMapDelineation[]): GeoJSON.FeatureCollection {
    const features: GeoJSON.Feature[] = [];
    for (const delineation of delineations) {
        if (!delineation.Geometry) {
            continue;
        }
        let parsed: GeoJSON.Feature | GeoJSON.Geometry;
        try {
            parsed = JSON.parse(delineation.Geometry);
        } catch {
            continue;
        }
        if (!parsed || typeof parsed !== "object") {
            continue;
        }
        const geometry = parsed.type === "Feature" ? parsed.geometry : (parsed as GeoJSON.Geometry);
        if (!geometry) {
            continue;
        }
        const properties = parsed.type === "Feature" ? { ...(parsed.properties ?? {}) } : {};
        features.push({ type: "Feature", geometry, properties: { ...properties, TreatmentBMPID: delineation.TreatmentBMPID } });
    }
    return { type: "FeatureCollection", features };
}
