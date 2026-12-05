import { ChangeDetectionStrategy, Component, effect, input } from "@angular/core";
import { Map as MapLibreMap, Marker, Popup } from "maplibre-gl";
import { isMapUsable } from "src/app/shared/components/map/map-layer-order";

/** The pin artwork in assets/main/map-icons: 25 by 41 pixels, with a double-size "-2x" file beside each. */
export const MAP_PIN_WIDTH = 25;
export const MAP_PIN_HEIGHT = 41;

export type MapPinColor = "violet" | "orange" | "blue" | "black" | "gray" | "red" | "selected" | "F2BBE0";

export function mapPinUrl(color: MapPinColor, doubleSize = false): string {
    return `assets/main/map-icons/marker-icon-${doubleSize ? "2x-" : ""}${color}.png`;
}

/** Point a pin's `<img>` at the artwork for a colour: how a pin already on the map changes colour. */
export function setMapPinColor(image: HTMLImageElement, color: MapPinColor): void {
    image.src = mapPinUrl(color);
    image.srcset = `${mapPinUrl(color)} 1x, ${mapPinUrl(color, true)} 2x`;
}

/** An `<img>` of a pin, sized so its tip is the bottom centre. */
export function createMapPinElement(color: MapPinColor, label: string): HTMLImageElement {
    const image = document.createElement("img");
    setMapPinColor(image, color);
    image.width = MAP_PIN_WIDTH;
    image.height = MAP_PIN_HEIGHT;
    image.alt = label;
    return image;
}

/**
 * Lets Enter and Space open and close a marker's popup while the marker has the keyboard focus.
 *
 * The map has key handling of its own for a marker with a popup, but it is dropped when the marker is
 * added to a map after the popup was set, which is the order every marker here is built in. Handling the
 * key as it goes down, and stopping it there, also keeps Space from scrolling the page, and would keep the
 * map's handler (it waits for the key press that follows) from toggling the popup a second time.
 */
export function togglePopupFromKeyboard(marker: Marker): void {
    marker.getElement().addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            marker.togglePopup();
        }
    });
}

/**
 * One pin on a MapLibre map, for the record a page is about. Clicking it, or pressing Enter or Space
 * while it has the keyboard focus, shows `label` in a popup.
 * For many points, use `map-point-cluster-layer`.
 *
 * It renders nothing itself; it can sit anywhere in the page's template.
 */
@Component({
    selector: "map-marker",
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: "./map-marker.component.html",
    styleUrl: "./map-marker.component.scss",
})
export class MapMarkerComponent {
    /** The loaded map (the host's `map()` signal or its `mapReady` event). Nothing is added until it is set. */
    public readonly map = input<MapLibreMap | null>(null);
    public readonly longitude = input.required<number>();
    public readonly latitude = input.required<number>();
    public readonly color = input<MapPinColor>("violet");
    /** Shown in the popup and read out by screen readers. */
    public readonly label = input("Location");

    constructor() {
        effect((onCleanup) => {
            const map = this.map();
            const longitude = this.longitude();
            const latitude = this.latitude();
            const label = this.label();
            const color = this.color();
            if (!map || !isMapUsable(map) || !Number.isFinite(longitude) || !Number.isFinite(latitude)) {
                return;
            }
            // setText, not setHTML: the label is a record's name, which a user typed.
            const popup = new Popup({ offset: [0, -MAP_PIN_HEIGHT + 6] }).setText(label);
            const marker = new Marker({ element: createMapPinElement(color, label), anchor: "bottom" }).setLngLat([longitude, latitude]).setPopup(popup).addTo(map);
            marker.getElement().style.cursor = "pointer";
            togglePopupFromKeyboard(marker);
            onCleanup(() => marker.remove());
        });
    }
}
