import { Component, computed, DestroyRef, ElementRef, inject, signal, viewChild, ViewChild } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { PageHeaderComponent } from "../../../../shared/components/page-header/page-header.component";
import { AlertDisplayComponent } from "../../../../shared/components/alert-display/alert-display.component";
import { Router } from "@angular/router";
import { Input } from "@angular/core";
import { catchError, merge, Observable, of, Subject, switchMap, tap } from "rxjs";
import type { FilterSpecification } from "maplibre-gl";
import { AsyncPipe } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { OnlandVisualTrashAssessmentService } from "src/app/shared/generated/api/onland-visual-trash-assessment.service";
import { OnlandVisualTrashAssessmentObservationService } from "src/app/shared/generated/api/onland-visual-trash-assessment-observation.service";
import { OnlandVisualTrashAssessmentAddRemoveParcelsDto, OnlandVisualTrashAssessmentSelectAreaContextDto } from "src/app/shared/generated/model/models";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";
import { AlertService } from "src/app/shared/services/alert.service";
import { OvtaWorkflowProgressService } from "src/app/shared/services/ovta-workflow-progress.service";
import { WorkflowBodyComponent } from "../../../../shared/components/workflow-body/workflow-body.component";
import { OvtaAreaSourceTypeEnum } from "src/app/shared/generated/enum/ovta-area-source-type-enum";
import { BtnGroupRadioInputComponent, IBtnGroupRadioInputOption } from "src/app/shared/components/inputs/btn-group-radio-input/btn-group-radio-input.component";
import { NoteComponent } from "src/app/shared/components/note/note.component";
import { PARCELS_MIN_ZOOM, PARCELS_ZOOM_HINT, selectedLandUseBlockStyleLayers } from "src/app/pages/trash-module/ovta-workflow/ovta-workflow-map-layers";
import { landUseBlockIsInJurisdiction } from "src/app/pages/trash-module/ovta-workflow/ovta-workflow-map-rules";
import { isLocatedObservation, observationPins } from "src/app/pages/trash-module/ovtas/observations-map/observation-pins";
import { boundsOfPoints, MapBounds } from "src/app/shared/components/map/map-bounds";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { MapLayerSelectionComponent } from "src/app/shared/components/map/map-layer-selection/map-layer-selection.component";
import { highlightLegendRow, highlightStyleLayers, keepIDsFilter } from "src/app/shared/components/map/map-layer-styles";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapOvtaAreaLayerComponent, OVTA_TRANSECT_LAYER_TITLE, OVTA_TRANSECT_LEGEND } from "src/app/shared/components/map/map-ovta-area-layer/map-ovta-area-layer.component";
import { MapPointClusterLayerComponent } from "src/app/shared/components/map/map-point-cluster-layer/map-point-cluster-layer.component";
import { MapZoomHintComponent } from "src/app/shared/components/map/map-zoom-hint/map-zoom-hint.component";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";

@Component({
    selector: "trash-ovta-add-remove-parcels",
    imports: [
        PageHeaderComponent,
        AlertDisplayComponent,
        NeptuneMaplibreMapComponent,
        MapLayerComponent,
        MapLayerPanelComponent,
        MapLayerSelectionComponent,
        MapOvtaAreaLayerComponent,
        MapPointClusterLayerComponent,
        MapZoomHintComponent,
        AsyncPipe,
        FormsModule,
        BtnGroupRadioInputComponent,
        WorkflowBodyComponent,
        NoteComponent,
    ],
    templateUrl: "./trash-ovta-add-remove-parcels.component.html",
    styleUrl: "./trash-ovta-add-remove-parcels.component.scss",
})
export class TrashOvtaAddRemoveParcelsComponent {
    public readonly MapLayerKey = MapLayerKey;

    private readonly destroyRef = inject(DestroyRef);
    private readonly onlandVisualTrashAssessmentObservationService = inject(OnlandVisualTrashAssessmentObservationService);

    @Input() onlandVisualTrashAssessmentID!: number;
    @ViewChild("alertAnchor", { read: ElementRef }) alertAnchor?: ElementRef<HTMLElement>;
    /** Ping from the template (Refresh button) to re-fetch the context after backend regenerates
     * DraftGeometry from observations. Wired into selectAreaContext$ via merge() so a single
     * async-pipe subscription drives both initial load and refresh. */
    public refreshTrigger$ = new Subject<void>();
    public selectAreaContext$: Observable<OnlandVisualTrashAssessmentSelectAreaContextDto>;
    private readonly selectAreaContext = signal<OnlandVisualTrashAssessmentSelectAreaContextDto | null>(null);
    /** Counts the contexts loaded: the first, then one for each Refresh. The map goes to the parcels of each. */
    public readonly contextGeneration = signal(0);
    public isLoadingSubmit = false;
    public isLoading: boolean = false;

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    private readonly mapHost = viewChild(NeptuneMaplibreMapComponent);
    /** The assessment's observations, as pins. Null until they have been read; the map waits for them to know where to open. */
    public readonly observationPins = signal<GeoJSON.FeatureCollection | null>(null);
    /** Where the map opens: on the observations. */
    public readonly mapBounds = signal<MapBounds>(ORANGE_COUNTY_BOUNDS);

