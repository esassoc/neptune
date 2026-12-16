import { inject, InjectionToken, Provider, signal } from "@angular/core";

/**
 * The map's Street Labels switch, shared by `neptune-maplibre-map` and a layer panel inside it. The panel lists
 * it as its last row; a map with no layer panel keeps it beside the basemap picker.
 */
export class MapStreetLabelsState {
    /** Set by the map: false when it shows no basemap picker, and so offers no street labels either. */
    public readonly isOffered = signal(true);
    public readonly isOn = signal(false);
    /** How many layer panels list the switch; with none, the map shows it beside the basemap picker. */
    public readonly layerPanelCount = signal(0);

    public toggle(): void {
        this.isOn.update((on) => !on);
    }

    /** A layer panel calls this when it is created. Call the returned function when it is destroyed. */
    public registerLayerPanel(): () => void {
        this.layerPanelCount.update((count) => count + 1);
        return () => this.layerPanelCount.update((count) => count - 1);
    }
}

export const MAP_STREET_LABELS = new InjectionToken<MapStreetLabelsState>("MapStreetLabels");

/**
 * In the providers of `neptune-maplibre-map`, and of any component that wraps one and passes a page's layer
 * panel through to it (`map-grid`, `lat-lon-picker`). A layer panel finds the switch by what it is declared
 * inside, which for a wrapped map is the wrapper, so the wrapper and the map inside it share one.
 */
export const MAP_STREET_LABELS_PROVIDER: Provider = {
    provide: MAP_STREET_LABELS,
    useFactory: () => inject(MAP_STREET_LABELS, { skipSelf: true, optional: true }) ?? new MapStreetLabelsState(),
};
