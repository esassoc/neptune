import { ChangeDetectionStrategy, Component, computed, input, signal, viewChild } from "@angular/core";
import type { FilterSpecification, Map as MapLibreMap } from "maplibre-gl";
import { INVENTORIED_BMPS_LAYER_TITLE, MapInventoriedBmpsLayerComponent } from "src/app/shared/components/map/map-inventoried-bmps-layer/map-inventoried-bmps-layer.component";
import { MapLayerPanelChange, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { MODELED_DELINEATIONS_FILTER } from "src/app/shared/components/map/map-layer-styles";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapRasterLayerComponent } from "src/app/shared/components/map/map-raster-layer/map-raster-layer.component";
import { OC_STORMWATER_NETWORK_LEGEND_IMAGE, OC_STORMWATER_NETWORK_TILE_SIZE, OC_STORMWATER_NETWORK_TILES } from "src/app/shared/components/map/map-raster-sources";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";

export type MapReferenceLayerKey = "regionalSubbasins" | "stormwaterNetwork" | "jurisdictions" | "wqmps" | "delineations" | "inventoriedBMPs";

/** Every reference layer, in the order the layer panel lists them and, bottom first, the map draws them. */
export const MAP_REFERENCE_LAYERS: readonly MapReferenceLayerKey[] = ["regionalSubbasins", "stormwaterNetwork", "jurisdictions", "wqmps", "delineations", "inventoriedBMPs"];

/** The draw order of each reference layer. A page's own layers go above 60, or below 10 for a backdrop. */
const SORT_ORDER: Record<MapReferenceLayerKey, number> = { regionalSubbasins: 10, stormwaterNetwork: 20, jurisdictions: 30, wqmps: 40, delineations: 50, inventoriedBMPs: 60 };

/**
 * The background layers the planning and delineation maps all offer: regional subbasins, the County's
 * stormwater network, jurisdictions, WQMPs, delineations and the inventoried BMPs. It draws the ones the
 * page asks for and keeps which are switched on.
 *
 * The page lists them in its layer panel with `panelItems()`, among its own, and hands a panel change it
 * doesn't recognise to `setVisible`:
 *
 *     <map-layer-panel mapTopRight [items]="[...ownItems(), ...reference.panelItems()]" (visibleChange)="reference.setVisible($event) || setOwn($event)">
 *
 * It renders nothing itself; it can sit anywhere in the page's template.
 */
@Component({
    selector: "map-reference-layers",
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MapLayerComponent, MapRasterLayerComponent, MapInventoriedBmpsLayerComponent],
    templateUrl: "./map-reference-layers.component.html",
    styleUrl: "./map-reference-layers.component.scss",
})
export class MapReferenceLayersComponent {
    public readonly MapLayerKey = MapLayerKey;

    /** The loaded map (the host's `map()` signal). */
    public readonly map = input<MapLibreMap | null>(null);
    /** Which of the layers this map offers. */
    public readonly layers = input<readonly MapReferenceLayerKey[]>(MAP_REFERENCE_LAYERS);
    /** The layers switched on when the map opens. */
    public readonly startOn = input<readonly MapReferenceLayerKey[]>(["jurisdictions"]);
    /** Keep only the delineations whose BMP type the model analyzes: true on the maps that are about modeling. */
    public readonly modeledDelineationsOnly = input(true);
    /** The Delineations style variant: verified only, or verified and provisional. */
    public readonly delineationStyleVariant = input<"delineationVerified" | "delineation">("delineationVerified");

    /** What the user has switched since the map opened. */
    private readonly switched = signal<Partial<Record<MapReferenceLayerKey, boolean>>>({});

    /** For each layer, whether it is offered and switched on. */
    public readonly on = computed<Record<MapReferenceLayerKey, boolean>>(() => {
        const offered = this.layers();
        const startOn = this.startOn();
        const switched = this.switched();
        return Object.fromEntries(MAP_REFERENCE_LAYERS.map((key) => [key, offered.includes(key) && (switched[key] ?? startOn.includes(key))])) as Record<MapReferenceLayerKey, boolean>;
    });

    public readonly delineationsFilter = computed<FilterSpecification | null>(() => (this.modeledDelineationsOnly() ? MODELED_DELINEATIONS_FILTER : null));

    public readonly stormwaterNetworkTiles = OC_STORMWATER_NETWORK_TILES;
    public readonly stormwaterNetworkTileSize = OC_STORMWATER_NETWORK_TILE_SIZE;

    private readonly regionalSubbasinsLayer = viewChild<MapLayerComponent>("regionalSubbasinsLayer");
    private readonly jurisdictionsLayer = viewChild<MapLayerComponent>("jurisdictionsLayer");
    private readonly wqmpsLayer = viewChild<MapLayerComponent>("wqmpsLayer");
    private readonly delineationsLayer = viewChild<MapLayerComponent>("delineationsLayer");
    private readonly inventoriedBMPsLayer = viewChild(MapInventoriedBmpsLayerComponent);

    /** The offered layers as layer-panel entries, with their legends. */
    public readonly panelItems = computed<MapLayerPanelItem[]>(() => {
        const on = this.on();
        const items: Record<MapReferenceLayerKey, MapLayerPanelItem> = {
            regionalSubbasins: panelItemForMapLayer("regionalSubbasins", MapLayerKey.RegionalSubbasins, "regionalSubbasin", on.regionalSubbasins, this.regionalSubbasinsLayer()),
            stormwaterNetwork: { key: "stormwaterNetwork", title: "Stormwater Network", visible: on.stormwaterNetwork, legendImageUrl: OC_STORMWATER_NETWORK_LEGEND_IMAGE },
            jurisdictions: panelItemForMapLayer("jurisdictions", MapLayerKey.Jurisdictions, "jurisdictionOrange", on.jurisdictions, this.jurisdictionsLayer()),
            wqmps: panelItemForMapLayer("wqmps", MapLayerKey.WaterQualityManagementPlans, "wqmp", on.wqmps, this.wqmpsLayer()),
            delineations: panelItemForMapLayer("delineations", MapLayerKey.Delineations, this.delineationStyleVariant(), on.delineations, this.delineationsLayer()),
            inventoriedBMPs: { key: "inventoriedBMPs", title: INVENTORIED_BMPS_LAYER_TITLE, visible: on.inventoriedBMPs, pin: "orange", error: this.inventoriedBMPsLayer()?.error() ?? null },
        };
        return this.layers().map((key) => items[key]);
    });

    /**
     * Switch one of these layers on or off. Returns false, and does nothing, for a layer that isn't one of
     * them, so the page can try its own.
     */
    public setVisible(change: MapLayerPanelChange): boolean {
        const key = change.key as MapReferenceLayerKey;
        if (!MAP_REFERENCE_LAYERS.includes(key) || !this.layers().includes(key)) {
            return false;
        }
        this.switched.update((switched) => ({ ...switched, [key]: change.visible }));
        return true;
    }

    public sortOrder(key: MapReferenceLayerKey): number {
        return SORT_ORDER[key];
    }
}
