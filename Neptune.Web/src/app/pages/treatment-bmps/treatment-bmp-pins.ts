import { TreatmentBMPGridDto } from "src/app/shared/generated/model/treatment-bmp-grid-dto";

/** A BMP's position is real when both numbers are there and neither is zero: zero is an unfilled field, not a place. */
function hasPosition(bmp: TreatmentBMPGridDto): bmp is TreatmentBMPGridDto & { Latitude: number; Longitude: number } {
    return Number.isFinite(bmp.Latitude) && Number.isFinite(bmp.Longitude) && bmp.Latitude !== 0 && bmp.Longitude !== 0;
}

/**
 * The BMPs that have a position, as points for the map: each carries the id, name and type its pin and
 * popup show. A BMP with no position is listed in the grid only.
 */
export function treatmentBMPPins(bmps: readonly TreatmentBMPGridDto[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
    return {
        type: "FeatureCollection",
        features: bmps.filter(hasPosition).map((bmp) => ({
            type: "Feature",
            geometry: { type: "Point", coordinates: [bmp.Longitude, bmp.Latitude] },
            properties: { TreatmentBMPID: bmp.TreatmentBMPID, TreatmentBMPName: bmp.TreatmentBMPName, TreatmentBMPTypeName: bmp.TreatmentBMPTypeName },
        })),
    };
}
