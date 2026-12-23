import { Component, computed, DestroyRef, effect, EventEmitter, inject, Input, OnInit, Output, signal, TemplateRef, viewChild } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { NgTemplateOutlet } from "@angular/common";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { Map as MapLibreMap, MapMouseEvent, Marker } from "maplibre-gl";
import { merge } from "rxjs";
import { FormFieldComponent, FormFieldType } from "src/app/shared/components/forms/form-field/form-field.component";
import { IconComponent } from "src/app/shared/components/icon/icon.component";
import { PickedPoint, readPickedPoint, roundCoordinate } from "src/app/shared/components/lat-lon-picker/lat-lon-picker-point";
import { boundsOfBoundingBox, boundsOfPoints, MapBounds } from "src/app/shared/components/map/map-bounds";
import { isMapUsable } from "src/app/shared/components/map/map-layer-order";
import { createMapPinElement } from "src/app/shared/components/map/map-marker/map-marker.component";
import { MAP_STREET_LABELS_PROVIDER } from "src/app/shared/components/map/map-street-labels";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { BoundingBoxDto } from "src/app/shared/generated/model/bounding-box-dto";
import { GeolocationFailure, GeolocationService } from "src/app/shared/services/geolocation.service";

/** Set on the map while a click places the point; scss/components/_maplibre.scss turns the pointer into a crosshair. */
const PLACING_POINT_CLASS = "map-placing-point";

/** How far around a point already chosen the map opens, in degrees: a few streets each way. */
const CHOSEN_POINT_VIEW_MARGIN_DEGREES = 0.01;
/** The zoom the map goes to for the user's own position, unless it is already closer. */
const CURRENT_LOCATION_ZOOM = 14;

const LOCATION_FAILURE_MESSAGES: Record<GeolocationFailure, string> = {
    unsupported: "This browser can't give your location. Click the map or type the coordinates instead.",
    denied: "Location access is blocked for this site. Allow it in the browser's site settings, or click the map instead.",
    unavailable: "Your location couldn't be found. Try again, or click the map instead.",
    timeout: "Finding your location took too long. Try again, or click the map instead.",
};

/**
 * A latitude and a longitude field beside a MapLibre map: click the map, use the device's position, or
 * type the numbers, and a pin shows the point the two fields hold.
 *
 * A caller adds its own layers beside this component, giving each the map from `map()`. Content marked
 * `mapTopRight` goes over the map's top right corner (a layer panel).
 */
@Component({
    selector: "lat-lon-picker",
    standalone: true,
    imports: [NgTemplateOutlet, ReactiveFormsModule, FormFieldComponent, NeptuneMaplibreMapComponent, IconComponent],
    templateUrl: "./lat-lon-picker.component.html",
    styleUrls: ["./lat-lon-picker.component.scss"],
    // A page's layer panel, passed through to the map, lists the map's Street Labels switch.
    providers: [MAP_STREET_LABELS_PROVIDER],
})
export class LatLonPickerComponent implements OnInit {
    private readonly geolocationService = inject(GeolocationService);
    private readonly destroyRef = inject(DestroyRef);

    public FormFieldType = FormFieldType;
    @Input() latControl: FormControl;
    @Input() lonControl: FormControl;
    /** Optional template to render custom instructions or help UI. If not provided, projected content with attribute [lat-lon-instructions] will be rendered. */
    @Input() instructionsTemplate?: TemplateRef<any>;
    /** Optional initial extent for the map. Read once, when the picker is created. */
    @Input() boundingBox?: BoundingBoxDto;
    @Input() mapHeight: string = "400px";

    // emits when user selects a location (either from map or geolocation)
    @Output() locationSelected = new EventEmitter<{ lat: number; lon: number }>();

    private readonly mapHost = viewChild(NeptuneMaplibreMapComponent);
    /** The loaded map, for the caller's layer components. Null until its style has loaded. */
    public readonly map = computed(() => this.mapHost()?.map() ?? null);

    /** Where the map opens: on the point the fields already hold, else the caller's box, else the county. */
    public initialBounds: MapBounds = ORANGE_COUNTY_BOUNDS;
    /** The point the two fields hold, which is where the pin is. Null while they hold none. */
    public readonly point = signal<PickedPoint | null>(null);
    /** Why "Use Current Location" did nothing. */
    public readonly locationMessage = signal<string | null>(null);
    public readonly isLocating = signal(false);

