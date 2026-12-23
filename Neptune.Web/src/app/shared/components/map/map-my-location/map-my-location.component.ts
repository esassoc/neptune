import { ChangeDetectionStrategy, Component, effect, input } from "@angular/core";
import { GeolocateControl, Map as MapLibreMap } from "maplibre-gl";
import { isMapUsable } from "src/app/shared/components/map/map-layer-order";

/** How close the map goes to the user's position. Close enough to tell one street corner from the next. */
const MY_LOCATION_ZOOM = 15;

/**
 * A "find my location" button under a MapLibre map's zoom buttons, for someone standing in the field: it
 * asks the browser where the user is, moves the map there and marks the spot with a dot.
 *
 * The browser asks the user's leave the first time, and only offers a position on a secure page.
 *
 * It renders nothing itself; it can sit anywhere in the page's template.
 */
@Component({
    selector: "map-my-location",
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: "./map-my-location.component.html",
    styleUrl: "./map-my-location.component.scss",
})
export class MapMyLocationComponent {
    /** The loaded map (the host's `map()` signal or its `mapReady` event). Nothing is added until it is set. */
    public readonly map = input<MapLibreMap | null>(null);

    constructor() {
        effect((onCleanup) => {
            const map = this.map();
            if (!map || !isMapUsable(map)) {
                return;
            }
            // One fix on each press, not a position that follows the user around: the map is for looking
            // at records, and it should stay where the user then drags it.
            const control = new GeolocateControl({
                positionOptions: { enableHighAccuracy: true },
                fitBoundsOptions: { maxZoom: MY_LOCATION_ZOOM, animate: false },
                trackUserLocation: false,
                showAccuracyCircle: false,
            });
            map.addControl(control, "top-left");
            onCleanup(() => {
                // The host may already have removed the map; then the control went with it.
                if (isMapUsable(map)) {
                    map.removeControl(control);
                }
            });
        });
    }
}
