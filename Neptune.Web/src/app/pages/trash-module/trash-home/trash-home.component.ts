import { Component, DestroyRef, OnInit, computed, effect, inject, signal, viewChild } from "@angular/core";
import type { FilterSpecification, MapMouseEvent } from "maplibre-gl";
import { AuthenticationService } from "src/app/services/authentication.service";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { PersonDto } from "src/app/shared/generated/model/person-dto";
import { RoleEnum } from "src/app/shared/generated/enum/role-enum";
import { NeptunePageTypeEnum } from "src/app/shared/generated/enum/neptune-page-type-enum";
import { CustomRichTextComponent } from "src/app/shared/components/custom-rich-text/custom-rich-text.component";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { NoteComponent } from "src/app/shared/components/note/note.component";
import { AsyncPipe, DatePipe, DecimalPipe } from "@angular/common";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import {
    BehaviorSubject,
    Observable,
    Subject,
    catchError,
    combineLatest,
    defer,
    distinctUntilChanged,
    filter,
    finalize,
    map,
    merge,
    of,
    scan,
    shareReplay,
    startWith,
    switchMap,
    withLatestFrom,
} from "rxjs";
import {
    inJurisdiction,
    OvtaAreaScoreType,
    pickTrashGeneratingUnit,
    TRASH_RESULT_TYPES,
    trashResultLayer,
    TREATMENT_BMP_TRASH_CAPTURE_LEGEND,
    treatmentBMPPinColor,
} from "src/app/pages/trash-module/trash-home/trash-home-map";
import { boundsOfBoundingBox, MapBounds } from "src/app/shared/components/map/map-bounds";
import { asFeatureCollection } from "src/app/shared/components/map/map-feature-collection";
import { MapGeojsonLayerComponent } from "src/app/shared/components/map/map-geojson-layer/map-geojson-layer.component";
import { MapLayerManifestService } from "src/app/shared/components/map/map-layer-manifest.service";
import { isMapUsable } from "src/app/shared/components/map/map-layer-order";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapLayerFeaturesComponent } from "src/app/shared/components/map/map-layer-features/map-layer-features.component";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { MapLegendComponent } from "src/app/shared/components/map/map-legend/map-legend.component";
import { keepIDsFilter, MapLayerStyleLayer, outlineStyleLayers } from "src/app/shared/components/map/map-layer-styles";
import { MapPointClusterLayerComponent } from "src/app/shared/components/map/map-point-cluster-layer/map-point-cluster-layer.component";
import { treatmentBMPPinLabel, treatmentBMPPopupContent } from "src/app/shared/components/map/map-treatment-bmp-popup";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { NgSelectModule } from "@ng-select/ng-select";
import { FormsModule, ReactiveFormsModule } from "@angular/forms";
import { FieldDefinitionComponent } from "src/app/shared/components/field-definition/field-definition.component";
import { StormwaterJurisdictionService } from "src/app/shared/generated/api/stormwater-jurisdiction.service";
import { AreaBasedAcreCalculationsDto } from "src/app/shared/generated/model/area-based-acre-calculations-dto";
import { LoadResultsDto } from "src/app/shared/generated/model/load-results-dto";
import { OVTAResultsDto } from "src/app/shared/generated/model/ovta-results-dto";
import { OnlandVisualTrashAssessmentAreaDetailDto, StormwaterJurisdictionDisplayDto, TrashGeneratingUnitDto } from "src/app/shared/generated/model/models";
import { TrashGeneratingUnitByStormwaterJurisdictionService } from "src/app/shared/generated/api/trash-generating-unit-by-stormwater-jurisdiction.service";
import { LoadingDirective } from "src/app/shared/directives/loading.directive";
import { TrashGeneratingUnitService } from "src/app/shared/generated/api/trash-generating-unit.service";
import { ModalService, ModalSizeEnum, ModalThemeEnum } from "src/app/shared/services/modal/modal.service";
import { ScoreDescriptionsComponent } from "../ovtas/score-descriptions/score-descriptions.component";
import { TreatmentBMPService } from "src/app/shared/generated/api/treatment-bmp.service";
import { OnlandVisualTrashAssessmentAreaService } from "src/app/shared/generated/api/onland-visual-trash-assessment-area.service";
import { BtnGroupRadioInputComponent, IBtnGroupRadioInputOption } from "src/app/shared/components/inputs/btn-group-radio-input/btn-group-radio-input.component";
import { OvtaResultsTableComponent } from "src/app/pages/trash-module/trash-home/ovta-results-table/ovta-results-table.component";

