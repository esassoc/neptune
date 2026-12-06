import { Component, DestroyRef, computed, effect, inject, signal, untracked, viewChild } from "@angular/core";
import { NgTemplateOutlet } from "@angular/common";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { Router } from "@angular/router";
import { DialogService } from "@ngneat/dialog";
import { Marker, Popup } from "maplibre-gl";
import { EMPTY, Observable, Subscription, catchError, forkJoin, map, of, switchMap, tap } from "rxjs";
import {
    ASSET_SHAPE_STYLE_LAYERS,
    assetKey,
    assetShapes,
    boundsAround,
    FetchedAssetShapes,
    isShapeAsset,
    RADIUS_CIRCLE_STYLE_LAYERS,
    radiusCircle,
    ShapeAssetType,
} from "src/app/pages/home/home-index/field-actions-panel/field-actions-map";
import {
    BeginFieldVisitModalComponent,
    BeginFieldVisitModalContext,
} from "src/app/pages/treatment-bmps/treatment-bmp-detail/begin-field-visit-modal/begin-field-visit-modal.component";
import { MapBounds } from "src/app/shared/components/map/map-bounds";
import { MapGeojsonFeatureClick, MapGeojsonLayerComponent } from "src/app/shared/components/map/map-geojson-layer/map-geojson-layer.component";
import { MapLayerManifestService } from "src/app/shared/components/map/map-layer-manifest.service";
import { isMapUsable } from "src/app/shared/components/map/map-layer-order";
import { createMapPinElement, MAP_PIN_HEIGHT, MAP_PIN_WIDTH, setMapPinColor } from "src/app/shared/components/map/map-marker/map-marker.component";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { FieldVisitService } from "src/app/shared/generated/api/field-visit.service";
import { NearbyAssetService } from "src/app/shared/generated/api/nearby-asset.service";
import { FieldVisitDto } from "src/app/shared/generated/model/field-visit-dto";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { NearbyAssetDto } from "src/app/shared/generated/model/nearby-asset-dto";
import { NearbyAssetsResultDto } from "src/app/shared/generated/model/nearby-assets-result-dto";
import { GeolocationCoordinates, GeolocationFailure, GeolocationService } from "src/app/shared/services/geolocation.service";

type PanelState = "locked" | "locating" | "loading" | "ready" | "error";
type PanelError = GeolocationFailure | "api";
// A BMP's in-progress visit, "none" once the endpoint confirms there isn't one, or where the check stands.
// "failed" is kept distinct from "none": the begin-visit modal trusts what it is handed, and treating an unknown
// answer as "none" can trip the one-in-progress-visit-per-BMP unique index as a raw 500.
type CheckedVisitStatus = FieldVisitDto | "none" | "failed";
type BmpVisitStatus = CheckedVisitStatus | "checking";

const MAX_ROWS = 10;
const DEFAULT_RADIUS_METERS = 100;

// NPT-1123 rework: WQMPs and OVTA areas are areas, not points, so they draw as their real shapes in the
// colours they have on the other maps, rather than as pins indistinguishable from a BMP. The shapes come
// from the map layers the rest of the app draws (NPT-1165); /nearby-assets still supplies the point, which
// is what BMPs use and what every area falls back to if its shape can't be fetched.
const SHAPE_ASSET_LAYERS: Record<ShapeAssetType, MapLayerKey> = {
    WQMP: MapLayerKey.WaterQualityManagementPlans,
    OVTA: MapLayerKey.OnlandVisualTrashAssessmentAreas,
};

/** The panel's pins are smaller than the maps' usual ones, to suit a 320px frame; a hovered pin is full size. */
const SMALL_PIN_WIDTH = 19;
const SMALL_PIN_HEIGHT = 31;
const HOVERED_PIN_CLASS = "nearby-asset-pin--hovered";

interface AssetPin {
    marker: Marker;
    image: HTMLImageElement;
}

// NPT-1123: finds the BMPs, WQMPs and OVTA areas the user is standing next to and puts each one's next action on its row.
// Nothing touches geolocation or the API until the user asks — the panel starts locked.
@Component({
    selector: "field-actions-panel",
    templateUrl: "./field-actions-panel.component.html",
    styleUrls: ["./field-actions-panel.component.scss"],
    imports: [NeptuneMaplibreMapComponent, MapGeojsonLayerComponent, NgTemplateOutlet],
})
export class FieldActionsPanelComponent {
    private geolocationService = inject(GeolocationService);
    private nearbyAssetService = inject(NearbyAssetService);
    private fieldVisitService = inject(FieldVisitService);
    private dialogService = inject(DialogService);
    private mapLayerManifestService = inject(MapLayerManifestService);
    private router = inject(Router);
    private destroyRef = inject(DestroyRef);

