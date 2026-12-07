import { Component, computed, DestroyRef, inject, OnInit, signal, viewChild } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { Input } from "@angular/core";
import { DelineationUpsertDto, ProjectNetworkSolveHistorySimpleDto, ProjectDto, TreatmentBMPDisplayDto } from "src/app/shared/generated/model/models";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";
import { AlertService } from "src/app/shared/services/alert.service";
import { BehaviorSubject, Observable, catchError, combineLatest, distinctUntilChanged, map, merge, of, shareReplay, switchMap, tap, withLatestFrom } from "rxjs";
import { ProjectService } from "src/app/shared/generated/api/project.service";
import { ProjectNetworkSolveHistoryStatusTypeEnum } from "src/app/shared/generated/enum/project-network-solve-history-status-type-enum";
import { NeptunePageTypeEnum } from "src/app/shared/generated/enum/neptune-page-type-enum";
import { GrantScoresComponent } from "src/app/pages/planning-module/projects/grant-scores/grant-scores.component";
import { ProjectModelResultsComponent } from "src/app/pages/planning-module/projects/project-model-results/project-model-results.component";
import { delineationShapes, treatmentBMPPins } from "src/app/pages/planning-module/planning-map/planning-map-shapes";
import { FieldDefinitionComponent } from "src/app/shared/components/field-definition/field-definition.component";
import { AsyncPipe } from "@angular/common";
import { CustomRichTextComponent } from "src/app/shared/components/custom-rich-text/custom-rich-text.component";
import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { WorkflowBodyComponent } from "src/app/shared/components/workflow-body/workflow-body.component";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { boundsOfBoundingBox, boundsOfGeoJSON, MapBounds } from "src/app/shared/components/map/map-bounds";
import { MapGeojsonFeatureClick, MapGeojsonLayerComponent } from "src/app/shared/components/map/map-geojson-layer/map-geojson-layer.component";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { outlineStyleLayers } from "src/app/shared/components/map/map-layer-styles";
import { MAP_PIN_HEIGHT } from "src/app/shared/components/map/map-marker/map-marker.component";
import { MapPinClick, MapPointClusterLayerComponent } from "src/app/shared/components/map/map-point-cluster-layer/map-point-cluster-layer.component";
import { MapReferenceLayerKey, MapReferenceLayersComponent } from "src/app/shared/components/map/map-reference-layers/map-reference-layers.component";
import { treatmentBMPPinLabel } from "src/app/shared/components/map/map-treatment-bmp-popup";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { routeParams } from "src/app/app.routes";

@Component({
    selector: "modeled-performance",
    templateUrl: "./modeled-performance.component.html",
    styleUrls: ["./modeled-performance.component.scss"],
    imports: [
        RouterLink,
        CustomRichTextComponent,
        AsyncPipe,
        FieldDefinitionComponent,
        ProjectModelResultsComponent,
        GrantScoresComponent,
        PageHeaderComponent,
        WorkflowBodyComponent,
        AlertDisplayComponent,
        NeptuneMaplibreMapComponent,
        MapLayerPanelComponent,
        MapGeojsonLayerComponent,
        MapPointClusterLayerComponent,
        MapReferenceLayersComponent,
    ],
})
export class ModeledPerformanceComponent implements OnInit {
    public ProjectNetworkHistoryStatusTypeEnum = ProjectNetworkSolveHistoryStatusTypeEnum;

    private readonly destroyRef = inject(DestroyRef);

    private readonly refreshSolveHistoriesSubject = new BehaviorSubject<void>(undefined);

    private readonly selectedTreatmentBMPIdSubject = new BehaviorSubject<number | null>(null);
    public readonly selectedTreatmentBMPId$ = this.selectedTreatmentBMPIdSubject.pipe(distinctUntilChanged(), shareReplay({ bufferSize: 1, refCount: true }));

