import { ApplicationRef, ComponentRef, createComponent, EnvironmentInjector, Type } from "@angular/core";
import { LngLatLike, Map as MapLibreMap, Popup } from "maplibre-gl";

/** MapLibre's popup tip (10px) and the padding of its content box (25px), with room to spare so it clears the map's edge. */
const POPUP_TIP_AND_PADDING_PX = 56;
/** A popup on a very short map still shows a few lines. */
const MIN_POPUP_HEIGHT_PX = 120;

/**
 * A map popup whose content is an Angular component: what a click on the map found, laid out by a template.
 * The component is created for the popup and destroyed when the popup closes, however it closes (its
 * button, a click elsewhere, the map going away).
 *
 * @param prepare sets the new component's inputs before it is first drawn
 * @param minWidth the popup's least width, as CSS; it is still kept inside a narrow screen
 */
export function openComponentPopup<T>(
    map: MapLibreMap,
    lngLat: LngLatLike,
    component: Type<T>,
    applicationRef: ApplicationRef,
    environmentInjector: EnvironmentInjector,
    prepare: (componentRef: ComponentRef<T>) => void,
    minWidth = "0"
): Popup {
    const componentRef = createComponent(component, { environmentInjector });
    prepare(componentRef);
    applicationRef.attachView(componentRef.hostView);
    componentRef.changeDetectorRef.detectChanges();

    const element = componentRef.location.nativeElement as HTMLElement;
    element.style.display = "block";
    element.style.minWidth = `min(${minWidth}, 80vw)`;
    element.style.overflowY = "auto";

    const popup = new Popup({ maxWidth: "none" }).setLngLat(lngLat).setDOMContent(element);
    // The map doesn't move to fit a popup, so a tall one scrolls instead of running off the map. MapLibre opens
    // it below the point when there isn't room above, so it gets the larger of the two, less its tip and padding.
    // The room changes as the map is panned or resized, so it is measured again on every move: this listener is
    // added before the popup's own, so MapLibre places the popup with its new height.
    const fitToMap = () => {
        const mapHeight = map.getContainer().clientHeight;
        const pointY = map.project(popup.getLngLat()).y;
        element.style.maxHeight = `${Math.max(Math.max(pointY, mapHeight - pointY) - POPUP_TIP_AND_PADDING_PX, MIN_POPUP_HEIGHT_PX)}px`;
    };
    fitToMap();
    map.on("move", fitToMap);
    popup.on("close", () => {
        map.off("move", fitToMap);
        applicationRef.detachView(componentRef.hostView);
        componentRef.destroy();
    });
    return popup.addTo(map);
}