@Component({
    selector: "trash-home",
    templateUrl: "./trash-home.component.html",
    styleUrls: ["./trash-home.component.scss"],
    imports: [
        AlertDisplayComponent,
        CustomRichTextComponent,
        AsyncPipe,
        RouterLink,
        NeptuneMaplibreMapComponent,
        MapLayerComponent,
        MapLayerFeaturesComponent,
        MapLayerPanelComponent,
        MapLegendComponent,
        MapGeojsonLayerComponent,
        MapPointClusterLayerComponent,
        NgSelectModule,
        FormsModule,
        ReactiveFormsModule,
        FieldDefinitionComponent,
        DecimalPipe,
        DatePipe,
        LoadingDirective,
        NoteComponent,
        BtnGroupRadioInputComponent,
        OvtaResultsTableComponent,
    ],
})
export class TrashHomeComponent implements OnInit {
    public readonly MapLayerKey = MapLayerKey;

    private readonly destroyRef = inject(DestroyRef);
    private readonly mapLayerManifestService = inject(MapLayerManifestService);
    public currentUser$: Observable<PersonDto>;

    public richTextTypeID: number = NeptunePageTypeEnum.TrashHomePage;

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    private readonly mapHost = viewChild(NeptuneMaplibreMapComponent);
    /** True once the map has loaded; the page shows a spinner until then. */
    public get mapIsReady(): boolean {
        return !!this.mapHost()?.map();
    }

    public stormwaterJurisdictions$: Observable<Array<StormwaterJurisdictionDisplayDto>>;
    private readonly selectedStormwaterJurisdictionIdSubject = new BehaviorSubject<number | null>(null);

    public currentStormwaterJurisdiction$!: Observable<StormwaterJurisdictionDisplayDto>;
    public selectedStormwaterJurisdictionId$!: Observable<number>;

    /** The jurisdiction the page is showing, for the map: its outline, and the filter on the result layer. */
    private readonly mapJurisdictionID = signal<number | null>(null);
    public readonly mapJurisdictionIDs = computed<number[]>(() => {
        const id = this.mapJurisdictionID();
        return id === null ? [] : [id];
    });
    /** The selected jurisdiction, outlined heavily in orange with no fill. */
    public readonly selectedJurisdictionStyleLayers: MapLayerStyleLayer[] = [{ id: "line", type: "line", paint: { "line-color": "#ff6c2d", "line-width": 5 } }];
    /** The units, OVTA areas and land use blocks are drawn for the selected jurisdiction only. */
    public readonly resultLayerFilter = computed<FilterSpecification | null>(() => keepIDsFilter("StormwaterJurisdictionID", this.mapJurisdictionIDs()));

    // Signals behind plain properties, so the dropdown can stay two-way bound and the map still follows.
    private readonly resultType = signal<string>(TRASH_RESULT_TYPES[0]);
    public get currentResultType(): string {
        return this.resultType();
    }
    public set currentResultType(value: string) {
        this.resultType.set(value);
    }
    public resultTypes = [...TRASH_RESULT_TYPES];

    // NPT-1126: which score the OVTA Areas map layer is colored by. Independent of the results table's switches.
    private readonly ovtaScoreType = signal<OvtaAreaScoreType>("MostRecent");
    public get ovtaMapScoreType(): OvtaAreaScoreType {
        return this.ovtaScoreType();
    }
    public set ovtaMapScoreType(value: OvtaAreaScoreType) {
        this.ovtaScoreType.set(value);
    }

    /** The layer that draws what is being viewed; null for "No Metric, Map Overlay". */
    public readonly resultLayer = computed(() => trashResultLayer(this.resultType(), this.ovtaScoreType()));