    // The map is drawn with MapLibre from layers the API serves (NPT-1165). It reads the page's data as signals.
    public mapHeight: string = "750px";
    private readonly treatmentBMPs = signal<TreatmentBMPDisplayDto[]>([]);
    private readonly delineations = signal<DelineationUpsertDto[]>([]);
    /** The BMP picked in the table or on the map. */
    public readonly selectedTreatmentBMPID = signal<number | null>(null);
    /** Where the map is: the whole project when it opens, then the selected BMP's delineation. */
    public readonly mapBounds = signal<MapBounds | null>(null);
    /** Room for a pin that sits on the top edge of the box: a pin is drawn above its point. */
    public readonly mapBoundsPadding = { top: 50 + MAP_PIN_HEIGHT, bottom: 50, left: 50, right: 50 };

    /** The project's BMPs, one pin each; a click on one selects it. */
    public readonly treatmentBMPPins = computed(() => treatmentBMPPins(this.treatmentBMPs()));
    public readonly treatmentBMPPinLabel = treatmentBMPPinLabel;
    /** The project's delineations: the selected BMP's own in yellow, the rest in blue. */
    private readonly delineationShapes = computed(() => delineationShapes(this.delineations()));
    public readonly otherDelineations = computed<GeoJSON.FeatureCollection>(() => {
        const selectedID = this.selectedTreatmentBMPID();
        return { type: "FeatureCollection", features: this.delineationShapes().features.filter((x) => x.properties?.["TreatmentBMPID"] != selectedID) };
    });
    public readonly selectedDelineation = computed<GeoJSON.FeatureCollection | null>(() => {
        const selectedID = this.selectedTreatmentBMPID();
        const features = selectedID == null ? [] : this.delineationShapes().features.filter((x) => x.properties?.["TreatmentBMPID"] == selectedID);
        return features.length > 0 ? { type: "FeatureCollection", features } : null;
    });
    /** A selected BMP with no delineation is gone to by its pin. */
    public readonly goToSelectedPin = computed(() => this.selectedTreatmentBMPID() != null && this.selectedDelineation() === null);
    public readonly delineationStyleLayers = outlineStyleLayers("#0000ff", 3, 0.2);
    public readonly selectedDelineationStyleLayers = outlineStyleLayers("#ffff00", 3, 0.2);

