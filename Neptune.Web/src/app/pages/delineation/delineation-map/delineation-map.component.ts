import { Component, computed, DestroyRef, effect, inject, OnInit, signal, untracked, viewChild } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { AsyncPipe } from "@angular/common";
import { FormControl, FormsModule, ReactiveFormsModule } from "@angular/forms";
import { BehaviorSubject, catchError, map, Observable, of, shareReplay, tap } from "rxjs";
import { FilterSpecification, LngLatBoundsLike, MapMouseEvent, Marker } from "maplibre-gl";

import { DelineationDto } from "src/app/shared/generated/model/delineation-dto";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { TreatmentBMPDelineationMapDto } from "src/app/shared/generated/model/treatment-bmp-delineation-map-dto";
import { DelineationTypeEnum } from "src/app/shared/generated/enum/delineation-type-enum";
import { NeptunePageTypeEnum } from "src/app/shared/generated/enum/neptune-page-type-enum";

import { DelineationService } from "src/app/shared/generated/api/delineation.service";
import { TreatmentBMPService } from "src/app/shared/generated/api/treatment-bmp.service";
import { RegionalSubbasinService } from "src/app/shared/generated/api/regional-subbasin.service";
import { StormwaterJurisdictionService } from "src/app/shared/generated/api/stormwater-jurisdiction.service";

import { AlertService } from "src/app/shared/services/alert.service";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";
import { ConfirmService } from "src/app/shared/services/confirm/confirm.service";

import { escapeHtml } from "src/app/shared/helpers/html-escape";
import { delineationFieldsFor, delineationMapPins, smallestShape, withBMPChanged } from "src/app/pages/delineation/delineation-map/delineation-map-shapes";
import { boundsOfBoundingBox, boundsOfGeoJSON, MapBounds } from "src/app/shared/components/map/map-bounds";
import type { MapDrawGeometry } from "src/app/shared/components/map/map-draw.service";
import { MapGeojsonLayerComponent } from "src/app/shared/components/map/map-geojson-layer/map-geojson-layer.component";
import { MapLayerManifestService } from "src/app/shared/components/map/map-layer-manifest.service";
import { isMapUsable } from "src/app/shared/components/map/map-layer-order";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { DELINEATION_RULES, outlineStyleLayers } from "src/app/shared/components/map/map-layer-styles";
import { MapLayerComponent, MapLayerFeatureClick } from "src/app/shared/components/map/map-layer/map-layer.component";
import { createMapPinElement } from "src/app/shared/components/map/map-marker/map-marker.component";
import { MapPinClick, MapPointClusterLayerComponent } from "src/app/shared/components/map/map-point-cluster-layer/map-point-cluster-layer.component";
import { MapPolygonEditorComponent, POLYGON_EDITOR_COLOR } from "src/app/shared/components/map/map-polygon-editor/map-polygon-editor.component";
import { featureOfGeometry, polygonGeometryOf } from "src/app/shared/components/map/map-polygon-geometry";
import { MapReferenceLayerKey, MapReferenceLayersComponent } from "src/app/shared/components/map/map-reference-layers/map-reference-layers.component";
import { treatmentBMPPinLabel } from "src/app/shared/components/map/map-treatment-bmp-popup";
import { MapZoomHintComponent } from "src/app/shared/components/map/map-zoom-hint/map-zoom-hint.component";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";

import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { IconComponent } from "src/app/shared/components/icon/icon.component";
import { FormFieldComponent, FormFieldType } from "src/app/shared/components/forms/form-field/form-field.component";

type EditMode = "idle" | "editingDistributed" | "editingCentralized" | "editingLocation";

type DelineationMapLayer = "treatmentBMPs" | "verifiedDelineations" | "provisionalDelineations" | "parcels";

/** While a click on the map places the BMP, the pointer is a crosshair (scss/components/_maplibre.scss). */
const PLACING_POINT_CLASS = "map-placing-point";

/** Parcels are served from this zoom; closer out there are too many to a tile. */
const PARCELS_MIN_ZOOM = 13;

/** The most delineations under one click that are fetched to find the smallest. */
const MAX_CLICK_CANDIDATES = 20;

/** A map that goes to one small delineation stops zooming in here; closer than this the basemap is a blur. */
const CLOSEST_FIT_ZOOM = 18;

/** The zoom the map goes to for one BMP: the pin layer stops clustering past zoom 16. */
const SINGLE_PIN_ZOOM = 17;

function statusFilter(delineationStatus: string): FilterSpecification {
    return ["==", ["get", "DelineationStatus"], delineationStatus] as unknown as FilterSpecification;
}

