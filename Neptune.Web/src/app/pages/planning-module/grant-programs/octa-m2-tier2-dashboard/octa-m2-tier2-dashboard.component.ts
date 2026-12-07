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
import { AlertService } from "src/app/shared/services/alert.service";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";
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
import { DropdownToggleDirective } from "src/app/shared/directives/dropdown-toggle.directive";
import { boundsOfBoundingBox, boundsOfGeoJSON, MapBounds } from "src/app/shared/components/map/map-bounds";
import { openComponentPopup } from "src/app/shared/components/map/map-component-popup";
import { MapGeojsonLayerComponent } from "src/app/shared/components/map/map-geojson-layer/map-geojson-layer.component";
import { MapLayerManifestService } from "src/app/shared/components/map/map-layer-manifest.service";
import { isMapUsable } from "src/app/shared/components/map/map-layer-order";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { outlineStyleLayers } from "src/app/shared/components/map/map-layer-styles";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { MapPinClick, MapPointClusterLayerComponent } from "src/app/shared/components/map/map-point-cluster-layer/map-point-cluster-layer.component";
import { MapReferenceLayerKey, MapReferenceLayersComponent } from "src/app/shared/components/map/map-reference-layers/map-reference-layers.component";
import { treatmentBMPPinLabel } from "src/app/shared/components/map/map-treatment-bmp-popup";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";

@Component({
    selector: "octa-m2-tier2-dashboard",
    templateUrl: "./octa-m2-tier2-dashboard.component.html",
    styleUrls: ["./octa-m2-tier2-dashboard.component.scss"],
    imports: [
        AlertDisplayComponent,
        NgSelectModule,
        FormsModule,
        FieldDefinitionComponent,
        RouterLink,
        AgGridModule,
        NeptuneGridComponent,
        PageHeaderComponent,
        IconComponent,
        ExpandCollapseDirective,
        NeptuneMaplibreMapComponent,
        MapLayerComponent,
        MapLayerPanelComponent,
        MapGeojsonLayerComponent,
        MapPointClusterLayerComponent,
        MapReferenceLayersComponent,
        AsyncPipe,
        DropdownToggleDirective,
    ],
})
export class OCTAM2Tier2DashboardComponent implements OnInit {
    public readonly MapLayerKey = MapLayerKey;
    public customRichTextTypeID = NeptunePageTypeEnum.OCTAM2Tier2GrantProgramDashboard;

    private readonly destroyRef = inject(DestroyRef);
    private readonly applicationRef = inject(ApplicationRef);
    private readonly environmentInjector = inject(EnvironmentInjector);
    private readonly mapLayerManifestService = inject(MapLayerManifestService);

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    private readonly mapHost = viewChild(NeptuneMaplibreMapComponent);

    public octaM2Tier2MapInitData$: Observable<OCTAM2Tier2MapInitData>;
    public projects: Array<ProjectDto>;
    private readonly treatmentBMPs = signal<TreatmentBMPDisplayDto[]>([]);
    private readonly delineations = signal<DelineationDto[]>([]);

    // Signals behind plain properties: the page's state changes from map clicks, which only a signal
    // read by the template makes it redraw for.
    private readonly treatmentBMP = signal<TreatmentBMPDisplayDto | null>(null);
    private readonly project = signal<ProjectDto | null>(null);
    public get selectedTreatmentBMP(): TreatmentBMPDisplayDto | null {
        return this.treatmentBMP();
    }
    public get selectedProject(): ProjectDto | null {
        return this.project();
    }
    private readonly projectTreatmentBMPs = computed(() => {
        const projectID = this.project()?.ProjectID;
        return projectID == null ? [] : this.treatmentBMPs().filter((x) => x.ProjectID == projectID);
    });
    /** The selected project's BMPs. */
    public get relatedTreatmentBMPs(): TreatmentBMPDisplayDto[] {
        return this.projectTreatmentBMPs();
    }
    private readonly delineationOfSelectedTreatmentBMP = computed(() => {
        const treatmentBMPID = this.treatmentBMP()?.TreatmentBMPID;
        return treatmentBMPID == null ? null : (this.delineations().find((x) => x.TreatmentBMPID == treatmentBMPID) ?? null);
    });
    public get selectedDelineation(): DelineationDto | null {
        return this.delineationOfSelectedTreatmentBMP();
    }
    public readonly selectedTreatmentBMPID = computed(() => this.treatmentBMP()?.TreatmentBMPID ?? null);
    public gridApi: GridApi;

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

    /** The BMPs of the projects shared with the grant program, one pin each. */
    public readonly treatmentBMPPins = computed(() => treatmentBMPPins(this.treatmentBMPs()));
    public readonly treatmentBMPPinLabel = treatmentBMPPinLabel;
    public readonly projectBMPsOn = signal(true);

    /** The selected project's delineations. */
    public readonly projectDelineations = computed(() => {
        const treatmentBMPIDs = this.projectTreatmentBMPs().map((x) => x.TreatmentBMPID);
        return delineationShapes(this.delineations().filter((x) => treatmentBMPIDs.includes(x.TreatmentBMPID)));
    });
    public readonly projectDelineationStyleLayers = outlineStyleLayers("#51F6F8", 3, 0.2);

