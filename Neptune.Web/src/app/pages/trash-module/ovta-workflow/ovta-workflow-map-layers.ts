import type { MapLayerPanelItem } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { getMapLayerStyle, MapLayerStyleLayer, outlineStyleLayers } from "src/app/shared/components/map/map-layer-styles";
import type { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";

/** Parcels are served from this zoom; a map zoomed out past it draws none. */
export const PARCELS_MIN_ZOOM = 13;
export const PARCELS_ZOOM_HINT = "Zoom in to see parcels";

/**
 * The layer-panel entry for parcels drawn the way the trash assessment maps draw them: every parcel
 * outlined, and the ones a Water Quality Management Plan covers shaded. That is two served layers, the
 * Parcels file and the parcels with a plan, switched on and off together.
 */
export function parcelsWithPlansPanelItem(key: string, visible: boolean, parcelsLayer?: MapLayerComponent, parcelsWithPlansLayer?: MapLayerComponent): MapLayerPanelItem {
    const parcelLegend = getMapLayerStyle(MapLayerKey.Parcels, "parcel")?.legend ?? [];
    const parcelWithPlanLegend = getMapLayerStyle(MapLayerKey.ParcelsWithWaterQualityManagementPlans, "parcelWithWqmp")?.legend ?? [];
    return {
        key,
        title: "Parcels",
        visible,
        legend: [...parcelWithPlanLegend, ...parcelLegend],
        minZoom: PARCELS_MIN_ZOOM,
        error: parcelsLayer?.error() ?? parcelsWithPlansLayer?.error() ?? null,
    };
}

/** Chosen land use blocks: yellow, filled strongly enough to read over the blocks' own colours. */
export function selectedLandUseBlockStyleLayers(): MapLayerStyleLayer[] {
    return outlineStyleLayers("#fcfc12", 2, 0.5);
}
