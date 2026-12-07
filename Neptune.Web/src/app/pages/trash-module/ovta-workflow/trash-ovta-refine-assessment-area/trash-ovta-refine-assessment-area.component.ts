import { Component, computed, DestroyRef, ElementRef, inject, Input, signal, viewChild, ViewChild } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { Router } from "@angular/router";
import { catchError, Observable, of, shareReplay, switchMap, tap } from "rxjs";
import { OnlandVisualTrashAssessmentService } from "src/app/shared/generated/api/onland-visual-trash-assessment.service";
import { OnlandVisualTrashAssessmentObservationService } from "src/app/shared/generated/api/onland-visual-trash-assessment-observation.service";
import { PageHeaderComponent } from "../../../../shared/components/page-header/page-header.component";
import { AlertDisplayComponent } from "../../../../shared/components/alert-display/alert-display.component";
import { AsyncPipe } from "@angular/common";
import { NeptunePageTypeEnum } from "src/app/shared/generated/enum/neptune-page-type-enum";
import { AlertService } from "src/app/shared/services/alert.service";
import { OvtaWorkflowProgressService } from "src/app/shared/services/ovta-workflow-progress.service";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";
import { WorkflowBodyComponent } from "../../../../shared/components/workflow-body/workflow-body.component";
import { IFeature, OnlandVisualTrashAssessmentDetailDto, OnlandVisualTrashAssessmentRefineAreaDto } from "src/app/shared/generated/model/models";
import { parcelsWithPlansPanelItem } from "src/app/pages/trash-module/ovta-workflow/ovta-workflow-map-layers";
import { isLocatedObservation, observationPins } from "src/app/pages/trash-module/ovtas/observations-map/observation-pins";
import { boundsOfGeoJSON, boundsOfPoints, MapBounds } from "src/app/shared/components/map/map-bounds";
import type { MapDrawGeometry } from "src/app/shared/components/map/map-draw.service";
import { asFeatureCollection } from "src/app/shared/components/map/map-feature-collection";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapOvtaAreaLayerComponent, OVTA_TRANSECT_LAYER_TITLE, OVTA_TRANSECT_LEGEND } from "src/app/shared/components/map/map-ovta-area-layer/map-ovta-area-layer.component";
import { MapPointClusterLayerComponent } from "src/app/shared/components/map/map-point-cluster-layer/map-point-cluster-layer.component";
import { MapPolygonEditorComponent } from "src/app/shared/components/map/map-polygon-editor/map-polygon-editor.component";
import { featureOfGeometry, polygonGeometryOf } from "src/app/shared/components/map/map-polygon-geometry";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";

@Component({
    selector: "trash-ovta-refine-assessment-area",
    imports: [
        PageHeaderComponent,
        NeptuneMaplibreMapComponent,
        MapLayerComponent,
        MapLayerPanelComponent,
        MapOvtaAreaLayerComponent,
        MapPointClusterLayerComponent,
        MapPolygonEditorComponent,
        AlertDisplayComponent,
        AsyncPipe,
        WorkflowBodyComponent,
    ],
    templateUrl: "./trash-ovta-refine-assessment-area.component.html",
    styleUrl: "./trash-ovta-refine-assessment-area.component.scss",
})
export class TrashOvtaRefineAssessmentAreaComponent {
    public readonly MapLayerKey = MapLayerKey;

    private readonly destroyRef = inject(DestroyRef);
    private readonly onlandVisualTrashAssessmentObservationService = inject(OnlandVisualTrashAssessmentObservationService);

    @Input() onlandVisualTrashAssessmentID!: number;
    @ViewChild("alertAnchor", { read: ElementRef }) alertAnchor?: ElementRef<HTMLElement>;
    public customRichTextTypeID = NeptunePageTypeEnum.EditOVTAArea;
    public isLoading: boolean = false;

    public onlandVisualTrashAssessment$: Observable<OnlandVisualTrashAssessmentDetailDto>;
    public onlandVisualTrashAssessmentArea$: Observable<IFeature[]>;
    public mapHeight = window.innerHeight - window.innerHeight * 0.4 + "px";
    public isLoadingSubmit: boolean = false;

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    /**
     * The Assessment Area as it stands: what was loaded, then whatever the user has made of it with the
     * drawing tools. Null once it has been deleted and not yet drawn again. This is what Save sends.
     */
    public readonly areaGeometry = signal<MapDrawGeometry | null>(null);
    /** The assessment's observations, as pins. Null until they have been read; the map waits for them to know where to open. */
    public readonly observationPins = signal<GeoJSON.FeatureCollection | null>(null);
    /** Where the map opens: on the observations, or with none on the area. */
    public readonly mapBounds = signal<MapBounds>(ORANGE_COUNTY_BOUNDS);
    // Undefined until read; null when there are none to open on.
    private observationBounds: MapBounds | null | undefined = undefined;
    private loadedAreaBounds: MapBounds | null | undefined = undefined;

