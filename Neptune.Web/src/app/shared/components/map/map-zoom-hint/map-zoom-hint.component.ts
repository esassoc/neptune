import { ChangeDetectionStrategy, Component, effect, input, signal } from "@angular/core";
import type { Map as MapLibreMap } from "maplibre-gl";
import { isMapUsable } from "src/app/shared/components/map/map-layer-order";

/**
 * A note over a MapLibre map, shown while the map is zoomed out too far for a layer to draw: "Zoom in to
 * see parcels". Without it a map that opens on the whole county looks empty and broken.
 *
 * Put it inside the map host (or a `map-grid`, marked `mapOverlay`); it sits at the bottom of the map.
 */
@Component({
    selector: "map-zoom-hint",
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: "./map-zoom-hint.component.html",
    styleUrl: "./map-zoom-hint.component.scss",
})
export class MapZoomHintComponent {
    /** The loaded map (the host's `map()` signal). */
    public readonly map = input<MapLibreMap | null>(null);
    /** The lowest zoom at which the layer draws. Below it the note shows. */
    public readonly minZoom = input.required<number>();
    public readonly message = input.required<string>();
    /** False hides the note whatever the zoom: for a layer that is switched off. */
    public readonly active = input(true);

    public readonly isZoomedOut = signal(false);

    constructor() {
        effect((onCleanup) => {
            const map = this.map();
            const minZoom = this.minZoom();
            if (!map || !isMapUsable(map)) {
                this.isZoomedOut.set(false);
                return;
            }
            const update = () => this.isZoomedOut.set(map.getZoom() < minZoom);
            update();
            map.on("zoom", update);
            onCleanup(() => {
                if (isMapUsable(map)) {
                    map.off("zoom", update);
                }
            });
        });
    }
}
