import { ApplicationRef, Component, computed, DestroyRef, effect, EnvironmentInjector, inject, OnInit, signal, viewChild } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { catchError, combineLatest, map, Observable, of, tap } from "rxjs";
import type { MapMouseEvent, Popup } from "maplibre-gl";
import { DelineationDto, ProjectDto, TreatmentBMPDisplayDto } from "src/app/shared/generated/model/models";
import { PrioritizationMetric } from "src/app/shared/models/prioritization-metric";
import { OctaPrioritizationDetailPopupComponent } from "src/app/pages/planning-module/octa-prioritization-detail-popup/octa-prioritization-detail-popup.component";
import { delineationShapes, treatmentBMPPins } from "src/app/pages/planning-module/planning-map/planning-map-shapes";
import { ColDef, GridApi, GridReadyEvent } from "ag-grid-community";
import { UtilityFunctionsService } from "src/app/services/utility-functions.service";
import { AgGridModule } from "ag-grid-angular";
import { DelineationService } from "src/app/shared/generated/api/delineation.service";
import { ProjectService } from "src/app/shared/generated/api/project.service";
import { StormwaterJurisdictionService } from "src/app/shared/generated/api/stormwater-jurisdiction.service";
import { TreatmentBMPService } from "src/app/shared/generated/api/treatment-bmp.service";
import { NeptunePageTypeEnum } from "src/app/shared/generated/enum/neptune-page-type-enum";
import { RouterLink } from "@angular/router";
import { FieldDefinitionComponent } from "src/app/shared/components/field-definition/field-definition.component";
import { AsyncPipe } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { NgSelectModule } from "@ng-select/ng-select";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { NeptuneGridComponent } from "src/app/shared/components/neptune-grid/neptune-grid.component";
import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { IconComponent } from "src/app/shared/components/icon/icon.component";
import { ExpandCollapseDirective } from "src/app/shared/directives/expand-collapse.directive";
import { boundsOfBoundingBox, boundsOfGeoJSON, MapBounds } from "src/app/shared/components/map/map-bounds";
import { openComponentPopup } from "src/app/shared/components/map/map-component-popup";
import { MapGeojsonLayerComponent } from "src/app/shared/components/map/map-geojson-layer/map-geojson-layer.component";
import { MapLayerManifestService } from "src/app/shared/components/map/map-layer-manifest.service";
import { isMapUsable } from "src/app/shared/components/map/map-layer-order";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { outlineStyleLayers } from "src/app/shared/components/map/map-layer-styles";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapPinClick, MapPointClusterLayerComponent } from "src/app/shared/components/map/map-point-cluster-layer/map-point-cluster-layer.component";
import { MapReferenceLayersComponent } from "src/app/shared/components/map/map-reference-layers/map-reference-layers.component";
import { treatmentBMPPinLabel } from "src/app/shared/components/map/map-treatment-bmp-popup";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";

@Component({
    selector: "planning-map",
    templateUrl: "./planning-map.component.html",
    styleUrls: ["./planning-map.component.scss"],
    imports: [
        AlertDisplayComponent,
        ExpandCollapseDirective,
        NgSelectModule,
        FormsModule,
        FieldDefinitionComponent,
        RouterLink,
        AgGridModule,
        NeptuneGridComponent,
        PageHeaderComponent,
        IconComponent,
        NeptuneMaplibreMapComponent,
        MapLayerComponent,
        MapLayerPanelComponent,
        MapGeojsonLayerComponent,
        MapPointClusterLayerComponent,
        MapReferenceLayersComponent,
        AsyncPipe,
    ],
})
export class PlanningMapComponent implements OnInit {
    public readonly MapLayerKey = MapLayerKey;
    public customRichTextTypeID = NeptunePageTypeEnum.HippocampPlanningMap;

    private readonly destroyRef = inject(DestroyRef);
    private readonly applicationRef = inject(ApplicationRef);
    private readonly environmentInjector = inject(EnvironmentInjector);
    private readonly mapLayerManifestService = inject(MapLayerManifestService);

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    private readonly mapHost = viewChild(NeptuneMaplibreMapComponent);

    public projects: Array<ProjectDto>;
    public planningMapInitData$: Observable<PlanningMapInitData>;
    private readonly treatmentBMPs = signal<TreatmentBMPDisplayDto[]>([]);
    private readonly delineations = signal<DelineationDto[]>([]);
    public readonly selectedTreatmentBMP = signal<TreatmentBMPDisplayDto | null>(null);
    public readonly selectedProject = signal<ProjectDto | null>(null);
    public gridApi: GridApi;