    // Signals throughout: under zoneless change detection, map and geolocation callbacks won't re-render plain fields.
    public state = signal<PanelState>("locked");
    public errorKind = signal<PanelError | null>(null);
    public result = signal<NearbyAssetsResultDto | null>(null);
    public userLocation = signal<GeolocationCoordinates | null>(null);
    public hoveredKey = signal<string | null>(null);
    public visitStatusByBmpID = signal<Map<number, BmpVisitStatus>>(new Map());

    public totalCount = computed(() => this.result()?.Assets?.length ?? 0);
    public rows = computed(() => (this.result()?.Assets ?? []).slice(0, MAX_ROWS));
    private radiusMeters = computed(() => this.result()?.RadiusMeters ?? DEFAULT_RADIUS_METERS);
    public radiusLabel = computed(() => `${this.radiusMeters()} m`);
    // The legend only names the types actually on the map, so it stays honest in a 320px frame
    public hasBMPRows = computed(() => this.rows().some((x) => x.AssetType === "BMP"));
    public hasWQMPRows = computed(() => this.rows().some((x) => x.AssetType === "WQMP"));
    public hasOVTARows = computed(() => this.rows().some((x) => x.AssetType === "OVTA"));

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    private readonly mapHost = viewChild(NeptuneMaplibreMapComponent);
    private readonly map = computed(() => this.mapHost()?.map() ?? null);
    /** Where the map opens: a little more than the search radius around the user. */
    public readonly mapBounds = computed<MapBounds>(() => {
        const location = this.userLocation();
        return location ? boundsAround(location, this.radiusMeters()) : ORANGE_COUNTY_BOUNDS;
    });
    public readonly radiusCircle = computed(() => {
        const location = this.userLocation();
        return location ? radiusCircle(location, this.radiusMeters()) : null;
    });
    public readonly radiusCircleStyleLayers = RADIUS_CIRCLE_STYLE_LAYERS;
    public readonly assetShapeStyleLayers = ASSET_SHAPE_STYLE_LAYERS;
    /** The shapes fetched for the rows' WQMPs and OVTA areas. Null until the fetch has answered. */
    private readonly fetchedShapes = signal<FetchedAssetShapes | null>(null);
    /** What the map draws for the rows that are areas, with the hovered one marked. */
    public readonly assetShapes = computed(() => assetShapes(this.rows(), this.fetchedShapes() ?? { WQMP: null, OVTA: null }, this.hoveredKey()).shapes);
    /**
     * The rows drawn as pins: the BMPs, and once the shapes have answered, any area whose shape did not
     * come back. Not while the shapes are on their way, or every area would flash a pin first.
     */
    private readonly pinAssets = computed<NearbyAssetDto[]>(() => {
        const rows = this.rows();
        const fetched = this.fetchedShapes();
        const points = rows.filter((x) => !isShapeAsset(x));
        return fetched ? [...points, ...assetShapes(rows, fetched, null).withoutShape] : points;
    });

    private pinsByKey = new Map<string, AssetPin>();
    private shapeTooltip: Popup | null = null;
    private unlockSubscription: Subscription;
    // Bumped on every unlock/reset so a visit check still in flight from an earlier result set is ignored
    private resultsGeneration = 0;

    constructor() {
        // One request per area type for the handful of ids on screen, rather than one per row.
        effect((onCleanup) => {
            const areas = this.rows().filter(isShapeAsset);
            untracked(() => this.fetchedShapes.set(null));
            if (areas.length === 0) {
                untracked(() => this.fetchedShapes.set({ WQMP: null, OVTA: null }));
                return;
            }
            const shapesOf = (assetType: ShapeAssetType): Observable<GeoJSON.FeatureCollection | null> => {
                const ids = areas.filter((x) => x.AssetType === assetType).map((x) => x.AssetID);
                // A failed fetch must not leave these rows with nothing on the map: they fall back to pins.
                return ids.length === 0 ? of(null) : this.mapLayerManifestService.getFeatures(SHAPE_ASSET_LAYERS[assetType], ids).pipe(catchError(() => of(null)));
            };
            const request = forkJoin({ WQMP: shapesOf("WQMP"), OVTA: shapesOf("OVTA") }).subscribe((shapes) => this.fetchedShapes.set(shapes));
            // Reset, or a second unlock, drops an answer that belongs to the result set before.
            onCleanup(() => request.unsubscribe());
        });

        // The pins: the user, and each row that is drawn as a point.
        effect((onCleanup) => {
            const map = this.map();
            const assets = this.pinAssets();
            const location = this.userLocation();
            if (!map || !isMapUsable(map)) {
                return;
            }
            const markers: Marker[] = [];
            const pins = new Map<string, AssetPin>();
            if (location) {
                const image = this.smallPin("blue", "Your location");
                // The user's own pin is not a row: it takes no pointer, so what is under it can be hovered.
                image.style.pointerEvents = "none";
                markers.push(new Marker({ element: image, anchor: "bottom" }).setLngLat([location.longitude, location.latitude]).addTo(map));
            }
            for (const asset of assets) {
                const key = assetKey(asset);
                const image = this.smallPin("orange", asset.AssetName ?? "");
                image.title = asset.AssetName ?? "";
                image.addEventListener("mouseenter", () => this.hoveredKey.set(key));
                image.addEventListener("mouseleave", () => this.hoveredKey.set(null));
                const marker = new Marker({ element: image, anchor: "bottom" }).setLngLat([asset.Longitude, asset.Latitude]).addTo(map);
                markers.push(marker);
                pins.set(key, { marker, image });
            }
            this.pinsByKey = pins;
            // A row hovered while its pin was being built should show at once.
            untracked(() => this.applyPinHighlight(this.hoveredKey()));
            onCleanup(() => {
                this.pinsByKey = new Map();
                markers.forEach((marker) => marker.remove());
            });
        });

        effect(() => this.applyPinHighlight(this.hoveredKey()));

        this.destroyRef.onDestroy(() => {
            this.unlockSubscription?.unsubscribe();
            this.shapeTooltip?.remove();
        });
    }