    public OvtaAreaSourceTypeEnum = OvtaAreaSourceTypeEnum;
    // A signal behind a plain property, so the toggle can stay two-way bound and the map still follows.
    private readonly sourceType = signal<OvtaAreaSourceTypeEnum>(OvtaAreaSourceTypeEnum.Parcel);
    public get sourceTypeID(): OvtaAreaSourceTypeEnum {
        return this.sourceType();
    }
    public set sourceTypeID(value: OvtaAreaSourceTypeEnum) {
        this.sourceType.set(value);
    }
    public sourceTypeOptions: IBtnGroupRadioInputOption[] = [];
    /** The parcels, or the land use blocks, the assessment area is made of. A click on the map adds or removes one. */
    public readonly selectedParcelIDs = signal<number[]>([]);
    public readonly selectedLandUseBlockIDs = signal<number[]>([]);
    public readonly selectedParcelStyleLayers = highlightStyleLayers();
    public readonly selectedLandUseBlockStyleLayers = selectedLandUseBlockStyleLayers();

    /** True when the area was hand-refined on the Refine step — picker is locked until the user
     * presses Refresh, which clears DraftGeometry server-side and the flag flips back to false. */
    public readonly isLockedPendingRefresh = computed(() => this.selectAreaContext()?.IsDraftGeometryManuallyRefined === true);
    /**
     * Whether a click on the map adds or removes a shape. Not while the area is locked, so a stray click
     * can't silently replace the hand-refined shape, and not while "View Drainage Areas" has the clicks.
     */
    public readonly isSelectionClickable = computed(() => !this.isLockedPendingRefresh() && !(this.mapHost()?.isTracingDrainageArea() ?? false));

    private readonly jurisdictionID = computed(() => this.selectAreaContext()?.StormwaterJurisdictionID ?? null);
    /** The land use blocks drawn, and the ones a click can pick, are the assessment's own jurisdiction's. */
    public readonly landUseBlocksFilter = computed<FilterSpecification | null>(() => {
        const jurisdictionID = this.jurisdictionID();
        return keepIDsFilter("StormwaterJurisdictionID", jurisdictionID == null ? [] : [jurisdictionID]);
    });
    public readonly canSelectLandUseBlock = (properties: Record<string, unknown>): boolean => landUseBlockIsInJurisdiction(properties, this.jurisdictionID());

    public readonly parcelsMinZoom = PARCELS_MIN_ZOOM;
    public readonly parcelsZoomHint = PARCELS_ZOOM_HINT;