    /** The selected project's BMPs. */
    public readonly relatedTreatmentBMPs = computed(() => {
        const projectID = this.selectedProject()?.ProjectID;
        return projectID == null ? [] : this.treatmentBMPs().filter((x) => x.ProjectID == projectID);
    });
    /** The selected project's BMPs other than the selected one, each offered with a Select button. */
    public readonly otherTreatmentBMPs = computed(() => {
        const selectedTreatmentBMPID = this.selectedTreatmentBMP()?.TreatmentBMPID;
        return this.relatedTreatmentBMPs().filter((x) => x.TreatmentBMPID != selectedTreatmentBMPID);
    });
    public readonly selectedDelineation = computed(() => {
        const treatmentBMPID = this.selectedTreatmentBMP()?.TreatmentBMPID;
        return treatmentBMPID == null ? null : (this.delineations().find((x) => x.TreatmentBMPID == treatmentBMPID) ?? null);
    });
    public readonly selectedTreatmentBMPID = computed(() => this.selectedTreatmentBMP()?.TreatmentBMPID ?? null);

    public mapHeight = window.innerHeight - window.innerHeight * 0.2 + "px";
    /** Where the map is: the caller's jurisdictions when it opens, then the project last selected. */
    public readonly mapBounds = signal<MapBounds | null>(null);

    //this is needed to allow binding to the static class
    public PrioritizationMetric = PrioritizationMetric;
    public prioritizationMetrics = Object.values(PrioritizationMetric);
    // A signal behind a plain property, so the dropdown can stay two-way bound and the map still follows.
    private readonly prioritizationMetric = signal<PrioritizationMetric>(PrioritizationMetric.NoMetric);
    public get selectedPrioritizationMetric(): PrioritizationMetric {
        return this.prioritizationMetric();
    }
    public set selectedPrioritizationMetric(value: PrioritizationMetric) {
        this.prioritizationMetric.set(value);
    }
    /** The OCTA prioritization layer's style for the chosen metric; null for "No Metric, Map Only". */
    public readonly prioritizationStyleVariant = computed(() => this.prioritizationMetric().styleVariant);

    /** The planned projects' BMPs, one pin each. */
    public readonly treatmentBMPPins = computed(() => treatmentBMPPins(this.treatmentBMPs()));
    public readonly treatmentBMPPinLabel = treatmentBMPPinLabel;
    public readonly projectBMPsOn = signal(true);

    /** The selected project's delineations, and over them the selected BMP's own. */
    public readonly projectDelineations = computed(() => {
        const treatmentBMPIDs = this.relatedTreatmentBMPs().map((x) => x.TreatmentBMPID);
        return delineationShapes(this.delineations().filter((x) => treatmentBMPIDs.includes(x.TreatmentBMPID)));
    });
    public readonly selectedDelineationShape = computed(() => {
        const delineation = this.selectedDelineation();
        return delineation ? delineationShapes([delineation]) : null;
    });
    public readonly projectDelineationStyleLayers = outlineStyleLayers("#51F6F8", 3, 0.2);
    public readonly selectedDelineationStyleLayers = outlineStyleLayers("#ffff00", 3, 0.2);