    /** The result layer and the jurisdiction outlines are on when the map opens; the rest are there to switch on. */
    public readonly mapLayersOn = signal({
        result: true,
        jurisdictions: true,
        landUseBlocks: false,
        delineations: false,
        wqmps: false,
        regionalSubbasins: false,
        permitTypes: false,
        treatmentBMPs: false,
    });
    private readonly resultMapLayer = viewChild<MapLayerComponent>("resultMapLayer");
    private readonly jurisdictionsLayer = viewChild<MapLayerComponent>("jurisdictionsLayer");
    private readonly landUseBlocksLayer = viewChild<MapLayerComponent>("landUseBlocksLayer");
    private readonly delineationsLayer = viewChild<MapLayerComponent>("delineationsLayer");
    private readonly wqmpsLayer = viewChild<MapLayerComponent>("wqmpsLayer");
    private readonly regionalSubbasinsLayer = viewChild<MapLayerComponent>("regionalSubbasinsLayer");
    private readonly permitTypesLayer = viewChild<MapLayerComponent>("permitTypesLayer");
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => {
        const on = this.mapLayersOn();
        const resultLayer = this.resultLayer();
        return [
            ...(resultLayer ? [panelItemForMapLayer("result", resultLayer.layerKey, resultLayer.styleVariant, on.result, this.resultMapLayer())] : []),
            panelItemForMapLayer("jurisdictions", MapLayerKey.Jurisdictions, "jurisdictionOrange", on.jurisdictions, this.jurisdictionsLayer()),
            panelItemForMapLayer("landUseBlocks", MapLayerKey.LandUseBlocks, "landUseBlock", on.landUseBlocks, this.landUseBlocksLayer()),
            panelItemForMapLayer("delineations", MapLayerKey.Delineations, "delineationVerified", on.delineations, this.delineationsLayer()),
            panelItemForMapLayer("wqmps", MapLayerKey.WaterQualityManagementPlans, "wqmpTrashCaptureStatus", on.wqmps, this.wqmpsLayer()),
            { key: "treatmentBMPs", title: "BMPs", visible: on.treatmentBMPs, legend: TREATMENT_BMP_TRASH_CAPTURE_LEGEND },
            panelItemForMapLayer("regionalSubbasins", MapLayerKey.RegionalSubbasins, "regionalSubbasin", on.regionalSubbasins, this.regionalSubbasinsLayer()),
            panelItemForMapLayer("permitTypes", MapLayerKey.LandUseBlocks, "permitType", on.permitTypes, this.permitTypesLayer()),
        ];
    });

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    public readonly ovtaMapScoreTypeOptions: IBtnGroupRadioInputOption[] = [
        { label: "Most Recent", value: "MostRecent" },
        { label: "Baseline", value: "Baseline" },
        { label: "Progress", value: "Progress" },
    ];
    // The toggle is re-created whenever OVTA-Based Results is re-selected, so highlight the current choice, not the first option.
    public get ovtaMapScoreTypeLabel(): string {
        return this.ovtaMapScoreTypeOptions.find((x) => x.value == this.ovtaMapScoreType)?.label;
    }

    public areaBasedResults$: Observable<ResultsViewModel<AreaBasedAcreCalculationsDto>>;
    public loadResults$: Observable<ResultsViewModel<LoadResultsDto>>;
    public ovtaResults$: Observable<ResultsViewModel<OVTAResultsDto>>;
    /** Where the map goes: the selected jurisdiction. */
    public mapBounds$: Observable<MapBounds>;

    public isLoadingAreaBased$: Observable<boolean>;
    public isLoadingLoadResults$: Observable<boolean>;
    public isLoadingOvtaResults$: Observable<boolean>;

    private readonly loadingDeltaSubject = new Subject<number>();
    public readonly isLoading$ = this.loadingDeltaSubject.pipe(
        startWith(0),
        scan((count, delta) => Math.max(0, count + delta), 0),
        map((count) => count > 0),
        distinctUntilChanged(),
        shareReplay({ bufferSize: 1, refCount: true })
    );

    // Subjects and observables for the selected feature (TGU and OVTA)
    private tguSubject = new BehaviorSubject<TrashGeneratingUnitDto | null>(null);
    public tguDto$: Observable<TrashGeneratingUnitDto | null> = this.tguSubject.asObservable(); //OnlandVisualTrashAssessmentAreaSimpleDto
    /** The shape of the unit whose details are showing, drawn over the map in orange. */
    public readonly selectedUnit = signal<GeoJSON.Feature | null>(null);
    public readonly selectedUnitStyleLayers = outlineStyleLayers("#ff6c2d", 2, 0.3);
    private ovtaSubject = new BehaviorSubject<OnlandVisualTrashAssessmentAreaDetailDto | null>(null);
    public ovtaAreaDto$: Observable<OnlandVisualTrashAssessmentAreaDetailDto | null> = this.ovtaSubject.asObservable();

    // Combined observable used by the template for a single async subscription
    public selectedFeature$: Observable<{ tgu: TrashGeneratingUnitDto | null; ovta: OnlandVisualTrashAssessmentAreaDetailDto | null }>;

    public lastUpdateDate$: Observable<string>;

    /** The jurisdiction's inventory-verified BMPs, as pins coloured by trash capture status. */
    public treatmentBMPs$: Observable<GeoJSON.FeatureCollection | null>;
    public readonly treatmentBMPPinColor = treatmentBMPPinColor;
    public readonly treatmentBMPPinLabel = treatmentBMPPinLabel;
    /** A BMP's page opens in a new tab, so the map keeps its place. */
    public readonly treatmentBMPPopupContent = (properties: Record<string, unknown>): HTMLElement => treatmentBMPPopupContent(properties);

    constructor(
        private authenticationService: AuthenticationService,
        private router: Router,
        private route: ActivatedRoute,
        private stormwaterJurisdictionService: StormwaterJurisdictionService,
        private trashResultsByJurisdictionService: TrashGeneratingUnitByStormwaterJurisdictionService,
        private trashGeneratingUnitService: TrashGeneratingUnitService,
        private treatmentBMPService: TreatmentBMPService,
        private onlandVisualTrashAssessmentAreaService: OnlandVisualTrashAssessmentAreaService,
        private modalService: ModalService
    ) {
        // A click on the map shows what is there: see `identify`.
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
    }

    // Tracks the request on the page-wide counter and converts the outcome into a ResultsViewModel so a
    // failed HTTP call emits { failed: true } instead of erroring the stream.
    private toResultsViewModel$<T>(request$: Observable<T>): Observable<ResultsViewModel<T>> {
        return this.trackRequest$(request$).pipe(
            map((dto): ResultsViewModel<T> => ({ dto, failed: false })),
            catchError(() => of<ResultsViewModel<T>>({ dto: null, failed: true }))
        );
    }

    // NPT-1126 rework: also true again from each jurisdiction change until the new results arrive. The spinner covers the
    // section, so the last jurisdiction's notes (e.g. the Progress-without-Baseline list) don't linger while loading.
    // The section stays rendered underneath, so the OVTA table keeps its Track and View choices.
    private isLoadingSection$<T>(results$: Observable<ResultsViewModel<T>>): Observable<boolean> {
        return merge(this.currentStormwaterJurisdiction$.pipe(map(() => true)), results$.pipe(map(() => false))).pipe(startWith(true), distinctUntilChanged());
    }

    private trackRequest$<T>(source$: Observable<T>): Observable<T> {
        return defer(() => {
            this.loadingDeltaSubject.next(1);
            return source$.pipe(finalize(() => this.loadingDeltaSubject.next(-1)));
        });
    }

    public ngOnInit(): void {
        this.currentUser$ = this.authenticationService.getCurrentUser();

        this.stormwaterJurisdictions$ = this.stormwaterJurisdictionService.listViewableStormwaterJurisdiction().pipe(shareReplay({ bufferSize: 1, refCount: true }));

        this.currentStormwaterJurisdiction$ = combineLatest([this.stormwaterJurisdictions$, this.selectedStormwaterJurisdictionIdSubject]).pipe(
            map(([jurisdictions, selectedId]) => {
                const selected = jurisdictions.find((x) => x.StormwaterJurisdictionID === selectedId);
                return selected ?? jurisdictions[0] ?? null;
            }),
            filter((x): x is StormwaterJurisdictionDisplayDto => x != null),
            shareReplay({ bufferSize: 1, refCount: true })
        );

        this.selectedStormwaterJurisdictionId$ = this.currentStormwaterJurisdiction$.pipe(
            map((x) => x.StormwaterJurisdictionID),
            distinctUntilChanged(),
            shareReplay({ bufferSize: 1, refCount: true })
        );
        // The map's layers read the jurisdiction as a signal.
        this.selectedStormwaterJurisdictionId$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((id) => this.mapJurisdictionID.set(id));

        this.lastUpdateDate$ = this.trashGeneratingUnitService.getLastUpdateDateTrashGeneratingUnit();

        // NPT-1128 rework: a failed request used to error the stream, which left the results section spinning
        // forever with nothing rendered (the HTTP error interceptor is silent on 500s). Each results request is
        // wrapped in a view model so the template can distinguish "loaded", "failed" and empty-data cases.
        this.areaBasedResults$ = this.currentStormwaterJurisdiction$.pipe(
            switchMap((x) =>
                this.toResultsViewModel$(
                    this.trashResultsByJurisdictionService.getAreaBasedResultsCalculationsTrashGeneratingUnitByStormwaterJurisdiction(x.StormwaterJurisdictionID)
                )
            ),
            shareReplay({ bufferSize: 1, refCount: true })
        );

        this.loadResults$ = this.currentStormwaterJurisdiction$.pipe(
            switchMap((x) =>
                this.toResultsViewModel$(
                    this.trashResultsByJurisdictionService.getLoadBasedResultsCalculationsTrashGeneratingUnitByStormwaterJurisdiction(x.StormwaterJurisdictionID)
                )
            ),
            shareReplay({ bufferSize: 1, refCount: true })
        );

        this.ovtaResults$ = this.currentStormwaterJurisdiction$.pipe(
            switchMap((x) =>
                this.toResultsViewModel$(
                    this.trashResultsByJurisdictionService.getOVTABasedResultsCalculationsTrashGeneratingUnitByStormwaterJurisdiction(x.StormwaterJurisdictionID)
                )
            ),
            shareReplay({ bufferSize: 1, refCount: true })
        );

        // Given a new box, the map moves to it: choosing another jurisdiction takes the map there.
        this.mapBounds$ = this.currentStormwaterJurisdiction$.pipe(
            switchMap((x) => this.trackRequest$(this.stormwaterJurisdictionService.getBoundingBoxByJurisdictionIDStormwaterJurisdiction(x.StormwaterJurisdictionID))),
            map((boundingBox) => boundsOfBoundingBox(boundingBox) ?? ORANGE_COUNTY_BOUNDS),
            shareReplay({ bufferSize: 1, refCount: true })
        );

        // Per-section loading: true until that section's own request settles (success or failure).
        // Deliberately not OR'd with the page-wide isLoading$: an unrelated slow request (BMPs, bounding box)
        // must not pin a section's spinner after its own data has arrived.
        this.isLoadingAreaBased$ = this.isLoadingSection$(this.areaBasedResults$);
        this.isLoadingLoadResults$ = this.isLoadingSection$(this.loadResults$);
        this.isLoadingOvtaResults$ = this.isLoadingSection$(this.ovtaResults$);

        this.treatmentBMPs$ = this.currentStormwaterJurisdiction$.pipe(
            switchMap((x) =>
                this.trackRequest$(this.treatmentBMPService.listInventoryVerifiedTreatmentBMPsByJurisdictionIDAsFeatureCollectionTreatmentBMP(x.StormwaterJurisdictionID))
            ),
            map((response) => asFeatureCollection(response)),
            // The BMP pins are an extra: if they can't be read, the rest of the map still works.
            catchError(() => of(null)),
            shareReplay({ bufferSize: 1, refCount: true })
        );

        // combined selected feature stream (tgu + ovta)
        this.selectedFeature$ = combineLatest([this.tguDto$, this.ovtaAreaDto$]).pipe(map(([tgu, ovta]) => ({ tgu, ovta })));
    }

    public onJurisdictionSelected(selectedJurisdiction: number | StormwaterJurisdictionDisplayDto | null) {
        const selectedId = typeof selectedJurisdiction === "number" ? selectedJurisdiction : selectedJurisdiction?.StormwaterJurisdictionID;
        if (selectedId == null) {
            return;
        }

        this.selectedStormwaterJurisdictionIdSubject.next(selectedId);

        // Clear selected feature state on jurisdiction change.
        this.tguSubject.next(null);
        this.ovtaSubject.next(null);
        this.selectedUnit.set(null);
        this.identifyGeneration++;
    }

    /** Counts up with every click and jurisdiction change, so a slower answer to an earlier click is dropped. */
    private identifyGeneration = 0;

    private readonly onMapClick = (event: MapMouseEvent): void => {
        // While "View Drainage Areas" is on, a click starts a trace and nothing else.
        if (this.mapHost()?.isTracingDrainageArea()) {
            return;
        }
        // A click on a BMP pin or in its popup is for that pin.
        const target = event.originalEvent?.target as Element | null;
        if (target && !target.classList?.contains("maplibregl-canvas")) {
            return;
        }
        this.identify(event.lngLat.lng, event.lngLat.lat);
    };

    /**
     * Show what is at a point: the trash generating unit there (outlined on the map, with its details in
     * the Selected Feature card) and the OVTA area there, of the selected jurisdiction only. Both are looked
     * up whichever layer the map is drawing, as before.
     */
    private identify(longitude: number, latitude: number): void {
        const generation = ++this.identifyGeneration;
        const isCurrent = () => generation === this.identifyGeneration;

        this.mapLayerManifestService
            .getFeaturesAt(MapLayerKey.TrashGeneratingUnits, longitude, latitude)
            .pipe(
                catchError(() => of<GeoJSON.FeatureCollection>({ type: "FeatureCollection", features: [] })),
                takeUntilDestroyed(this.destroyRef)
            )
            .subscribe((units) => {
                if (!isCurrent()) {
                    return;
                }
                const unit = pickTrashGeneratingUnit(inJurisdiction(units.features, this.mapJurisdictionID()));
                this.selectedUnit.set(unit);
                const trashGeneratingUnitID = Number(unit?.properties?.["TrashGeneratingUnitID"]);
                if (!unit || !Number.isFinite(trashGeneratingUnitID)) {
                    this.tguSubject.next(null);
                    return;
                }
                this.trashGeneratingUnitService
                    .getTrashGeneratingUnit(trashGeneratingUnitID)
                    .pipe(takeUntilDestroyed(this.destroyRef))
                    .subscribe((dto) => {
                        if (isCurrent()) {
                            this.tguSubject.next(dto);
                        }
                    });
            });

        this.mapLayerManifestService
            .getFeaturesAt(MapLayerKey.OnlandVisualTrashAssessmentAreas, longitude, latitude)
            .pipe(
                catchError(() => of<GeoJSON.FeatureCollection>({ type: "FeatureCollection", features: [] })),
                takeUntilDestroyed(this.destroyRef)
            )
            .subscribe((areas) => {
                if (!isCurrent()) {
                    return;
                }
                const onlandVisualTrashAssessmentAreaID = Number(inJurisdiction(areas.features, this.mapJurisdictionID())[0]?.properties?.["OnlandVisualTrashAssessmentAreaID"]);
                if (!Number.isFinite(onlandVisualTrashAssessmentAreaID)) {
                    this.ovtaSubject.next(null);
                    return;
                }
                this.onlandVisualTrashAssessmentAreaService
                    .getOnlandVisualTrashAssessmentArea(onlandVisualTrashAssessmentAreaID)
                    .pipe(takeUntilDestroyed(this.destroyRef))
                    .subscribe((dto) => {
                        if (isCurrent()) {
                            this.ovtaSubject.next(dto);
                        }
                    });
            });
    }

    public userIsUnassigned(currentUser: PersonDto) {
        if (!currentUser) {
            return false; // doesn't exist != unassigned
        }

        return currentUser.RoleID === RoleEnum.Unassigned;
    }

    public userIsOCTAGrantReviewer(currentUser: PersonDto) {
        if (!currentUser) {
            return false;
        }

        return currentUser.IsOCTAGrantReviewer;
    }

    public isUserAnAdministrator(currentUser: PersonDto) {
        return this.authenticationService.isUserAnAdministrator(currentUser);
    }

    public login(): void {
        this.authenticationService.login();
    }

    public signUp(): void {
        this.authenticationService.signUp();
    }

    public onOvtaMapScoreTypeChange(scoreType: OvtaAreaScoreType): void {
        this.ovtaMapScoreType = scoreType;
    }

    showScoreDefinitions() {
        this.modalService.open(ScoreDescriptionsComponent, null, { CloseOnClickOut: false, TopLayer: false, ModalSize: ModalSizeEnum.Large, ModalTheme: ModalThemeEnum.Light });
    }
}

export interface ResultsViewModel<T> {
    dto: T | null;
    failed: boolean;
}
