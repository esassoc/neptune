import { ChangeDetectionStrategy, Component, computed, input } from "@angular/core";
import type { MapLayerPanelItem } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { MapLegendSwatchComponent } from "src/app/shared/components/map/map-legend-swatch/map-legend-swatch.component";

/**
 * A legend on its own, for the layers that are on, drawn the same way as the legends in a layer panel. For a
 * map with so many layers that one list of layers and legends would run off the screen (the trash map): its
 * layer panel lists names and switches only (`showLegends` false), and this sits on the left of the map.
 *
 * Put it inside `neptune-maplibre-map` with the `mapTopLeft` attribute, so it sits under the zoom buttons
 * and stays with the map in fullscreen. Pass it the same items as the layer panel.
 */
@Component({
    selector: "map-legend",
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: "./map-legend.component.html",
    styleUrl: "./map-legend.component.scss",
    imports: [MapLegendSwatchComponent],
})
export class MapLegendComponent {
    public readonly items = input.required<MapLayerPanelItem[]>();

    /** The layers that are on and have something to show. */
    public readonly shown = computed(() => this.items().filter((item) => item.visible && (item.pin || item.legend?.length)));
}