    public keyFor(asset: NearbyAssetDto): string {
        return assetKey(asset);
    }

    public unlock(): void {
        this.unlockSubscription?.unsubscribe();
        this.clearResults();
        this.errorKind.set(null);
        this.state.set("locating");

        this.unlockSubscription = this.geolocationService
            .getCurrentPosition()
            .pipe(
                catchError((failure: GeolocationFailure) => this.fail(failure)),
                tap((coordinates) => {
                    this.userLocation.set(coordinates);
                    this.state.set("loading");
                }),
                switchMap((coordinates) => this.nearbyAssetService.listNearbyAsset(coordinates.latitude, coordinates.longitude).pipe(catchError(() => this.fail("api")))),
                tap((result) => {
                    this.result.set(result);
                    this.state.set("ready");
                }),
                switchMap(() => this.loadInProgressVisits())
            )
            .subscribe((statusByBmpID) => this.visitStatusByBmpID.set(statusByBmpID));
    }

    public reset(): void {
        this.unlockSubscription?.unsubscribe();
        this.clearResults();
        this.errorKind.set(null);
        this.state.set("locked");
    }

    private smallPin(color: "orange" | "blue", label: string): HTMLImageElement {
        const image = createMapPinElement(color, label);
        image.width = SMALL_PIN_WIDTH;
        image.height = SMALL_PIN_HEIGHT;
        return image;
    }

    /**
     * The pointer moved onto one of the area shapes, or off them: the same two-way link the pins have
     * (AC 37-39), and the area's name shown beside the pointer.
     */
    public onShapeHover(hover: MapGeojsonFeatureClick | null): void {
        this.shapeTooltip?.remove();
        this.shapeTooltip = null;
        const map = this.map();
        if (!hover || !map || !isMapUsable(map)) {
            this.hoveredKey.set(null);
            return;
        }
        this.hoveredKey.set(String(hover.properties["assetKey"] ?? "") || null);
        const name = String(hover.properties["assetName"] ?? "");
        if (name) {
            // setText, not setHTML: the name is text a user typed.
            this.shapeTooltip = new Popup({ closeButton: false, closeOnClick: false, focusAfterOpen: false, offset: 8, className: "map-tooltip" })
                .setLngLat(hover.lngLat)
                .setText(name)
                .addTo(map);
        }
    }

    public onRowEnter(asset: NearbyAssetDto): void {
        this.hoveredKey.set(this.keyFor(asset));
    }

    public onRowLeave(): void {
        this.hoveredKey.set(null);
    }

    public actionLabel(asset: NearbyAssetDto): string {
        switch (asset.AssetType) {
            case "BMP": {
                const status = this.visitStatusFor(asset);
                if (status === "failed") return "Retry Visit Check";
                return typeof status === "object" ? "Continue Visit" : "Start Visit";
            }
            case "WQMP":
                return "Start O&M Verification";
            case "OVTA":
                return "Start OVTA";
            default:
                return "Open";
        }
    }

    // BMP labels depend on the in-progress lookup; hold the button until it answers so we never offer "Start" on a BMP with a visit underway
    public isActionPending(asset: NearbyAssetDto): boolean {
        return asset.AssetType === "BMP" && this.visitStatusFor(asset) === "checking";
    }

    public isVisitCheckFailed(asset: NearbyAssetDto): boolean {
        return asset.AssetType === "BMP" && this.visitStatusFor(asset) === "failed";
    }

