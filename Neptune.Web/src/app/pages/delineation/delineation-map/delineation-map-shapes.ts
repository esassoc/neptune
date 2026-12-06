import { area } from "@turf/turf";

/**
 * What the delineation map works out from the lists and shapes the API gives it. Kept apart from the page
 * component so it can be tested without a map.
 */

/** A BMP as the delineation map lists it. */
export interface DelineationMapBMP {
    TreatmentBMPID?: number;
    TreatmentBMPName?: string | null;
    TreatmentBMPTypeName?: string | null;
    Latitude?: number;
    Longitude?: number;
    HasDelineation?: boolean;
    DelineationID?: number | null;
    DelineationTypeID?: number | null;
    IsVerified?: boolean | null;
}

/** The parts of a delineation the BMP list repeats. */
export interface DelineationSummary {
    DelineationID?: number;
    DelineationTypeID?: number;
    IsVerified?: boolean;
}

/** The BMPs as points for the pin layer. A BMP with no position (or one at zero, an unfilled field) gets no pin. */
export function delineationMapPins(bmps: readonly DelineationMapBMP[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
    return {
        type: "FeatureCollection",
        features: bmps
            .filter((bmp) => !!bmp.Latitude && !!bmp.Longitude)
            .map((bmp) => ({
                type: "Feature",
                geometry: { type: "Point", coordinates: [bmp.Longitude as number, bmp.Latitude as number] },
                properties: { TreatmentBMPID: bmp.TreatmentBMPID, TreatmentBMPName: bmp.TreatmentBMPName, TreatmentBMPTypeName: bmp.TreatmentBMPTypeName },
            })),
    };
}

/** What the BMP list says about a BMP's delineation, from the delineation itself; null is no delineation. */
export function delineationFieldsFor(delineation: DelineationSummary | null | undefined): Pick<DelineationMapBMP, "HasDelineation" | "DelineationID" | "DelineationTypeID" | "IsVerified"> {
    return {
        HasDelineation: !!delineation,
        DelineationID: delineation?.DelineationID ?? null,
        DelineationTypeID: delineation?.DelineationTypeID ?? null,
        IsVerified: delineation?.IsVerified ?? null,
    };
}

/** The list with one BMP's entry replaced by a copy carrying the changes. Every other entry is the same object as before. */
export function withBMPChanged<T extends DelineationMapBMP>(bmps: readonly T[], treatmentBMPID: number | undefined, changes: Partial<T>): T[] {
    return bmps.map((bmp) => (bmp.TreatmentBMPID === treatmentBMPID ? { ...bmp, ...changes } : bmp));
}

/**
 * Of the shapes under a click, the one meant. Delineations overlap, a small distributed one usually sitting
 * inside a large centralized one, so the smallest is taken; a shape with no outline to measure comes last.
 * Null when there are none.
 */
export function smallestShape<T extends GeoJSON.Feature>(features: readonly T[]): T | null {
    let smallest: T | null = null;
    let smallestArea = Number.POSITIVE_INFINITY;
    for (const feature of features) {
        const featureArea = feature.geometry ? area(feature.geometry) : Number.POSITIVE_INFINITY;
        if (!smallest || featureArea < smallestArea) {
            smallest = feature;
            smallestArea = featureArea;
        }
    }
    return smallest;
}