    /** Every reference layer starts switched off here; the project BMPs are what the page is about. */
    public readonly referenceLayersStartOn: readonly MapReferenceLayerKey[] = [];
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
        private stormwaterJurisdictionService: StormwaterJurisdictionService,
        private projectService: ProjectService,
        private treatmentBMPService: TreatmentBMPService,
        private utilityFunctionsService: UtilityFunctionsService,
        private alertService: AlertService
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
            this.utilityFunctionsService.createLinkColumnDef("Project Name", "ProjectName", "ProjectID", {
                InRouterLink: "/planning/projects/",
            }),
            this.utilityFunctionsService.createLinkColumnDef("Organization", "Organization.OrganizationName", "Organization.OrganizationID", {
                InRouterLink: "/organizations/",
            }),
            this.utilityFunctionsService.createBasicColumnDef("Jurisdiction", "StormwaterJurisdiction.Organization.OrganizationName"),
            this.utilityFunctionsService.createBasicColumnDef("Project Description", "ProjectDescription", { MaxWidth: 250 }),
            this.utilityFunctionsService.createDateColumnDef("Last Shared On", "OCTAM2Tier2ScoresLastSharedDate", "short", { Width: 140 }),
            this.utilityFunctionsService.createDecimalColumnDef("Area Treated (ac)", "AreaTreatedAcres", { Width: 90 }),
            this.utilityFunctionsService.createDecimalColumnDef("Impervious Area Treated (ac)", "ImperviousAreaTreatedAcres", { Width: 220 }),
            this.utilityFunctionsService.createDecimalColumnDef("SEA Score", "SEA", { Width: 90 }),
            this.utilityFunctionsService.createDecimalColumnDef("TPI Score", "TPI", { Width: 90 }),
            this.utilityFunctionsService.createDecimalColumnDef("Dry Weather WQLRI", "DryWeatherWQLRI"),
            this.utilityFunctionsService.createDecimalColumnDef("Wet Weather WQLRI", "WetWeatherWQLRI"),
        ];

        this.octaM2Tier2MapInitData$ = combineLatest({
            Projects: this.projectService.listProjectsSharedWithOCTAM2Tier2GrantProgramProject(),
            TreatmentBMPs: this.treatmentBMPService.listOCTAM2Tier2GrantProgramTreatmentBMPsTreatmentBMP(),
            Delineations: this.projectService.listDelineationsProject(),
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
        this.treatmentBMP.set(selectedTreatmentBMP);
    }

    public selectProjectImpl(projectID: number) {
        this.treatmentBMP.set(null);
        this.project.set(this.projects.find((x) => x.ProjectID == projectID) ?? null);

        // The map goes to the project: its delineations and its BMPs.
        const relatedPins = treatmentBMPPins(this.projectTreatmentBMPs());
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
        if (!selectedNode || (this.selectedProject != null && this.selectedProject.ProjectID == selectedNode.data.ProjectID)) {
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

    public getRelatedBMPsToShow() {
        let selectedTreatmentBMPID = this.selectedTreatmentBMP?.TreatmentBMPID;
        return this.relatedTreatmentBMPs.filter((x) => x.TreatmentBMPID != selectedTreatmentBMPID);
    }

    public downloadProjectModelResults() {
        this.projectService.downloadProjectsSharedWithOCTAM2Tier2GrantProgramProject().subscribe(
            (csv) => {
                //Create a fake object for us to click and download
                var a = document.createElement("a");
                a.href = URL.createObjectURL(csv);
                a.download = `OCTA-M2-Tier2-project-modeled-results.csv`;
                document.body.appendChild(a);
                a.click();
                //Revoke the generated url so the blob doesn't hang in memory https://javascript.info/blob
                URL.revokeObjectURL(a.href);
                document.body.removeChild(a);
            },
            () => {
                this.alertService.pushAlert(new Alert(`There was an error while downloading the file. Please refresh the page and try again.`, AlertContext.Danger));
            }
        );
    }

    public downloadTreatmentBMPModelResults() {
        this.projectService.downloadTreatmentBMPsForProjectsSharedWithOCTAM2Tier2GrantProgramProject().subscribe(
            (csv) => {
                //Create a fake object for us to click and download
                var a = document.createElement("a");
                a.href = URL.createObjectURL(csv);
                a.download = `OCTA-M2-Tier2-BMP-modeled-results.csv`;
                document.body.appendChild(a);
                a.click();
                //Revoke the generated url so the blob doesn't hang in memory https://javascript.info/blob
                URL.revokeObjectURL(a.href);
                document.body.removeChild(a);
            },
            () => {
                this.alertService.pushAlert(new Alert(`There was an error while downloading the file. Please refresh the page and try again.`, AlertContext.Danger));
            }
        );
    }

    public onGridReady(event: GridReadyEvent) {
        this.gridApi = event.api;
    }
}

export interface OCTAM2Tier2MapInitData {
    TreatmentBMPs: Array<TreatmentBMPDisplayDto>;
    Delineations: Array<DelineationDto>;
    Projects: Array<ProjectDto>;
}
