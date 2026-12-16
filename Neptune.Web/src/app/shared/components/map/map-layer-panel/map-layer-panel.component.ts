import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, input, output, signal, viewChild } from "@angular/core";
import type { Map as MapLibreMap } from "maplibre-gl";
import { isMapUsable } from "src/app/shared/components/map/map-layer-order";
import { getMapLayerStyle, MapLayerLegendRow } from "src/app/shared/components/map/map-layer-styles";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapLegendSwatchComponent } from "src/app/shared/components/map/map-legend-swatch/map-legend-swatch.component";
import { MapPinColor } from "src/app/shared/components/map/map-marker/map-marker.component";
import { MAP_STREET_LABELS } from "src/app/shared/components/map/map-street-labels";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";

/** One layer the user can switch on and off. */
export interface MapLayerPanelItem {
    /** The page's own name for the layer; it comes back in `visibleChange`. */
    key: string;
    title: string;
    visible: boolean;
    /** Swatches for what the layer draws. One row is shown beside the title; more are listed under it while the layer is on. */
    legend?: MapLayerLegendRow[];
    /** For a layer drawn as pins all of one colour: that colour, shown as a small pin beside the title. */
    pin?: MapPinColor;
    /** The lowest zoom at which the layer draws anything. Below it the panel says to zoom in. */
    minZoom?: number;
    /** Why the layer shows nothing, when it failed to load. */
    error?: string | null;
}

/** A screen too narrow for the layer list to be out without covering the map. */
/** A screen as narrow as a phone's, where a list or legend left out would cover most of the map. */
export const NARROW_SCREEN = "(max-width: 767px)";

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
 * The list of layers over a map, with a switch and a legend for each, and the map's Street Labels switch
 * last. It holds no state of its own: the page keeps which layers are on and passes that to the layer
 * components.
 *
 * Put it inside `neptune-maplibre-map` with the `mapTopRight` attribute, so it sits at the map's top right
 * and stays with the map in fullscreen.
 */
@Component({
    selector: "map-layer-panel",
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: "./map-layer-panel.component.html",
    styleUrl: "./map-layer-panel.component.scss",
    imports: [MapLegendSwatchComponent],
})
export class MapLayerPanelComponent {
    public readonly items = input.required<MapLayerPanelItem[]>();
    /** The loaded map. Only needed for the "zoom in" hint on layers with a `minZoom`. */
    public readonly map = input<MapLibreMap | null>(null);
    /**
     * Whether the list is out when the map opens. Left unset, it is out, as the layer list of the Leaflet
     * maps always was, except on a screen as narrow as a phone's, where it would cover most of the map.
     * Pass false for a small map, on a detail page or a workflow step.
     */
    public readonly startOpen = input<boolean | null>(null);
    /**
     * Whether each layer's legend is shown in the list. A page that shows its legend elsewhere on the map
     * (`map-legend`) passes false, and the list is names and switches only.
     */
    public readonly showLegends = input(true);

    public readonly visibleChange = output<MapLayerPanelChange>();

    /** The map's Street Labels switch, listed last. Absent outside a `neptune-maplibre-map`. */
    public readonly streetLabels = inject(MAP_STREET_LABELS, { optional: true });

    public readonly isOpen = signal(false);
    public readonly zoom = signal<number | null>(null);
    public readonly visibleCount = computed(() => this.items().filter((item) => item.visible).length + (this.streetLabels?.isOffered() && this.streetLabels.isOn() ? 1 : 0));

    constructor() {
        const unregister = this.streetLabels?.registerLayerPanel();
        if (unregister) {
            inject(DestroyRef).onDestroy(unregister);
        }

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

    private readonly toggleButton = viewChild<ElementRef<HTMLButtonElement>>("toggleButton");

    /** The X inside the panel. It goes with the panel, so focus moves to the Layers button, which stays. */
    public close(): void {
        this.isOpen.set(false);
        this.toggleButton()?.nativeElement.focus();
    }

    public onToggle(item: MapLayerPanelItem, event: Event): void {
        this.visibleChange.emit({ key: item.key, visible: (event.target as HTMLInputElement).checked });
    }

    public needsZoomIn(item: MapLayerPanelItem): boolean {
        const zoom = this.zoom();
        return item.visible && item.minZoom != null && zoom != null && zoom < item.minZoom;
    }
}
