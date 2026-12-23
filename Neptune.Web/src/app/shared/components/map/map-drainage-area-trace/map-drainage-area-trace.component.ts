import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, signal, untracked } from "@angular/core";
import { takeUntilDestroyed, toSignal } from "@angular/core/rxjs-interop";
import type { Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";
import { Subscription } from "rxjs";
import { map as mapValue } from "rxjs/operators";
import { AuthenticationService } from "src/app/services/authentication.service";
import {
    DRAINAGE_TRACE_STYLE_LAYERS,
    TRACE_AREA_FILL_OPACITY,
    TRACE_DOWNSTREAM_COLOR,
    TRACE_FLOW_COLOR,
    TRACE_UPSTREAM_COLOR,
} from "src/app/shared/components/map/map-drainage-trace-style";
import { asFeatureCollection } from "src/app/shared/components/map/map-feature-collection";
import { MapGeojsonLayerComponent } from "src/app/shared/components/map/map-geojson-layer/map-geojson-layer.component";
import { isMapUsable } from "src/app/shared/components/map/map-layer-order";
import { withOpacity } from "src/app/shared/components/map/map-layer-styles";
import { MapMarkerComponent, mapPinUrl } from "src/app/shared/components/map/map-marker/map-marker.component";
import { RegionalSubbasinService } from "src/app/shared/generated/api/regional-subbasin.service";
import { CoordinateDto } from "src/app/shared/generated/model/coordinate-dto";

/** Set on the map while a click picks a point; scss/components/_maplibre.scss turns the pointer into a crosshair. */
const PICKING_POINT_CLASS = "map-picking-point";

/** Above every layer a page adds, so a trace is never hidden under one. */
const TRACE_SORT_ORDER = 1000;

/**
 * "View Drainage Areas" on a MapLibre map: switched on, a click on the map shows the Regional Subbasins
 * upstream and downstream of that point and the way the water flows between them. Switched off again, the
 * trace is cleared. The map host puts one on every map unless a page turns it off.
 *
 * The trace is only offered to someone signed in: the API does not answer it for anyone else.
 */
@Component({
    selector: "map-drainage-area-trace",
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MapGeojsonLayerComponent, MapMarkerComponent],
    templateUrl: "./map-drainage-area-trace.component.html",
    styleUrl: "./map-drainage-area-trace.component.scss",
})
export class MapDrainageAreaTraceComponent {
    private readonly regionalSubbasinService = inject(RegionalSubbasinService);
    private readonly authenticationService = inject(AuthenticationService);
    private readonly destroyRef = inject(DestroyRef);

    /** The loaded map (the host's `map()` signal). */
    public readonly map = input<MapLibreMap | null>(null);

    public readonly isSignedIn = toSignal(this.authenticationService.currentUserSetObservable.pipe(mapValue((user) => !!user)), { initialValue: false });
    public readonly isOn = signal(false);
    /** The point last clicked. */
    public readonly start = signal<{ longitude: number; latitude: number } | null>(null);
    public readonly trace = signal<GeoJSON.FeatureCollection | null>(null);
    public readonly isLoading = signal(false);
    public readonly message = signal<string | null>(null);

    public readonly styleLayers = DRAINAGE_TRACE_STYLE_LAYERS;
    public readonly sortOrder = TRACE_SORT_ORDER;
    public readonly startPinUrl = mapPinUrl("F2BBE0");
    public readonly flowColor = TRACE_FLOW_COLOR;
    public readonly upstreamColor = TRACE_UPSTREAM_COLOR;
    public readonly upstreamFill = withOpacity(TRACE_UPSTREAM_COLOR, TRACE_AREA_FILL_OPACITY);
    public readonly downstreamColor = TRACE_DOWNSTREAM_COLOR;
    public readonly downstreamFill = withOpacity(TRACE_DOWNSTREAM_COLOR, TRACE_AREA_FILL_OPACITY);

    private request: Subscription | null = null;

    constructor() {
        // While switched on, a click on the map starts a trace there.
        effect((onCleanup) => {
            const map = this.map();
            if (!map || !this.isOn() || !isMapUsable(map)) {
                return;
            }
            map.on("click", this.onMapClick);
            map.getCanvasContainer().classList.add(PICKING_POINT_CLASS);
            onCleanup(() => {
                if (isMapUsable(map)) {
                    map.off("click", this.onMapClick);
                    map.getCanvasContainer().classList.remove(PICKING_POINT_CLASS);
                }
            });
        });

        // Signing out takes the button away, so it must not leave a trace, or the map still taking clicks.
        effect(() => {
            if (!this.isSignedIn()) {
                untracked(() => this.clear());
            }
        });
    }

    public toggle(): void {
        if (this.isOn()) {
            this.clear();
        } else {
            this.isOn.set(true);
        }
    }

    private clear(): void {
        this.request?.unsubscribe();
        this.request = null;
        this.isOn.set(false);
        this.start.set(null);
        this.trace.set(null);
        this.isLoading.set(false);
        this.message.set(null);
    }

    private readonly onMapClick = (event: MapMouseEvent): void => {
        const point = { longitude: event.lngLat.lng, latitude: event.lngLat.lat };
        this.request?.unsubscribe();
        this.start.set(point);
        this.trace.set(null);
        this.message.set(null);
        this.isLoading.set(true);
        this.request = this.regionalSubbasinService
            .getRegionalSubbasinGraphTraceAsFeatureCollectionFromPointRegionalSubbasin(new CoordinateDto({ Latitude: point.latitude, Longitude: point.longitude }))
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: (response) => {
                    const trace = asFeatureCollection(response);
                    this.isLoading.set(false);
                    this.trace.set(trace);
                    this.message.set(trace?.features?.length ? null : "No Regional Subbasin was found at that point.");
                },
                error: () => {
                    this.isLoading.set(false);
                    this.message.set("The drainage areas could not be loaded.");
                },
            });
    };
}