/** The legend labels of the delineation style's rules for one status. */
function legendLabelsFor(delineationStatus: string): Set<string> {
    return new Set(DELINEATION_RULES.filter((rule) => rule.delineationStatus === delineationStatus).map((rule) => rule.label));
}

@Component({
    selector: "delineation-map",
    templateUrl: "./delineation-map.component.html",
    styleUrls: ["./delineation-map.component.scss"],
    imports: [
        AsyncPipe,
        FormsModule,
        ReactiveFormsModule,
        RouterLink,
        NeptuneMaplibreMapComponent,
        MapLayerComponent,
        MapLayerPanelComponent,
        MapGeojsonLayerComponent,
        MapPointClusterLayerComponent,
        MapPolygonEditorComponent,
        MapReferenceLayersComponent,
        MapZoomHintComponent,
        PageHeaderComponent,
        AlertDisplayComponent,
        IconComponent,
        FormFieldComponent,
    ],
})
export class DelineationMapComponent implements OnInit {
    public readonly MapLayerKey = MapLayerKey;
    public DelineationTypeEnum = DelineationTypeEnum;
    public FormFieldType = FormFieldType;
    public customRichTextTypeID = NeptunePageTypeEnum.DelineationMap;

    private readonly destroyRef = inject(DestroyRef);
    private readonly mapLayerManifestService = inject(MapLayerManifestService);

    /** Where the map opens: the caller's jurisdictions. */
    public mapBounds$: Observable<MapBounds>;
    public initData$: Observable<boolean>;

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    public mapHeight = window.innerHeight - window.innerHeight * 0.2 + "px";
    private readonly mapHost = viewChild(NeptuneMaplibreMapComponent);

    /** Every BMP the caller may delineate, as the API listed them and as this page has since changed them. */
    private readonly bmps = signal<TreatmentBMPDelineationMapDto[]>([]);
    /** The BMPs as pins. Rebuilt only when a BMP moves, so selecting one doesn't redraw every pin. */
    public readonly bmpPins = signal<GeoJSON.FeatureCollection | null>(null);
    public readonly treatmentBMPPinLabel = treatmentBMPPinLabel;

    public selectedBMP = signal<TreatmentBMPDelineationMapDto | null>(null);
    public selectedDelineation = signal<DelineationDto | null>(null);
    public readonly selectedTreatmentBMPID = computed(() => this.selectedBMP()?.TreatmentBMPID ?? null);
    /**
     * Where the map has been asked to go and hasn't yet: a BMP's pin, or a delineation's box. It waits
     * here when the page is opened on a BMP and the list arrives before the map has loaded.
     */
    private readonly placeToGoTo = signal<{ point: [number, number] } | { bounds: MapBounds } | null>(null);
    public editMode = signal<EditMode>("idle");
    // NPT-981 r3 (KE): "Edit Delineation" on an existing delineation reopens the flow-type
    // chooser (Distributed / Centralized) so the user can re-delineate OR switch the type —
    // mirroring the legacy "Delineate Drainage Area" control (radio select + Delineate button).
    public choosingFlowType = signal<boolean>(false);
    // Bound to the chooser radios via ngModel. Null until the user picks, which keeps the
    // Delineate button disabled (matches the legacy disabled-until-selected behavior).
    // A signal behind a plain property, so the radios can stay two-way bound.
    private readonly flowType = signal<DelineationTypeEnum | null>(null);
    public get selectedFlowType(): DelineationTypeEnum | null {
        return this.flowType();
    }
    public set selectedFlowType(value: DelineationTypeEnum | null) {
        this.flowType.set(value);
    }

    /** The selected BMP's delineation, outlined in yellow. Hidden while it is being redrawn or retraced. */
    public readonly selectedDelineationShape = computed<GeoJSON.Feature | null>(() => {
        const mode = this.editMode();
        if (mode === "editingDistributed" || mode === "editingCentralized") {
            return null;
        }
        const geometry = polygonGeometryOf(this.selectedDelineation()?.Geometry);
        return geometry ? featureOfGeometry(geometry) : null;
    });
    public readonly selectedDelineationStyleLayers = outlineStyleLayers("#ffff00", 3, 0.2);

