import { boundsOfPoints, MapBounds, parseMapBounds } from "src/app/shared/components/map/map-bounds";
import { TreatmentBMPMinimalDto } from "src/app/shared/generated/model/treatment-bmp-minimal-dto";
import { WaterQualityManagementPlanDto } from "src/app/shared/generated/model/water-quality-management-plan-dto";

/** The WQMP's own boundary, in the pink the Leaflet map drew it in. */
export const WQMP_BOUNDARY_COLOR = "#ff6ba9";
export const WQMP_BOUNDARY_FILL_OPACITY = 0.1;

export interface WqmpMapView {
    /**
     * Where the map opens: on the WQMP's boundary, or on its BMPs when it has no boundary. Null when it has
     * neither; the map then opens on the county.
     */
    bounds: MapBounds | null;
    /** Whether the WQMP has a boundary to draw. */
    hasBoundary: boolean;
    /** The WQMP's BMPs that have a location, as points for pins. Null when none has one. */
    treatmentBMPs: GeoJSON.FeatureCollection<GeoJSON.Point> | null;
    /** Every BMP of the WQMP, located or not: their delineations are the ones the map shows. */
    treatmentBMPIDs: number[];
}

function isLocated(bmp: TreatmentBMPMinimalDto): boolean {
    return Number.isFinite(bmp.Latitude) && Number.isFinite(bmp.Longitude);
}

/**
 * The BMPs that have a location, as points for pins: each carries the id, name and type its pin and popup
 * show. Null when none has one.
 */
export function treatmentBMPPoints(bmps: readonly TreatmentBMPMinimalDto[] | null | undefined): GeoJSON.FeatureCollection<GeoJSON.Point> | null {
    const locatedBMPs = (bmps ?? []).filter(isLocated);
    if (locatedBMPs.length === 0) {
        return null;
    }
    return {
        type: "FeatureCollection",
        features: locatedBMPs.map((bmp) => ({
            type: "Feature",
            geometry: { type: "Point", coordinates: [bmp.Longitude!, bmp.Latitude!] },
            properties: {
                TreatmentBMPID: bmp.TreatmentBMPID,
                TreatmentBMPName: bmp.TreatmentBMPName ?? "",
                TreatmentBMPTypeName: bmp.TreatmentBMPTypeName ?? "",
            },
        })),
    };
}

/** What the Locations card's map shows for a WQMP, and where it opens. */
export function buildWqmpMapView(wqmp: WaterQualityManagementPlanDto): WqmpMapView {
    const allBMPs = wqmp.TreatmentBMPs ?? [];
    const locatedBMPs = allBMPs.filter(isLocated);

    const boundaryBounds = parseMapBounds(wqmp.WaterQualityManagementPlanBoundaryBBox);
    const bounds = boundaryBounds ?? boundsOfPoints(locatedBMPs.map((bmp) => ({ longitude: bmp.Longitude!, latitude: bmp.Latitude! })));
    const treatmentBMPs = treatmentBMPPoints(allBMPs);

    return {
        bounds,
        hasBoundary: boundaryBounds !== null,
        treatmentBMPs,
        treatmentBMPIDs: allBMPs.map((bmp) => bmp.TreatmentBMPID).filter((id): id is number => Number.isFinite(id)),
    };
}