    public readonly projectBMPsOn = signal(true);
    public readonly projectDelineationsOn = signal(true);
    /** Every reference layer starts switched off here; the project's own BMPs and delineations are what the page is about. */
    public readonly referenceLayersStartOn: readonly MapReferenceLayerKey[] = [];
    private readonly referenceLayers = viewChild(MapReferenceLayersComponent);
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => [
        { key: "projectBMPs", title: "Project BMPs", visible: this.projectBMPsOn(), legend: [], pin: "violet" },
        { key: "projectDelineations", title: "Project Delineations", visible: this.projectDelineationsOn(), legend: [] },
        ...(this.referenceLayers()?.panelItems() ?? []),
    ]);

    public setMapLayerOn(change: MapLayerPanelChange): void {
        if (change.key === "projectBMPs") {
            this.projectBMPsOn.set(change.visible);
        } else if (change.key === "projectDelineations") {
            this.projectDelineationsOn.set(change.visible);
        } else {
            this.referenceLayers()?.setVisible(change);
        }
    }

    public project$: Observable<ProjectDto>;
    public projectTreatmentBMPs$: Observable<TreatmentBMPDisplayDto[]>;
    public delineations$: Observable<DelineationUpsertDto[]>;
    public delineationAcreageByTreatmentBMPId$: Observable<Map<number, string>>;
    public projectNetworkSolveHistories$: Observable<ProjectNetworkSolveHistorySimpleDto[]>;
    public selectedTreatmentBMP$: Observable<TreatmentBMPDisplayDto | null>;

    private data$: Observable<{
        treatmentBMPs: TreatmentBMPDisplayDto[];
        delineations: DelineationUpsertDto[];
        projectNetworkSolveHistories: ProjectNetworkSolveHistorySimpleDto[];
    }>;
    public customRichTextTypeID = NeptunePageTypeEnum.HippocampModeledPerformance;

    @Input() projectID!: number;
    constructor(
        private projectService: ProjectService,
        private route: ActivatedRoute,
        private router: Router,
        private alertService: AlertService
    ) {}

    private getProjectIdFromRouteSnapshot(): number | null {
        let current: ActivatedRoute | null = this.route;
        while (current) {
            const raw = current.snapshot?.paramMap?.get(routeParams.projectID);
            if (raw != null) {
                const parsed = Number(raw);
                return Number.isFinite(parsed) ? parsed : null;
            }
            current = current.parent;
        }
        return null;
    }

    ngOnInit(): void {
        // This component is routed under `edit/:projectID/...`, so projectID is usually a route param.
        // Keep @Input() support (e.g. if embedded), but fall back to the route when it's not provided.
        if (this.projectID == null) {
            const routeProjectId = this.getProjectIdFromRouteSnapshot();
            if (routeProjectId != null) {
                this.projectID = routeProjectId;
            }
        }

        this.project$ = this.projectService.getProject(this.projectID).pipe(
            tap((project) => {
                // redirect to review step if project is shared with OCTA grant program
                if (project.ShareOCTAM2Tier2Scores) {
                    this.router.navigateByUrl(`/planning/projects/edit/${project.ProjectID}/review-and-share`);
                }
            }),
            shareReplay({ bufferSize: 1, refCount: true })
        );

        this.data$ = this.project$.pipe(
            switchMap((project) =>
                combineLatest({
                    treatmentBMPs: this.projectService.listTreatmentBMPsByProjectIDProject(project.ProjectID),
                    delineations: this.projectService.listDelineationsByProjectIDProject(project.ProjectID),
                    projectNetworkSolveHistories: this.projectService.listProjectNetworkSolveHistoriesForProjectProject(project.ProjectID),
                })
            ),
            tap((data) => {
                if ((data.treatmentBMPs ?? []).length === 0) {
                    this.router.navigateByUrl(`/planning/projects/edit/${this.projectID}`);
                }
            }),
            shareReplay({ bufferSize: 1, refCount: true })
        );

        this.projectTreatmentBMPs$ = this.data$.pipe(
            map((x) => x.treatmentBMPs ?? []),
            shareReplay({ bufferSize: 1, refCount: true })
        );
        this.delineations$ = this.data$.pipe(
            map((x) => x.delineations ?? []),
            shareReplay({ bufferSize: 1, refCount: true })
        );
        this.delineationAcreageByTreatmentBMPId$ = this.delineations$.pipe(
            map((delineations) => {
                const result = new Map<number, string>();
                for (const delineation of delineations ?? []) {
                    if (delineation?.TreatmentBMPID != null) {
                        result.set(delineation.TreatmentBMPID, delineation.DelineationArea != null ? `${delineation.DelineationArea} ac` : "Not provided");
                    }
                }
                return result;
            }),
            shareReplay({ bufferSize: 1, refCount: true })
        );

        this.projectNetworkSolveHistories$ = merge(
            this.data$.pipe(map((x) => x.projectNetworkSolveHistories ?? [])),
            this.refreshSolveHistoriesSubject.pipe(
                withLatestFrom(this.project$),
                switchMap(([_, project]) => this.projectService.listProjectNetworkSolveHistoriesForProjectProject(project.ProjectID))
            )
        ).pipe(shareReplay({ bufferSize: 1, refCount: true }));

        this.selectedTreatmentBMP$ = combineLatest([this.projectTreatmentBMPs$, this.selectedTreatmentBMPId$]).pipe(
            map(([bmps, selectedId]) => {
                if (selectedId == null) {
                    return null;
                }
                return bmps.find((x) => x.TreatmentBMPID === selectedId) ?? null;
            }),
            shareReplay({ bufferSize: 1, refCount: true })
        );

        // The map draws the project's BMPs and delineations, and opens on all of them. A project whose
        // BMPs have no position yet opens on the project's own bounding box.
        this.data$
            .pipe(
                switchMap((data) => {
                    const treatmentBMPs = data.treatmentBMPs ?? [];
                    const delineations = data.delineations ?? [];
                    this.treatmentBMPs.set(treatmentBMPs);
                    this.delineations.set(delineations);
                    const everything = boundsOfGeoJSON({ type: "FeatureCollection", features: [...treatmentBMPPins(treatmentBMPs).features, ...delineationShapes(delineations).features] });
                    if (everything) {
                        return of(everything);
                    }
                    return this.projectService.getBoundingBoxByProjectIDProject(this.projectID).pipe(
                        map((boundingBox) => boundsOfBoundingBox(boundingBox) ?? ORANGE_COUNTY_BOUNDS),
                        catchError(() => of(ORANGE_COUNTY_BOUNDS))
                    );
                }),
                takeUntilDestroyed(this.destroyRef)
            )
            .subscribe((bounds) => {
                // A BMP picked before the map had anywhere to open keeps the map.
                if (!this.mapBounds()) {
                    this.mapBounds.set(bounds);
                }
            });
    }

    public onSelectTreatmentBMP(treatmentBMPID: number): void {
        this.selectedTreatmentBMPIdSubject.next(treatmentBMPID);
        this.selectedTreatmentBMPID.set(treatmentBMPID);
        // The map goes to the BMP's delineation; one without a delineation is gone to by its pin.
        const delineationBounds = boundsOfGeoJSON(this.selectedDelineation());
        if (delineationBounds) {
            this.mapBounds.set(delineationBounds);
        }
    }

    public onTreatmentBMPPinClick(click: MapPinClick): void {
        this.onSelectTreatmentBMP(Number(click.id));
    }

    public onDelineationClick(click: MapGeojsonFeatureClick): void {
        const treatmentBMPID = Number(click.properties["TreatmentBMPID"]);
        if (Number.isFinite(treatmentBMPID)) {
            this.onSelectTreatmentBMP(treatmentBMPID);
        }
    }

    triggerModelRunForProject(): void {
        this.projectService.triggerModeledPerformanceForProjectProject(this.projectID).subscribe({
            next: () => {
                this.alertService.pushAlert(new Alert("Model run was successfully started and will run in the background.", AlertContext.Success, true));
                window.scroll(0, 0);
                this.refreshSolveHistoriesSubject.next();
            },
            error: () => {
                this.alertService.pushAlert(new Alert("Unable to start model run. Please try again.", AlertContext.Danger, true));
                window.scroll(0, 0);
            },
        });
    }

    getModelResultsLastCalculatedText(projectNetworkSolveHistories: ProjectNetworkSolveHistorySimpleDto[]): string {
        if (projectNetworkSolveHistories == null || projectNetworkSolveHistories == undefined || projectNetworkSolveHistories.length == 0) {
            return "";
        }

        //These will be ordered by date by the api
        var successfulResults = projectNetworkSolveHistories.filter((x) => x.ProjectNetworkSolveHistoryStatusTypeID == ProjectNetworkSolveHistoryStatusTypeEnum.Succeeded);

        if (successfulResults == null || successfulResults.length == 0) {
            return "";
        }

        return `Results last calculated at ${new Date(successfulResults[0].LastUpdated).toLocaleString()}`;
    }

    isMostRecentHistoryOfType(projectNetworkSolveHistories: ProjectNetworkSolveHistorySimpleDto[], type: ProjectNetworkSolveHistoryStatusTypeEnum): boolean {
        return projectNetworkSolveHistories != null && projectNetworkSolveHistories.length > 0 && projectNetworkSolveHistories[0].ProjectNetworkSolveHistoryStatusTypeID == type;
    }

    continueToNextStep() {
        this.router.navigateByUrl(`/planning/projects/edit/${this.projectID}/attachments`);
    }
}