    private readonly referenceLayers = viewChild(MapReferenceLayersComponent);
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => [
        { key: "projectBMPs", title: "Project BMPs", visible: this.projectBMPsOn(), legend: [], pin: "violet" },
        ...(this.referenceLayers()?.panelItems() ?? []),
    ]);

    public setMapLayerOn(change: MapLayerPanelChange): void {
        if (change.key === "projectBMPs") {
            this.projectBMPsOn.set(change.visible);
            return;
        }
        this.referenceLayers()?.setVisible(change);
    }

    public columnDefs: ColDef[];
    public paginationPageSize: number = 100;

    /** The open catchment popup, so the next click replaces it. */
    private prioritizationPopup: Popup | null = null;

    constructor(
        private treatmentBMPService: TreatmentBMPService,
        private delineationService: DelineationService,
        private stormwaterJurisdictionService: StormwaterJurisdictionService,
        private projectService: ProjectService,
        private utilityFunctionsService: UtilityFunctionsService
    ) {
        // A click on the map shows the OCTA prioritization catchment there.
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

    ngOnInit(): void {
        this.stormwaterJurisdictionService
            .getBoundingBoxStormwaterJurisdiction()
            .pipe(
                map((boundingBox) => boundsOfBoundingBox(boundingBox) ?? ORANGE_COUNTY_BOUNDS),
                catchError(() => of(ORANGE_COUNTY_BOUNDS)),
                takeUntilDestroyed(this.destroyRef)
            )
            .subscribe((bounds) => {
                // A project picked before the box arrived keeps the map.
                if (!this.mapBounds()) {
                    this.mapBounds.set(bounds);
                }
            });

        this.columnDefs = [
            this.utilityFunctionsService.createIDLinkColumnDef("Project ID", "ProjectID", {
                InRouterLink: "/planning/projects/",
            }),
            this.utilityFunctionsService.createLinkColumnDef("Project Name", "ProjectName", "ProjectID", {
                InRouterLink: "/planning/projects/",
            }),
            this.utilityFunctionsService.createLinkColumnDef("Organization", "Organization.OrganizationName", "Organization.OrganizationID", {
                InRouterLink: "/organizations/",
            }),
            this.utilityFunctionsService.createBasicColumnDef("Jurisdiction", "StormwaterJurisdiction.Organization.OrganizationName"),
            this.utilityFunctionsService.createDateColumnDef("Date Created", "DateCreated", "M/d/yyyy", { Width: 120 }),
            this.utilityFunctionsService.createBasicColumnDef("Project Description", "ProjectDescription", { MaxWidth: 250 }),
        ];

        this.planningMapInitData$ = combineLatest({
            Projects: this.projectService.listProject(),
            TreatmentBMPs: this.treatmentBMPService.listPlannedProjectsTreatmentBMP(),
            Delineations: this.delineationService.listDelineation(),
        }).pipe(
            tap((data) => {
                this.projects = data.Projects;
                this.treatmentBMPs.set(data.TreatmentBMPs);
                this.delineations.set(data.Delineations);
            })
        );
    }

    private readonly onMapClick = (event: MapMouseEvent): void => {
        const mapHost = this.mapHost();
        const map = mapHost?.map();
        // While "View Drainage Areas" is on, a click starts a trace and nothing else.
        if (!map || mapHost.isTracingDrainageArea()) {
            return;
        }
        // A click on a BMP pin is for that pin.
        const target = event.originalEvent?.target as Element | null;
        if (target && !target.classList?.contains("maplibregl-canvas")) {
            return;
        }
        this.mapLayerManifestService
            .getFeaturesAt(MapLayerKey.OCTAPrioritizations, event.lngLat.lng, event.lngLat.lat)
            .pipe(
                catchError(() => of<GeoJSON.FeatureCollection>({ type: "FeatureCollection", features: [] })),
                takeUntilDestroyed(this.destroyRef)
            )
            .subscribe((catchments) => {
                const catchment = catchments.features[0];
                if (!catchment || !isMapUsable(map)) {
                    return;
                }
                this.prioritizationPopup?.remove();
                this.prioritizationPopup = openComponentPopup(
                    map,
                    event.lngLat,
                    OctaPrioritizationDetailPopupComponent,
                    this.applicationRef,
                    this.environmentInjector,
                    (popup) => (popup.instance.feature = catchment),
                    "500px"
                );
            });
    };

    public onTreatmentBMPPinClick(click: MapPinClick): void {
        this.selectTreatmentBMPImpl(Number(click.id));
    }

    public selectTreatmentBMPImpl(treatmentBMPID: number) {
        const selectedTreatmentBMP = this.treatmentBMPs().find((x) => x.TreatmentBMPID == treatmentBMPID);
        if (!selectedTreatmentBMP) {
            return;
        }
        // The selected BMP's pin has to be on the map to be seen.
        this.projectBMPsOn.set(true);
        this.selectProjectImpl(selectedTreatmentBMP.ProjectID);
        this.selectedTreatmentBMP.set(selectedTreatmentBMP);
    }

    public selectProjectImpl(projectID: number) {
        this.selectedTreatmentBMP.set(null);
        this.selectedProject.set(this.projects.find((x) => x.ProjectID == projectID) ?? null);

        // The map goes to the project: its delineations and its BMPs.
        const relatedPins = treatmentBMPPins(this.relatedTreatmentBMPs());
        const projectBounds = boundsOfGeoJSON({ type: "FeatureCollection", features: [...this.projectDelineations().features, ...relatedPins.features] });
        if (projectBounds) {
            this.mapBounds.set(projectBounds);
        }

        this.gridApi?.forEachNode((node) => {
            if (node.data.ProjectID === projectID) {
                node.setSelected(true);
                var rowIndex = node.rowIndex;
                //I am honestly kind of flabbergasted that ag-grid doesn't tell me what page the node is on
                this.gridApi.paginationGoToPage(Math.floor(rowIndex / this.paginationPageSize));
                this.gridApi.ensureIndexVisible(node.rowIndex);
            }
        });
    }

    public onSelectionChanged() {
        const selectedNode = this.gridApi.getSelectedNodes()[0];
        // If we have no selected node or our node has already been selected so we can stop infinite looping
        if (!selectedNode || (this.selectedProject() != null && this.selectedProject().ProjectID == selectedNode.data.ProjectID)) {
            return;
        }
        let treatmentBMPID = this.treatmentBMPs()
            .filter((x) => x.ProjectID == selectedNode.data.ProjectID)
            .map((x) => x.TreatmentBMPID)[0];
        if (treatmentBMPID != null) {
            this.selectTreatmentBMPImpl(treatmentBMPID);
            return;
        }

        this.selectProjectImpl(selectedNode.data.ProjectID);
    }

    public onGridReady(event: GridReadyEvent) {
        this.gridApi = event.api;
    }
}

export interface PlanningMapInitData {
    TreatmentBMPs: Array<TreatmentBMPDisplayDto>;
    Delineations: Array<DelineationDto>;
    Projects: Array<ProjectDto>;
}