    constructor() {
        // A click on the map places the point.
        effect((onCleanup) => {
            const map = this.map();
            if (!map || !isMapUsable(map)) {
                return;
            }
            map.on("click", this.onMapClick);
            map.getCanvasContainer().classList.add(PLACING_POINT_CLASS);
            onCleanup(() => {
                if (isMapUsable(map)) {
                    map.off("click", this.onMapClick);
                    map.getCanvasContainer().classList.remove(PLACING_POINT_CLASS);
                }
            });
        });

        // The pin follows the fields, however they were filled.
        effect((onCleanup) => {
            const map = this.map();
            const point = this.point();
            if (!map || !point || !isMapUsable(map)) {
                return;
            }
            const marker = new Marker({ element: createMapPinElement("blue", "Selected location"), anchor: "bottom" }).setLngLat([point.longitude, point.latitude]).addTo(map);
            // The pin takes no clicks, so a click on or beside it still moves the point.
            marker.getElement().style.pointerEvents = "none";
            onCleanup(() => marker.remove());
        });
    }

    ngOnInit(): void {
        const chosen = this.readControls();
        this.point.set(chosen);
        this.initialBounds = (chosen ? boundsOfPoints([chosen], CHOSEN_POINT_VIEW_MARGIN_DEGREES) : boundsOfBoundingBox(this.boundingBox)) ?? ORANGE_COUNTY_BOUNDS;

        // Keep the pin in step when coordinates are typed directly, or the form is reset.
        if (this.latControl && this.lonControl) {
            merge(this.latControl.valueChanges, this.lonControl.valueChanges)
                .pipe(takeUntilDestroyed(this.destroyRef))
                .subscribe(() => this.point.set(this.readControls()));
        }
    }

    private readControls(): PickedPoint | null {
        return readPickedPoint(this.latControl?.value, this.lonControl?.value);
    }

    private readonly onMapClick = (event: MapMouseEvent): void => {
        // While "View Drainage Areas" is on, a click starts a trace and must not move the point as well.
        if (this.mapHost()?.isTracingDrainageArea()) {
            return;
        }
        // A click on a pin or in a popup (a reference BMP, say) is for that pin, not a new position.
        const target = event.originalEvent?.target as Element | null;
        if (target && !target.classList?.contains("maplibregl-canvas")) {
            return;
        }
        this.setLatLon(event.lngLat.lat, event.lngLat.lng);
    };

    public useCurrentLocation(): void {
        this.locationMessage.set(null);
        this.isLocating.set(true);
        this.geolocationService
            .getCurrentPosition()
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: (position) => {
                    this.isLocating.set(false);
                    this.setLatLon(position.latitude, position.longitude);
                    const map = this.map();
                    if (map && isMapUsable(map)) {
                        this.goTo(map, position.latitude, position.longitude);
                    }
                },
                error: (failure: GeolocationFailure) => {
                    this.isLocating.set(false);
                    this.locationMessage.set(LOCATION_FAILURE_MESSAGES[failure] ?? LOCATION_FAILURE_MESSAGES.unavailable);
                },
            });
    }

    private goTo(map: MapLibreMap, latitude: number, longitude: number): void {
        map.jumpTo({ center: [longitude, latitude], zoom: Math.max(map.getZoom(), CURRENT_LOCATION_ZOOM) });
    }

    private setLatLon(lat: number, lon: number): void {
        lat = roundCoordinate(lat);
        lon = roundCoordinate(lon);
        this.locationMessage.set(null);

        if (this.latControl) {
            this.latControl.setValue(lat);
            this.latControl.markAsDirty();
            this.latControl.markAsTouched();
        }
        if (this.lonControl) {
            this.lonControl.setValue(lon);
            this.lonControl.markAsDirty();
            this.lonControl.markAsTouched();
        }
        // The fields' own change events have already moved the pin; this covers a picker given no controls.
        this.point.set({ latitude: lat, longitude: lon });
        this.locationSelected.emit({ lat, lon });
    }

    public clearLocation(): void {
        this.locationMessage.set(null);
        if (this.latControl) this.latControl.reset();
        if (this.lonControl) this.lonControl.reset();
        this.point.set(null);
    }
}