    /** Everything is on when the map opens. */
    public readonly mapLayersOn = signal({ source: true, selection: true, transect: true, observations: true });
    private readonly landUseBlocksLayer = viewChild<MapLayerComponent>("landUseBlocksLayer");
    private readonly parcelsLayer = viewChild<MapLayerComponent>("parcelsLayer");
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => {
        const on = this.mapLayersOn();
        const isParcels = this.sourceType() === OvtaAreaSourceTypeEnum.Parcel;
        return [
            { key: "selection", title: isParcels ? "Selected Parcels" : "Selected Land Use Blocks", visible: on.selection, legend: [highlightLegendRow("Selected")] },
            isParcels
                ? panelItemForMapLayer("source", MapLayerKey.Parcels, "parcel", on.source, this.parcelsLayer())
                : panelItemForMapLayer("source", MapLayerKey.LandUseBlocks, "landUseBlock", on.source, this.landUseBlocksLayer()),
            { key: "transect", title: OVTA_TRANSECT_LAYER_TITLE, visible: on.transect, legend: OVTA_TRANSECT_LEGEND },
            { key: "observations", title: "Observations", visible: on.observations, pin: "violet" },
        ];
    });

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    constructor(
        private router: Router,
        private onlandVisualTrashAssessmentService: OnlandVisualTrashAssessmentService,
        private alertService: AlertService,
        private ovtaWorkflowProgressService: OvtaWorkflowProgressService
    ) {}

    ngOnInit(): void {
        this.isLoading = true;
        // Refresh flow: POST to clear DraftGeometry, then update the workflow progress sidebar.
        // The trailing emission feeds into the merge below so the context is re-fetched after.
        const refreshAndUpdateProgress$ = this.refreshTrigger$.pipe(
            switchMap(() => this.onlandVisualTrashAssessmentService.refreshOnlandVisualTrashAssessmentParcelsOnlandVisualTrashAssessment(this.onlandVisualTrashAssessmentID)),
            tap(() => this.ovtaWorkflowProgressService.updateProgress(this.onlandVisualTrashAssessmentID))
        );
        // One stream drives both initial load (of(undefined)) and post-refresh re-fetch. The
        // async pipe in the template is the single subscriber.
        this.selectAreaContext$ = merge(of(undefined), refreshAndUpdateProgress$).pipe(
            switchMap(() => this.onlandVisualTrashAssessmentService.getSelectAreaContextOnlandVisualTrashAssessment(this.onlandVisualTrashAssessmentID)),
            tap((context) => {
                this.applyContext(context);
                this.isLoading = false;
            })
        );

        // The observations are pins on the map, and where it opens.
        this.onlandVisualTrashAssessmentObservationService
            .getAsFeatureCollectionOnlandVisualTrashAssessmentObservation(this.onlandVisualTrashAssessmentID)
            .pipe(
                // The pins are an extra: if they can't be read, the picker still works.
                catchError(() => of([])),
                takeUntilDestroyed(this.destroyRef)
            )
            .subscribe((observations) => {
                const bounds = boundsOfPoints(observations.filter(isLocatedObservation).map((observation) => ({ longitude: observation.Longitude, latitude: observation.Latitude })));
                if (bounds) {
                    this.mapBounds.set(bounds);
                }
                this.observationPins.set(observationPins(observations));
            });
    }

    private applyContext(context: OnlandVisualTrashAssessmentSelectAreaContextDto) {
        this.selectAreaContext.set(context);
        this.sourceTypeID = context.OvtaAreaSourceTypeID as OvtaAreaSourceTypeEnum;
        this.selectedParcelIDs.set([...(context.SelectedParcelIDs ?? [])]);
        this.selectedLandUseBlockIDs.set([...(context.SelectedLandUseBlockIDs ?? [])]);
        const locked = context.IsDraftGeometryManuallyRefined === true;
        this.sourceTypeOptions = [
            { label: "Parcels", value: OvtaAreaSourceTypeEnum.Parcel, disabled: locked },
            { label: "Land Use Blocks", value: OvtaAreaSourceTypeEnum.LandUseBlock, disabled: locked || !context.JurisdictionHasLandUseBlocks },
        ];
        // A new parcel selection is drawn afresh, and the map goes to it.
        this.contextGeneration.update((generation) => generation + 1);
    }

    public onSourceTypeChange(newSourceTypeID: OvtaAreaSourceTypeEnum) {
        // While locked the radio options are disabled, but ngModel can still be flipped
        // programmatically — snap back to the saved source type and bail.
        if (this.isLockedPendingRefresh()) {
            this.sourceTypeID = this.selectAreaContext().OvtaAreaSourceTypeID as OvtaAreaSourceTypeEnum;
            return;
        }
        // Clear the inactive list so we don't accidentally save a stale union of mixed sources.
        // The user can still re-pick from the now-active layer; nothing is lost on the server
        // until they click Save.
        if (newSourceTypeID === OvtaAreaSourceTypeEnum.Parcel) {
            this.selectedLandUseBlockIDs.set([]);
        } else {
            this.selectedParcelIDs.set([]);
        }
        this.sourceTypeID = newSourceTypeID;
    }

    public save(andContinue: boolean = false) {
        const dto: OnlandVisualTrashAssessmentAddRemoveParcelsDto = {
            OnlandVisualTrashAssessmentID: this.onlandVisualTrashAssessmentID,
            OnlandVisualTrashAssessmentAreaID: null,
            StormwaterJurisdictionID: this.selectAreaContext().StormwaterJurisdictionID,
            IsDraftGeometryManuallyRefined: false,
            OvtaAreaSourceTypeID: this.sourceTypeID,
            SelectedParcelIDs: this.selectedParcelIDs() ?? [],
            SelectedLandUseBlockIDs: this.selectedLandUseBlockIDs() ?? [],
        };
        this.onlandVisualTrashAssessmentService
            .updateOnlandVisualTrashAssessmentWithParcelsOnlandVisualTrashAssessment(this.onlandVisualTrashAssessmentID, dto)
            .subscribe(() => {
                this.alertService.clearAlerts();
                this.alertService.pushAlert(new Alert("Your assessment area was successfully updated.", AlertContext.Success));
                this.ovtaWorkflowProgressService.updateProgress(this.onlandVisualTrashAssessmentID);
                if (andContinue) {
                    this.router.navigate([`/trash/onland-visual-trash-assessments/edit/${this.onlandVisualTrashAssessmentID}/refine-assessment-area`]);
                    return;
                }
                this.alertAnchor?.nativeElement.scrollIntoView({ behavior: "smooth", block: "start" });
            });
    }
}