    /** The distributed delineation being drawn or reshaped. The polygon editor writes every change to it. */
    public readonly draftGeometry = signal<MapDrawGeometry | null>(null);
    private readonly polygonEditor = viewChild(MapPolygonEditorComponent);
    /** The upstream catchment traced for a centralized delineation: shown as it is, not reshaped here. */
    private readonly tracedGeometry = signal<GeoJSON.Geometry | null>(null);
    public readonly tracedShape = computed<GeoJSON.Feature | null>(() => {
        const geometry = this.tracedGeometry();
        return geometry ? { type: "Feature", geometry, properties: {} } : null;
    });
    public readonly draftStyleLayers = outlineStyleLayers(POLYGON_EDITOR_COLOR, 2, 0.4);

    /** Where the preview pin starts when "Edit Location" is chosen; null while no location is being edited. */
    private readonly locationPreviewStart = signal<{ longitude: number; latitude: number } | null>(null);
    private locationPreviewMarker: Marker | null = null;
    private pendingLocation: { lat: number; lng: number } | null = null;

    public pendingDelineationType: DelineationTypeEnum = DelineationTypeEnum.Distributed;

    public verifiedControl = new FormControl<boolean>(false, { nonNullable: true });

    private readonly savingSubject = new BehaviorSubject<boolean>(false);
    public readonly saving$ = this.savingSubject.asObservable();