    public runAction(asset: NearbyAssetDto): void {
        switch (asset.AssetType) {
            case "BMP": {
                const status = this.visitStatusFor(asset);
                if (typeof status === "object") {
                    this.router.navigate(["/field-visits", status.FieldVisitID]);
                } else {
                    // "none" and "failed" both re-ask the endpoint right before acting, so a visit started
                    // elsewhere since the panel loaded (or a check that failed) never reaches the modal as "none"
                    this.recheckThenStartVisit(asset.AssetID, status === "none");
                }
                break;
            }
            case "WQMP":
                this.router.navigate(["/water-quality-management-plans", asset.AssetID, "verifications", "new"]);
                break;
            case "OVTA":
                // Straight to Initiate (skipping Instructions) so the pre-selection query params survive
                this.router.navigate(["/trash", "onland-visual-trash-assessments", "new", "initiate-ovta"], {
                    queryParams: { ovtaAreaID: asset.AssetID, jurisdictionID: asset.StormwaterJurisdictionID },
                });
                break;
        }
    }

    private visitStatusFor(asset: NearbyAssetDto): BmpVisitStatus {
        return this.visitStatusByBmpID().get(asset.AssetID) ?? "checking";
    }

    private setVisitStatus(treatmentBMPID: number, status: BmpVisitStatus): void {
        this.visitStatusByBmpID.update((statuses) => new Map(statuses).set(treatmentBMPID, status));
    }

    // openModalWhenConfirmed: the user clicked Start, so open the modal once the fresh answer is in.
    // From a failed check, just refresh the row so the user sees the real Start/Continue choice first.
    private recheckThenStartVisit(treatmentBMPID: number, openModalWhenConfirmed: boolean): void {
        const generation = this.resultsGeneration;
        this.setVisitStatus(treatmentBMPID, "checking");
        this.checkInProgressVisit(treatmentBMPID)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((status) => {
                // The user hit Reset (or unlocked again) while this was in flight; don't open a modal over the new state
                if (generation !== this.resultsGeneration) {
                    return;
                }
                this.setVisitStatus(treatmentBMPID, status);
                if (openModalWhenConfirmed && status !== "failed") {
                    this.openBeginFieldVisitModal(treatmentBMPID, status === "none" ? null : status);
                }
            });
    }

    private checkInProgressVisit(treatmentBMPID: number): Observable<CheckedVisitStatus> {
        return this.fieldVisitService.getInProgressForTreatmentBMPFieldVisit(treatmentBMPID).pipe(
            // No in-progress visit is a successful null/204; only a failed request lands in catchError
            map((visit): CheckedVisitStatus => visit ?? "none"),
            catchError(() => of<CheckedVisitStatus>("failed"))
        );
    }

    private openBeginFieldVisitModal(treatmentBMPID: number, inProgressFieldVisit: FieldVisitDto | null): void {
        this.dialogService
            .open(BeginFieldVisitModalComponent, {
                data: { treatmentBMPID, inProgressFieldVisit } as BeginFieldVisitModalContext,
            })
            .afterClosed$.subscribe((result) => {
                if (result) {
                    this.router.navigate(["/field-visits", result.FieldVisitID]);
                }
            });
    }

    private loadInProgressVisits(): Observable<Map<number, BmpVisitStatus>> {
        const bmpIDs = this.rows()
            .filter((x) => x.AssetType === "BMP")
            .map((x) => x.AssetID);
        if (bmpIDs.length === 0) {
            return of(new Map());
        }
        return forkJoin(bmpIDs.map((id) => this.checkInProgressVisit(id).pipe(map((status) => [id, status] as [number, BmpVisitStatus])))).pipe(map((pairs) => new Map(pairs)));
    }

    private fail(kind: PanelError): Observable<never> {
        this.errorKind.set(kind);
        this.state.set("error");
        return EMPTY;
    }

    private clearResults(): void {
        this.resultsGeneration++;
        this.result.set(null);
        this.userLocation.set(null);
        this.hoveredKey.set(null);
        this.visitStatusByBmpID.set(new Map());
        // The map itself is torn down by the template's @if, and its pins and shapes go with it.
        this.shapeTooltip?.remove();
        this.shapeTooltip = null;
    }

    /** The hovered row's pin is drawn full size in the selected colour, above its neighbours. */
    private applyPinHighlight(hoveredKey: string | null): void {
        this.pinsByKey.forEach((pin, key) => {
            const isHovered = key === hoveredKey;
            setMapPinColor(pin.image, isHovered ? "selected" : "orange");
            pin.image.width = isHovered ? MAP_PIN_WIDTH : SMALL_PIN_WIDTH;
            pin.image.height = isHovered ? MAP_PIN_HEIGHT : SMALL_PIN_HEIGHT;
            pin.image.classList.toggle(HOVERED_PIN_CLASS, isHovered);
            pin.marker.getElement().style.zIndex = isHovered ? "1" : "";
        });
    }
}
