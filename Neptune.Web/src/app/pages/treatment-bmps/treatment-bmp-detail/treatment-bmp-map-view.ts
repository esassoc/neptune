import { bbox } from "@turf/turf";
import { TreatmentBMPDto } from "src/app/shared/generated/model/treatment-bmp-dto";

/** [west, south, east, north] in longitude/latitude. */
type Bounds = [number, number, number, number];

export interface TreatmentBmpMapView {
    /** Where the map opens. Null when the BMP has neither a location nor a delineation; the map then opens on the county. */
    bounds: Bounds | null;
    /** The BMP's own delineation, or its upstream BMP's when it has one. */
    delineationArea: GeoJSON.GeoJSON | null;
}

/** How far the map reaches on each side of a BMP that has no delineation, in degrees (about 100 metres). */
export const BMP_VIEW_MARGIN_DEGREES = 0.001;

/** Where the Location & Map card opens: on the delineation and the BMP together, or closely on the BMP alone. */
export function buildTreatmentBmpMapView(bmp: TreatmentBMPDto): TreatmentBmpMapView {
    const hasLocation = !!bmp.Latitude && !!bmp.Longitude;
    let delineationArea: GeoJSON.GeoJSON | null = null;
    let bounds: Bounds | null = null;

    const delineationGeometry = bmp.UpstreamBMP?.Delineation?.Geometry || bmp.Delineation?.Geometry;
    if (delineationGeometry) {
        try {
            delineationArea = JSON.parse(delineationGeometry) as GeoJSON.GeoJSON;
            const [west, south, east, north] = bbox(delineationArea);
            if ([west, south, east, north].every(Number.isFinite)) {
                bounds = hasLocation
                    ? [Math.min(west, bmp.Longitude), Math.min(south, bmp.Latitude), Math.max(east, bmp.Longitude), Math.max(north, bmp.Latitude)]
                    : [west, south, east, north];
            }
        } catch {
            // A delineation that can't be read is left off the map; the map still opens on the BMP.
            delineationArea = null;
        }
    }

    if (!bounds && hasLocation) {
        bounds = [
            bmp.Longitude - BMP_VIEW_MARGIN_DEGREES,
            bmp.Latitude - BMP_VIEW_MARGIN_DEGREES,
            bmp.Longitude + BMP_VIEW_MARGIN_DEGREES,
            bmp.Latitude + BMP_VIEW_MARGIN_DEGREES,
        ];
    }

    return { bounds, delineationArea };
}