    // The layers.
    /** The background layers this map offers besides its own; the jurisdictions are on when it opens. */
    public readonly referenceLayerKeys: readonly MapReferenceLayerKey[] = ["regionalSubbasins", "stormwaterNetwork", "jurisdictions", "wqmps"];
    private readonly referenceLayers = viewChild(MapReferenceLayersComponent);
    public readonly verifiedFilter = statusFilter("Verified");
    public readonly provisionalFilter = statusFilter("Provisional");
    private readonly verifiedLayer = viewChild<MapLayerComponent>("verifiedLayer");
    private readonly provisionalLayer = viewChild<MapLayerComponent>("provisionalLayer");
    private readonly parcelsLayer = viewChild<MapLayerComponent>("parcelsLayer");
    public readonly parcelsMinZoom = computed(() => this.parcelsLayer()?.served()?.MinZoom ?? PARCELS_MIN_ZOOM);
    public readonly mapLayersOn = signal<Record<DelineationMapLayer, boolean>>({ treatmentBMPs: true, verifiedDelineations: true, provisionalDelineations: true, parcels: false });
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => {
        const on = this.mapLayersOn();
        const verified = panelItemForMapLayer("verifiedDelineations", MapLayerKey.Delineations, "delineation", on.verifiedDelineations, this.verifiedLayer());
        const provisional = panelItemForMapLayer("provisionalDelineations", MapLayerKey.Delineations, "delineation", on.provisionalDelineations, this.provisionalLayer());
        const verifiedLabels = legendLabelsFor("Verified");
        const provisionalLabels = legendLabelsFor("Provisional");
        return [
            { key: "treatmentBMPs", title: "Treatment BMPs", visible: on.treatmentBMPs, pin: "orange" },
            { ...verified, title: "Delineations (Verified)", legend: verified.legend?.filter((row) => verifiedLabels.has(row.label)) },
            { ...provisional, title: "Delineations (Provisional)", legend: provisional.legend?.filter((row) => provisionalLabels.has(row.label)) },
            ...(this.referenceLayers()?.panelItems() ?? []),
            panelItemForMapLayer("parcels", MapLayerKey.Parcels, "parcel", on.parcels, this.parcelsLayer()),
        ];
    });

    public setMapLayerOn(change: MapLayerPanelChange): void {
        if (this.referenceLayers()?.setVisible(change)) {
            return;
        }
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    constructor(
        private route: ActivatedRoute,
        private alertService: AlertService,
        private confirmService: ConfirmService,
        private treatmentBMPService: TreatmentBMPService,
        private delineationService: DelineationService,
        private regionalSubbasinService: RegionalSubbasinService,
        private stormwaterJurisdictionService: StormwaterJurisdictionService
    ) {
        // Clicks on the map: see `onMapClick`.
        effect((onCleanup) => {
            const map = this.mapHost()?.map();
            if (!map || !isMapUsable(map)) {
                return;
            }
            map.on("click", this.onMapClick);
            onCleanup(() => {
                if (isMapUsable(map)) {
                    map.off("click", this.onMapClick);
                }
            });
        });

        // Take the map where it has been asked to go, once there is a map to take.
        effect(() => {
            const map = this.mapHost()?.map();
            const place = this.placeToGoTo();
            if (!map || !place || !isMapUsable(map)) {
                return;
            }
            untracked(() => {
                this.placeToGoTo.set(null);
                if ("point" in place) {
                    // Close enough that the BMP has a pin of its own and isn't inside a cluster.
                    map.flyTo({ center: place.point, zoom: Math.max(map.getZoom(), SINGLE_PIN_ZOOM), duration: 600 });
                } else {
                    map.fitBounds(place.bounds as LngLatBoundsLike, { padding: 50, maxZoom: CLOSEST_FIT_ZOOM, duration: 600 });
                }
            });
        });

        // NPT-981 r3 (KE id-26): while a BMP's location is being edited, a distinct, draggable PREVIEW pin
        // stands at the candidate location and the real BMP pin stays where it is until Save. Moving the
        // real pin on every map click read as an autosave.
        effect((onCleanup) => {
            const map = this.mapHost()?.map();
            const start = this.locationPreviewStart();
            if (!map || !start || !isMapUsable(map)) {
                return;
            }
            const marker = new Marker({ element: createMapPinElement("selected", "New location for the BMP"), anchor: "bottom", draggable: true })
                .setLngLat([start.longitude, start.latitude])
                .addTo(map);
            // Above the BMP pins, the selected one included.
            marker.getElement().style.zIndex = "2";
            marker.on("drag", () => {
                const lngLat = marker.getLngLat();
                this.pendingLocation = { lat: lngLat.lat, lng: lngLat.lng };
            });
            this.locationPreviewMarker = marker;
            // NPT-981 r3 (KE id-27): a crosshair everywhere on the map while a click places the BMP.
            map.getCanvasContainer().classList.add(PLACING_POINT_CLASS);
            onCleanup(() => {
                this.locationPreviewMarker = null;
                marker.remove();
                if (isMapUsable(map)) {
                    map.getCanvasContainer().classList.remove(PLACING_POINT_CLASS);
                }
            });
        });
    }

    public ngOnInit(): void {
        this.mapBounds$ = this.stormwaterJurisdictionService.getBoundingBoxStormwaterJurisdiction().pipe(
            map((boundingBox) => boundsOfBoundingBox(boundingBox) ?? ORANGE_COUNTY_BOUNDS),
            catchError(() => of(ORANGE_COUNTY_BOUNDS))
        );

        this.initData$ = this.treatmentBMPService.listForDelineationMapTreatmentBMP().pipe(
            tap((bmps) => {
                this.bmps.set(bmps);
                this.bmpPins.set(delineationMapPins(bmps));
                this.maybeSelectFromQueryParam();
            }),
            map(() => true),
            shareReplay(1)
        );

        this.verifiedControl.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((isVerified) => {
            const delineation = this.selectedDelineation();
            if (!delineation || delineation.IsVerified === isVerified) {
                return;
            }
            this.applyVerifiedChange(isVerified);
        });
    }

    private applyVerifiedChange(isVerified: boolean): void {
        const delineation = this.selectedDelineation();
        if (!delineation) {
            return;
        }
        this.savingSubject.next(true);
        this.delineationService.setVerifiedDelineation(delineation.DelineationID, { IsVerified: isVerified }).subscribe({
            next: () => {
                this.savingSubject.next(false);
                this.alertService.pushAlert(new Alert(`Delineation marked ${isVerified ? "Verified" : "Provisional"}.`, AlertContext.Success, true));
                this.reloadSelectedDelineation();
                // The delineation moves from one of the two status layers to the other.
                this.refreshDelineationLayers();
            },
            error: () => {
                this.savingSubject.next(false);
                // revert UI to server state
                this.verifiedControl.setValue(delineation.IsVerified, { emitEvent: false });
            },
        });
    }

    private maybeSelectFromQueryParam(): void {
        const treatmentBMPID = Number(this.route.snapshot.queryParamMap.get("treatmentBMPID"));
        if (!treatmentBMPID) {
            return;
        }
        const bmp = this.findBMP(treatmentBMPID);
        if (bmp) {
            this.selectBMP(bmp);
        }
    }

    private findBMP(treatmentBMPID: number): TreatmentBMPDelineationMapDto | undefined {
        return this.bmps().find((x) => x.TreatmentBMPID === treatmentBMPID);
    }

    // NPT-981 r3: BMP pins are click-to-select only. Relocating a BMP is done via a separate preview
    // pin in startEditLocation (KE id-26), so a BMP's own pin is never dragged.
    public onTreatmentBMPPinClick(click: MapPinClick): void {
        if (this.editMode() !== "idle") {
            return;
        }
        const bmp = this.findBMP(Number(click.id));
        if (bmp) {
            this.selectBMP(bmp);
        }
    }

    /** Whether the click now being handled landed on the map itself and not on a pin or control over it. */
    private lastClickWasOnTheMap = true;

    private readonly onMapClick = (event: MapMouseEvent): void => {
        const target = event.originalEvent?.target as Element | null;
        this.lastClickWasOnTheMap = !target || !!target.classList?.contains("maplibregl-canvas");

        // While a BMP's location is being edited, a click on the map moves the preview pin there.
        // A click on a pin is not a new position, and while "View Drainage Areas" is on a click starts a trace.
        if (this.editMode() !== "editingLocation" || !this.lastClickWasOnTheMap || this.mapHost()?.isTracingDrainageArea()) {
            return;
        }
        this.pendingLocation = { lat: event.lngLat.lat, lng: event.lngLat.lng };
        if (this.locationPreviewMarker) {
            this.locationPreviewMarker.setLngLat(event.lngLat);
        } else {
            // A BMP that had no position gets its preview pin with the first click.
            this.locationPreviewStart.set({ longitude: event.lngLat.lng, latitude: event.lngLat.lat });
        }
    };

    /** The delineations under the click being handled, from both status layers: id, and its BMP's id. */
    private readonly clickedDelineations = new Map<number, number>();
    /** Counts up with each click on delineations, so a slower answer to an earlier click is dropped. */
    private delineationClickGeneration = 0;

    /**
     * A click on a delineation selects its BMP. The Verified and Provisional layers each report the click,
     * so what they found is gathered and settled once both have spoken (`settleDelineationClick`).
     */
    public onDelineationClick(click: MapLayerFeatureClick): void {
        // NPT-981 r3 (KE id-19): ignore delineation-polygon clicks unless we're idle. While
        // drawing/editing/tracing/moving, a stray polygon click must not hijack the selection.
        if (this.editMode() !== "idle" || this.mapHost()?.isTracingDrainageArea()) {
            return;
        }
        if (this.clickedDelineations.size === 0) {
            queueMicrotask(() => this.settleDelineationClick());
        }
        const topTreatmentBMPID = Number(click.properties["TreatmentBMPID"]);
        for (const id of click.ids) {
            const delineationID = Number(id);
            if (Number.isInteger(delineationID) && delineationID > 0 && !this.clickedDelineations.has(delineationID)) {
                // Only the top shape's attributes come with the click; the rest are looked up if needed.
                this.clickedDelineations.set(delineationID, delineationID === Number(click.id) ? topTreatmentBMPID : NaN);
            }
        }
    }

    /**
     * Select the BMP of the delineation the click meant. Delineations overlap, a distributed one usually
     * sitting inside a centralized one, so when several are under the click they are fetched whole and the
     * smallest is taken. BMPs outside the caller's jurisdictions aren't in the list; clicking such a
     * delineation does nothing.
     */
    private settleDelineationClick(): void {
        const clicked = new Map(this.clickedDelineations);
        this.clickedDelineations.clear();
        const generation = ++this.delineationClickGeneration;
        // A click on a BMP pin over a delineation is for the pin.
        if (!this.lastClickWasOnTheMap || this.editMode() !== "idle" || clicked.size === 0) {
            return;
        }

        const topTreatmentBMPID = [...clicked.values()].find((treatmentBMPID) => Number.isFinite(treatmentBMPID));
        if (clicked.size === 1 && topTreatmentBMPID != null) {
            this.selectBMPFromDelineation(topTreatmentBMPID);
            return;
        }

        const delineationIDs = [...clicked.keys()].slice(0, MAX_CLICK_CANDIDATES);
        this.mapLayerManifestService
            .getFeatures(MapLayerKey.Delineations, delineationIDs)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: (collection) => {
                    if (generation !== this.delineationClickGeneration || this.editMode() !== "idle") {
                        return;
                    }
                    const selectable = collection.features.filter((feature) => this.findBMP(Number(feature.properties?.["TreatmentBMPID"])));
                    const smallest = smallestShape(selectable);
                    if (smallest) {
                        this.selectBMPFromDelineation(Number(smallest.properties?.["TreatmentBMPID"]));
                    }
                },
                // The shapes couldn't be compared; the one drawn on top is the next best guess.
                error: () => {
                    if (generation === this.delineationClickGeneration && this.editMode() === "idle" && topTreatmentBMPID != null) {
                        this.selectBMPFromDelineation(topTreatmentBMPID);
                    }
                },
            });
    }

    private selectBMPFromDelineation(treatmentBMPID: number): void {
        const bmp = this.findBMP(treatmentBMPID);
        if (bmp) {
            // Polygon click → populate the panel but do NOT auto-zoom (KE id-19b / id-23: the
            // map flew away erratically). Only pin clicks zoom.
            this.selectBMP(bmp, false);
        }
    }

    /** @param zoomToSelection take the map to the selection. True for pin clicks + deep-link;
     *  false for delineation-polygon clicks (KE id-19b). */
    public selectBMP(bmp: TreatmentBMPDelineationMapDto, zoomToSelection: boolean = true): void {
        this.cancelEdit(false);
        this.choosingFlowType.set(false);
        this.selectedFlowType = null;
        this.selectedBMP.set(bmp);
        this.selectedDelineation.set(null);
        // To the BMP's pin first; if it has a delineation the map moves on to that when it arrives.
        if (zoomToSelection && Number.isFinite(bmp.Longitude) && Number.isFinite(bmp.Latitude) && bmp.Longitude && bmp.Latitude) {
            this.placeToGoTo.set({ point: [bmp.Longitude, bmp.Latitude] });
        }

        const requestedID = bmp.TreatmentBMPID;
        this.delineationService
            .getForTreatmentBMPDelineation(requestedID)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((dto) => {
                if (this.selectedBMP()?.TreatmentBMPID !== requestedID) {
                    return;
                }
                this.selectedDelineation.set(dto);
                this.applyDelineationToSelectedBMP(dto);
                if (zoomToSelection) {
                    this.goToSelectedDelineation();
                }
            });
    }

    /** Take the map to the selected BMP's delineation, if it has one. */
    private goToSelectedDelineation(): void {
        this.goToShape(polygonGeometryOf(this.selectedDelineation()?.Geometry));
    }

    private goToShape(geometry: GeoJSON.Geometry | null): void {
        const bounds = boundsOfGeoJSON(geometry);
        if (bounds) {
            this.placeToGoTo.set({ bounds });
        }
    }

    /** NPT-981 r3: have the Verified and Provisional layers pick up a delineation that was just saved,
     *  reshaped, deleted or moved between them. Without it the map keeps drawing the shape from before
     *  (KE id-21 ghost-after-edit, id-23 deleted-polygon-lingers). */
    private refreshDelineationLayers(): void {
        void this.verifiedLayer()?.reload();
        void this.provisionalLayer()?.reload();
    }

    /** Open the flow-type chooser for an existing delineation (the "Edit Delineation" action),
     *  pre-selecting the delineation's current type so re-delineating the same type is one click
     *  and switching is just picking the other radio. */
    public openFlowTypeChooser(): void {
        this.selectedFlowType = this.selectedDelineation()?.DelineationTypeID ?? null;
        this.choosingFlowType.set(true);
    }

    public closeFlowTypeChooser(): void {
        this.choosingFlowType.set(false);
    }

    /** Hint text under the radios, mirroring the legacy "Choose a delineation option" copy. */
    public flowTypeHint(): string {
        if (this.selectedFlowType === DelineationTypeEnum.Distributed) {
            return "Draw the drainage area on the map.";
        }
        if (this.selectedFlowType === DelineationTypeEnum.Centralized) {
            return "The delineation will be computed by tracing Regional Subbasins upstream.";
        }
        return "";
    }

    /** The legacy "Delineate" button: enter draw (Distributed) or trace (Centralized) mode for
     *  the selected flow type. The selected type becomes the saved DelineationTypeID, so picking
     *  the opposite radio switches the delineation's type on save. */
    public beginDelineate(): void {
        if (this.selectedFlowType === DelineationTypeEnum.Distributed) {
            this.startEditDistributed();
        } else if (this.selectedFlowType === DelineationTypeEnum.Centralized) {
            this.startEditCentralized();
        }
    }

    public deleteDelineation(): void {
        const bmp = this.selectedBMP();
        const delineation = this.selectedDelineation();
        if (!bmp || !delineation) {
            return;
        }
        this.confirmService
            .confirm({
                title: "Delete Delineation",
                message: `<p>You are about to delete the delineation for <strong>${escapeHtml(bmp.TreatmentBMPName)}</strong>.</p><p>This action cannot be undone. Are you sure you wish to proceed?</p>`,
                buttonClassYes: "btn btn-danger",
                buttonTextYes: "Delete",
                buttonTextNo: "Cancel",
            })
            .then((confirmed) => {
                if (!confirmed) {
                    return;
                }
                this.savingSubject.next(true);
                this.delineationService.deleteForTreatmentBMPDelineation(bmp.TreatmentBMPID).subscribe({
                    next: () => {
                        this.savingSubject.next(false);
                        this.alertService.pushAlert(new Alert("Delineation deleted.", AlertContext.Success, true));
                        this.selectedDelineation.set(null);
                        this.applyDelineationToSelectedBMP(null);
                        this.refreshDelineationLayers();
                    },
                    error: () => this.savingSubject.next(false),
                });
            });
    }

    public startEditDistributed(): void {
        if (!this.selectedBMP()) {
            return;
        }
        this.editMode.set("editingDistributed");
        this.pendingDelineationType = DelineationTypeEnum.Distributed;

        const polygonEditor = this.polygonEditor();
        const existing = polygonGeometryOf(this.selectedDelineation()?.Geometry);
        if (existing) {
            // The delineation as it is, with its corners out, ready to reshape.
            polygonEditor?.setShape(existing, true);
        } else {
            // NPT-981 r3 (KE id-18): drop straight into draw mode instead of making the user
            // hunt for the "Add Delineation" button.
            polygonEditor?.setShape(null);
            polygonEditor?.startDraw();
        }
    }

    public startEditCentralized(): void {
        const bmp = this.selectedBMP();
        if (!bmp) {
            return;
        }
        this.editMode.set("editingCentralized");
        this.pendingDelineationType = DelineationTypeEnum.Centralized;

        this.regionalSubbasinService
            .getUpstreamDelineationForBMPRegionalSubbasin(bmp.TreatmentBMPID)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: (feature: any) => {
                    // The trace was cancelled, or another BMP picked, while the answer was on its way.
                    if (this.editMode() !== "editingCentralized" || this.selectedBMP()?.TreatmentBMPID !== bmp.TreatmentBMPID) {
                        return;
                    }
                    if (!feature?.geometry) {
                        this.alertService.pushAlert(new Alert("No upstream catchment available for this BMP.", AlertContext.Warning, true));
                        this.cancelEdit();
                        return;
                    }
                    // NPT-981 r3 (KE id-22): centralized delineations are traced from the RSB network,
                    // not hand-edited. The traced geometry is display-only: the user accepts it with
                    // Save or asks for changes via Request Revision (both in the panel during trace mode).
                    this.tracedGeometry.set(feature.geometry as GeoJSON.Geometry);
                    this.goToShape(feature.geometry as GeoJSON.Geometry);
                },
                error: () => {
                    if (this.editMode() !== "editingCentralized" || this.selectedBMP()?.TreatmentBMPID !== bmp.TreatmentBMPID) {
                        return;
                    }
                    this.alertService.pushAlert(new Alert("Failed to load upstream catchment.", AlertContext.Danger, true));
                    this.cancelEdit();
                },
            });
    }

    public startEditLocation(): void {
        const bmp = this.selectedBMP();
        if (!bmp) {
            return;
        }
        this.cancelEdit(false);
        this.editMode.set("editingLocation");

        if (Number.isFinite(bmp.Latitude) && Number.isFinite(bmp.Longitude)) {
            // Seed pending location to the current position so Save without further interaction
            // is a no-op rather than an error. The preview pin is put there by the effect above.
            this.pendingLocation = { lat: bmp.Latitude, lng: bmp.Longitude };
            this.locationPreviewStart.set({ longitude: bmp.Longitude, latitude: bmp.Latitude });
        }
    }

    public saveEdit(): void {
        const bmp = this.selectedBMP();
        if (!bmp) {
            return;
        }
        const mode = this.editMode();

        if (mode === "editingLocation") {
            if (!this.pendingLocation) {
                this.alertService.pushAlert(new Alert("Click on the map to choose a new location before saving.", AlertContext.Warning, true));
                return;
            }
            const newLat = this.pendingLocation.lat;
            const newLng = this.pendingLocation.lng;
            this.savingSubject.next(true);
            this.treatmentBMPService.updateLocationTreatmentBMP(bmp.TreatmentBMPID, { Latitude: newLat, Longitude: newLng }).subscribe({
                next: () => {
                    this.savingSubject.next(false);
                    this.alertService.pushAlert(new Alert("Treatment BMP location updated.", AlertContext.Success, true));
                    // The selected BMP is a copy of its entry in the list, so both are given the new
                    // position, and the pins are rebuilt from the list.
                    const moved = { Latitude: newLat, Longitude: newLng };
                    this.bmps.update((bmps) => withBMPChanged(bmps, bmp.TreatmentBMPID, moved));
                    this.selectedBMP.update((selected) => (selected?.TreatmentBMPID === bmp.TreatmentBMPID ? { ...selected, ...moved } : selected));
                    // NPT-981 r3 (KE): the map doesn't move after a save — the user is already looking
                    // at the spot they just edited.
                    this.bmpPins.set(delineationMapPins(this.bmps()));
                    this.clearLocationPreview();
                    this.editMode.set("idle");
                    this.reloadSelectedDelineation();
                },
                error: () => this.savingSubject.next(false),
            });
            return;
        }

        if (mode === "editingDistributed" || mode === "editingCentralized") {
            const geometry = mode === "editingDistributed" ? this.draftGeometry() : this.tracedGeometry();
            if (!geometry) {
                this.alertService.pushAlert(new Alert("Draw or trace a delineation before saving.", AlertContext.Warning, true));
                return;
            }
            const geoJson: GeoJSON.Feature = { type: "Feature", geometry, properties: {} };
            this.savingSubject.next(true);
            this.delineationService
                .upsertForTreatmentBMPDelineation(bmp.TreatmentBMPID, {
                    DelineationTypeID: this.pendingDelineationType,
                    GeoJson: JSON.stringify(geoJson),
                })
                .subscribe({
                    next: (dto) => {
                        this.savingSubject.next(false);
                        this.alertService.pushAlert(new Alert("Delineation saved.", AlertContext.Success, true));
                        this.clearDraft();
                        this.editMode.set("idle");
                        this.selectedDelineation.set(dto);
                        this.applyDelineationToSelectedBMP(dto);
                        this.refreshDelineationLayers();
                    },
                    error: () => this.savingSubject.next(false),
                });
        }
    }

    /** @param goToDelineation take the map back to the selected BMP's delineation, as Cancel does. */
    public cancelEdit(goToDelineation: boolean = true): void {
        if (this.editMode() === "idle") {
            return;
        }
        this.clearDraft();
        this.clearLocationPreview();
        this.editMode.set("idle");
        // Return to the default action view rather than dropping back into the flow-type chooser.
        this.choosingFlowType.set(false);
        if (goToDelineation) {
            this.goToSelectedDelineation();
        }
    }

    /** Take the delineation being drawn, reshaped or traced off the map. */
    private clearDraft(): void {
        this.polygonEditor()?.setShape(null);
        this.draftGeometry.set(null);
        this.tracedGeometry.set(null);
    }

    private clearLocationPreview(): void {
        // NPT-981 r3: tear down the preview pin + cursor. The real BMP pin was never moved, so there's
        // nothing to revert on cancel; on save, the pins are rebuilt with the BMP at its new position.
        this.pendingLocation = null;
        this.locationPreviewStart.set(null);
    }

    private reloadSelectedDelineation(): void {
        const bmp = this.selectedBMP();
        if (!bmp) {
            return;
        }
        const requestedID = bmp.TreatmentBMPID;
        // reloadSelectedDelineation only runs after a save/verify-toggle — the map never moves (the
        // user is already on the area they edited).
        this.delineationService
            .getForTreatmentBMPDelineation(requestedID)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((dto) => {
                if (this.selectedBMP()?.TreatmentBMPID !== requestedID) {
                    return;
                }
                this.selectedDelineation.set(dto);
                this.applyDelineationToSelectedBMP(dto);
            });
    }

    /** Record on the selected BMP, and on its entry in the list, what its delineation now is. */
    private applyDelineationToSelectedBMP(dto: DelineationDto | null): void {
        const bmp = this.selectedBMP();
        if (!bmp) {
            return;
        }
        const fields = delineationFieldsFor(dto);
        this.bmps.update((bmps) => withBMPChanged(bmps, bmp.TreatmentBMPID, fields));
        this.selectedBMP.set({ ...bmp, ...fields });
        this.verifiedControl.setValue(dto?.IsVerified ?? false, { emitEvent: false });
    }

    public requestRevisionUrl(): string {
        const bmp = this.selectedBMP();
        if (!bmp) {
            return "#";
        }
        return `/delineation/revision-requests/new/${bmp.TreatmentBMPID}`;
    }

    public bmpDetailUrl(): string {
        const bmp = this.selectedBMP();
        if (!bmp) {
            return "#";
        }
        return `/treatment-bmps/${bmp.TreatmentBMPID}`;
    }

    public delineationStatusLabel(): string {
        const delineation = this.selectedDelineation();
        if (!delineation) {
            return "None";
        }
        return delineation.IsVerified ? "Verified" : "Provisional";
    }

    public delineationTypeName(): string {
        const delineation = this.selectedDelineation();
        if (!delineation) {
            return "No delineation provided";
        }
        return delineation.DelineationTypeName;
    }

    public delineationAreaLabel(): string {
        const delineation = this.selectedDelineation();
        if (!delineation || delineation.DelineationArea == null) {
            return "—";
        }
        return `${delineation.DelineationArea} ac`;
    }
}