    /** Everything is on when the map opens. */
    public readonly mapLayersOn = signal({ landUseBlocks: true, parcels: true, transect: true, observations: true });
    private readonly landUseBlocksLayer = viewChild<MapLayerComponent>("landUseBlocksLayer");
    private readonly parcelsLayer = viewChild<MapLayerComponent>("parcelsLayer");
    private readonly parcelsWithPlansLayer = viewChild<MapLayerComponent>("parcelsWithPlansLayer");
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => {
        const on = this.mapLayersOn();
        return [
            { key: "observations", title: "Observations", visible: on.observations, pin: "violet" },
            { key: "transect", title: OVTA_TRANSECT_LAYER_TITLE, visible: on.transect, legend: OVTA_TRANSECT_LEGEND },
            parcelsWithPlansPanelItem("parcels", on.parcels, this.parcelsLayer(), this.parcelsWithPlansLayer()),
            panelItemForMapLayer("landUseBlocks", MapLayerKey.LandUseBlocks, "landUseBlock", on.landUseBlocks, this.landUseBlocksLayer()),
        ];
    });

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    constructor(
        private onlandVisualTrashAssessmentService: OnlandVisualTrashAssessmentService,
        private router: Router,
        private alertService: AlertService,
        private ovtaWorkflowProgressService: OvtaWorkflowProgressService
    ) {}

    ngOnInit(): void {
        this.isLoading = true;
        // Shared: the template and the area below both read the assessment, with one request.
        this.onlandVisualTrashAssessment$ = this.onlandVisualTrashAssessmentService.getOnlandVisualTrashAssessment(this.onlandVisualTrashAssessmentID).pipe(
            tap(() => (this.isLoading = false)),
            shareReplay({ bufferSize: 1, refCount: true })
        );

        this.onlandVisualTrashAssessmentArea$ = this.onlandVisualTrashAssessment$.pipe(
            switchMap(() => {
                return this.onlandVisualTrashAssessmentService.getAreaAsFeatureCollectionOnlandVisualTrashAssessment(this.onlandVisualTrashAssessmentID);
            }),
            tap((featureCollection) => {
                const geometry = polygonGeometryOf(asFeatureCollection(featureCollection));
                this.areaGeometry.set(geometry);
                this.loadedAreaBounds = boundsOfGeoJSON(geometry);
                this.settleOpeningBounds();
            })
        );

        // The observations are pins on the map, and where it opens.
        this.onlandVisualTrashAssessmentObservationService
            .getAsFeatureCollectionOnlandVisualTrashAssessmentObservation(this.onlandVisualTrashAssessmentID)
            .pipe(
                // The pins are an extra: if they can't be read, the area can still be refined.
                catchError(() => of([])),
                takeUntilDestroyed(this.destroyRef)
            )
            .subscribe((observations) => {
                this.observationBounds = boundsOfPoints(observations.filter(isLocatedObservation).map((observation) => ({ longitude: observation.Longitude, latitude: observation.Latitude })));
                this.settleOpeningBounds();
                this.observationPins.set(observationPins(observations));
            });
    }

    /**
     * Decide where the map opens, once the observations and the area have both been read: on the
     * observations, or with none on the area as it was loaded. Later edits to the area don't move the map.
     */
    private settleOpeningBounds(): void {
        if (this.observationBounds === undefined || this.loadedAreaBounds === undefined) {
            return;
        }
        this.mapBounds.set(this.observationBounds ?? this.loadedAreaBounds ?? ORANGE_COUNTY_BOUNDS);
    }

    public save(andContinue = false) {
        var onlandVisualTrashAssessmentRefineArea = new OnlandVisualTrashAssessmentRefineAreaDto();
        onlandVisualTrashAssessmentRefineArea.OnlandVisualTrashAssessmentID = this.onlandVisualTrashAssessmentID;
        // With the area deleted and not drawn again there is no shape to send, as before.
        const geometry = this.areaGeometry();
        if (geometry) {
            onlandVisualTrashAssessmentRefineArea.GeometryAsGeoJson = JSON.stringify(featureOfGeometry(geometry));
        }
        this.onlandVisualTrashAssessmentService
            .updateOnlandVisualTrashAssessmentWithRefinedAreaOnlandVisualTrashAssessment(this.onlandVisualTrashAssessmentID, onlandVisualTrashAssessmentRefineArea)
            .subscribe(() => {
                this.isLoadingSubmit = false;
                this.alertService.clearAlerts();
                this.alertService.pushAlert(new Alert("Successfully updated Assessment Area.", AlertContext.Success));
                this.ovtaWorkflowProgressService.updateProgress(this.onlandVisualTrashAssessmentID);
                if (andContinue) {
                    this.router.navigate([`/trash/onland-visual-trash-assessments/edit/${this.onlandVisualTrashAssessmentID}/review-and-finalize`]);
                    return;
                }
                this.alertAnchor?.nativeElement.scrollIntoView({ behavior: "smooth", block: "start" });
            });
    }
}
