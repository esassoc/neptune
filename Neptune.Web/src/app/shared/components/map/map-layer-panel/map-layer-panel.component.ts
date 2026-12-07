import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal } from "@angular/core";
import type { Map as MapLibreMap } from "maplibre-gl";
import { hatchPatternCss } from "src/app/shared/components/map/map-hatch-pattern";
import { isMapUsable } from "src/app/shared/components/map/map-layer-order";
import { getMapLayerStyle, MapLayerLegendRow } from "src/app/shared/components/map/map-layer-styles";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapPinColor, mapPinUrl } from "src/app/shared/components/map/map-marker/map-marker.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";

/** One layer the user can switch on and off. */
export interface MapLayerPanelItem {
    /** The page's own name for the layer; it comes back in `visibleChange`. */
    key: string;
    title: string;
    visible: boolean;
    /** Swatches for what the layer draws. One row is shown beside the title; more are listed under it while the layer is on. */
    legend?: MapLayerLegendRow[];
    /** For a layer drawn as pins: the colour of its pins, shown as a small pin beside the title. */
    pin?: MapPinColor;
    /** A picture legend, for a layer another server draws. Shown under the title while the layer is on. */
    legendImageUrl?: string;
    /** The lowest zoom at which the layer draws anything. Below it the panel says to zoom in. */
    minZoom?: number;
    /** Why the layer shows nothing, when it failed to load. */
    error?: string | null;
}

/** A screen too narrow for the layer list to be out without covering the map. */
const NARROW_SCREEN = "(max-width: 767px)";

export interface MapLayerPanelChange {
    key: string;
    visible: boolean;
}

/**
 * The panel entry for a served layer (`map-layer`): its title and legend come from its style, and its
 * lowest zoom and any loading error from the layer component, once that exists.
 */
export function panelItemForMapLayer(key: string, layerKey: MapLayerKey, styleVariant: string, visible: boolean, layer?: MapLayerComponent): MapLayerPanelItem {
    const definition = getMapLayerStyle(layerKey, styleVariant);
    const styleMinZoom = definition ? Math.min(...definition.layers.map((styleLayer) => styleLayer.minzoom ?? 0)) : 0;
    return {
        key,
        title: definition?.title ?? layerKey,
        visible,
        legend: definition?.legend,
        minZoom: Math.max(styleMinZoom, layer?.served()?.MinZoom ?? 0),
        error: layer?.error() ?? null,
    };
}

/**
 * The list of layers over a map, with a switch and a legend for each. It holds no state of its own: the
 * page keeps which layers are on and passes that to the layer components.
 *
 * Put it inside `neptune-maplibre-map` with the `mapTopRight` attribute, so it sits under the basemap picker
 * and stays with the map in fullscreen.
 */
@Component({
    selector: "map-layer-panel",
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: "./map-layer-panel.component.html",
    styleUrl: "./map-layer-panel.component.scss",
})
export class MapLayerPanelComponent {
    public readonly items = input.required<MapLayerPanelItem[]>();
    /** The loaded map. Only needed for the "zoom in" hint on layers with a `minZoom`. */
    public readonly map = input<MapLibreMap | null>(null);
    /**
     * Whether the list is out when the map opens. Left unset, it is out, as the layer list of the Leaflet
     * maps always was, except on a screen as narrow as a phone's, where it would cover most of the map.
     */
    public readonly startOpen = input<boolean | null>(null);

    public readonly visibleChange = output<MapLayerPanelChange>();

    public readonly isOpen = signal(false);
    public readonly zoom = signal<number | null>(null);
    public readonly visibleCount = computed(() => this.items().filter((item) => item.visible).length);

    constructor() {
        effect(() => this.isOpen.set(this.startOpen() ?? !window.matchMedia(NARROW_SCREEN).matches));

        effect((onCleanup) => {
            const map = this.map();
            if (!map || !isMapUsable(map)) {
                return;
            }
            const onZoom = () => this.zoom.set(map.getZoom());
            onZoom();
            map.on("zoomend", onZoom);
            onCleanup(() => {
                if (isMapUsable(map)) {
                    map.off("zoomend", onZoom);
                }
            });
        });
    }

    public toggleOpen(): void {
        this.isOpen.update((isOpen) => !isOpen);
    }

    public onToggle(item: MapLayerPanelItem, event: Event): void {
        this.visibleChange.emit({ key: item.key, visible: (event.target as HTMLInputElement).checked });
    }

    public pinUrl(color: MapPinColor): string {
        return mapPinUrl(color);
    }

    /** The swatch background for a hatched layer, or null for any other. */
    public hatchSwatch(color: string | undefined): string | null {
        return color ? hatchPatternCss(color) : null;
    }

    public needsZoomIn(item: MapLayerPanelItem): boolean {
        const zoom = this.zoom();
        return item.visible && item.minZoom != null && zoom != null && zoom < item.minZoom;
    }
}
