import * as turf from "@turf/turf";
import { afterNextRender, Component, computed, effect, ElementRef, inject, Injector, OnInit, signal, viewChild } from "@angular/core";
import { Router } from "@angular/router";
import { Input } from "@angular/core";
import type { MapMouseEvent } from "maplibre-gl";
import { BehaviorSubject, catchError, distinctUntilChanged, forkJoin, map, Observable, of } from "rxjs";
import { DelineationUpsertDto } from "src/app/shared/generated/model/delineation-upsert-dto";
import { AlertService } from "src/app/shared/services/alert.service";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";
import { ProjectService } from "src/app/shared/generated/api/project.service";
import { TreatmentBMPService } from "src/app/shared/generated/api/treatment-bmp.service";
import { DelineationTypeEnum } from "src/app/shared/generated/enum/delineation-type-enum";
import { NeptunePageTypeEnum } from "src/app/shared/generated/enum/neptune-page-type-enum";
import { TreatmentBMPDisplayDto } from "src/app/shared/generated/model/treatment-bmp-display-dto";
import { delineationShapes, treatmentBMPPins } from "src/app/pages/planning-module/planning-map/planning-map-shapes";
import { DelineationsBeforeDrawing } from "src/app/pages/planning-module/project-workflow/delineations/delineations-before-drawing";
import { FieldDefinitionComponent } from "src/app/shared/components/field-definition/field-definition.component";
import { AsyncPipe } from "@angular/common";
import { CustomRichTextComponent } from "src/app/shared/components/custom-rich-text/custom-rich-text.component";
import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { WorkflowBodyComponent } from "src/app/shared/components/workflow-body/workflow-body.component";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { ProjectWorkflowProgressService } from "src/app/shared/services/project-workflow-progress.service";
import { boundsOfBoundingBox, boundsOfGeoJSON, MapBounds } from "src/app/shared/components/map/map-bounds";
import { MapDrawGeometry } from "src/app/shared/components/map/map-draw.service";
import { MapGeojsonFeatureClick, MapGeojsonLayerComponent } from "src/app/shared/components/map/map-geojson-layer/map-geojson-layer.component";
import { isMapUsable } from "src/app/shared/components/map/map-layer-order";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { MapLayerStyleLayer, outlineStyleLayers } from "src/app/shared/components/map/map-layer-styles";
import { MAP_PIN_HEIGHT } from "src/app/shared/components/map/map-marker/map-marker.component";
import { MapPinClick, MapPointClusterLayerComponent } from "src/app/shared/components/map/map-point-cluster-layer/map-point-cluster-layer.component";
import { MapPolygonEditorComponent } from "src/app/shared/components/map/map-polygon-editor/map-polygon-editor.component";
import { MapReferenceLayerKey, MapReferenceLayersComponent } from "src/app/shared/components/map/map-reference-layers/map-reference-layers.component";
import { treatmentBMPPinLabel } from "src/app/shared/components/map/map-treatment-bmp-popup";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";

/** Set on the map while a click places the BMP; scss/components/_maplibre.scss turns the pointer into a crosshair. */
const PLACING_POINT_CLASS = "map-placing-point";

@Component({
    selector: "delineations",
    templateUrl: "./delineations.component.html",
    styleUrls: ["./delineations.component.scss"],
    imports: [
        CustomRichTextComponent,
        AsyncPipe,
        FieldDefinitionComponent,
        PageHeaderComponent,
        WorkflowBodyComponent,
        AlertDisplayComponent,
        NeptuneMaplibreMapComponent,
        MapLayerPanelComponent,
        MapGeojsonLayerComponent,
        MapPointClusterLayerComponent,
        MapPolygonEditorComponent,
        MapReferenceLayersComponent,
    ],
})
export class DelineationsComponent implements OnInit {
    private readonly injector = inject(Injector);

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    private readonly mapHost = viewChild(NeptuneMaplibreMapComponent);
    private readonly mapElement = viewChild(NeptuneMaplibreMapComponent, { read: ElementRef });
    private readonly polygonEditor = viewChild(MapPolygonEditorComponent);

    public delineations: DelineationUpsertDto[];
    private readonly delineationsSubject = new BehaviorSubject<DelineationUpsertDto[]>([]);
    public readonly delineations$ = this.delineationsSubject.asObservable();
    /**
     * The delineations as the map draws them. A delineation is edited in place (its shape redrawn, traced
     * or deleted), which the map only sees when this is given the list again: see `delineationsChanged`.
     */
    private readonly delineationsForMap = signal<DelineationUpsertDto[]>([]);
    private originalDelineations: string;
    public mapHeight: string = "750px";

    /** Where the map is: the project when it opens, then the selected BMP's delineation. */
    public readonly mapBounds = signal<MapBounds | null>(null);
    /** Room for a pin that sits on the top edge of the box: a pin is drawn above its point. */
    public readonly mapBoundsPadding = { top: 50 + MAP_PIN_HEIGHT, bottom: 50, left: 50, right: 50 };

    private squareMetersToAcreDivisor: number = 4047;
    public selectedListItem: number;
    public selectedDelineation: DelineationUpsertDto;
    public selectedTreatmentBMP: TreatmentBMPDisplayDto;
    private readonly selectedTreatmentBMPSubject = new BehaviorSubject<TreatmentBMPDisplayDto | null>(null);
    public readonly selectedTreatmentBMP$ = this.selectedTreatmentBMPSubject.asObservable();
    public readonly selectedTreatmentBMPID$ = this.selectedTreatmentBMP$.pipe(
        map((bmp) => bmp?.TreatmentBMPID ?? null),
        distinctUntilChanged()
    );
    /** The selected BMP, for the map: its pin is drawn in the selected colour, and its delineation is the one that can be drawn or reshaped. */
    public readonly selectedPinID = signal<number | null>(null);

    /** The project's BMPs that have a position, one pin each. Rebuilt whenever one is moved. */
    public readonly treatmentBMPPins = signal<GeoJSON.FeatureCollection>({ type: "FeatureCollection", features: [] });
    public readonly treatmentBMPPinLabel = treatmentBMPPinLabel;

    private readonly delineationShapes = computed(() => delineationShapes(this.delineationsForMap()));
    /** The delineations of the BMPs that are not selected. A click on one selects its BMP. */
    public readonly otherDelineations = computed<GeoJSON.FeatureCollection>(() => {
        const selectedID = this.selectedPinID();
        return { type: "FeatureCollection", features: this.delineationShapes().features.filter((x) => x.properties?.["TreatmentBMPID"] != selectedID) };
    });
    /** What a corner of the delineation being drawn snaps to: the other delineations, and the BMPs' pins while they show. */
    public readonly snapShapes = computed<(GeoJSON.FeatureCollection | null)[]>(() => [this.otherDelineations(), this.projectBMPsOn() ? this.treatmentBMPPins() : null]);
    /** The selected BMP's delineation, which the drawing tool shows and edits; null when it has none. */
    public readonly selectedGeometry = computed<MapDrawGeometry | null>(() => {
        const selectedID = this.selectedPinID();
        const geometry = selectedID == null ? null : this.delineationShapes().features.find((x) => x.properties?.["TreatmentBMPID"] == selectedID)?.geometry;
        return geometry?.type === "Polygon" || geometry?.type === "MultiPolygon" ? geometry : null;
    });
    /** A selected BMP with no delineation is gone to by its pin. */
    public readonly goToSelectedPin = computed(() => this.selectedPinID() != null && this.selectedGeometry() === null);
    // Blue with no outline, as before, for the delineations at rest; yellow for the selected one.
    public readonly delineationStyleLayers: MapLayerStyleLayer[] = [{ id: "fill", type: "fill", paint: { "fill-color": "#0000ff", "fill-opacity": 0.2 } }];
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

    @Input() projectID!: number;
    public customRichTextTypeID = NeptunePageTypeEnum.HippocampDelineations;

    private newDelineationID: number = -1;
    private readonly beforeDrawing = new DelineationsBeforeDrawing();
    private readonly isLoadingSubmitSubject = new BehaviorSubject<boolean>(false);
    public readonly isLoadingSubmit$ = this.isLoadingSubmitSubject.asObservable();
    // A signal behind a plain property: while it is on, a click on the map places the selected BMP, the
    // map's pointer is a crosshair, and the drawing tool is put away.
    private readonly editingLocation = signal(false);
    public get isEditingLocation(): boolean {
        return this.editingLocation();
    }
    public set isEditingLocation(value: boolean) {
        this.editingLocation.set(value);
    }
    /** Whether the drawing tool is offered: a BMP is selected and its location is not being edited. */
    public readonly canDrawDelineation = computed(() => this.selectedPinID() != null && !this.editingLocation());
    /** True while a new delineation is being drawn and isn't a shape yet; picking another BMP waits until it is. */
    public get isPerformingDrawAction(): boolean {
        return this.polygonEditor()?.mode() === "drawing";
    }

    public projectTreatmentBMPs: Array<TreatmentBMPDisplayDto>;
    private readonly projectTreatmentBMPsSubject = new BehaviorSubject<TreatmentBMPDisplayDto[]>([]);
    public readonly projectTreatmentBMPs$ = this.projectTreatmentBMPsSubject.asObservable();

    // 1. Initialization & Lifecycle

    constructor(
        private treatmentBMPService: TreatmentBMPService,
        private router: Router,
        private alertService: AlertService,
        private projectWorkflowProgressService: ProjectWorkflowProgressService,
        private projectService: ProjectService
    ) {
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

        effect(() => {
            const map = this.mapHost()?.map();
            const isPlacing = this.editingLocation();
            if (map && isMapUsable(map)) {
                map.getCanvasContainer().classList.toggle(PLACING_POINT_CLASS, isPlacing);
            }
        });
    }

    public ngOnInit(): void {
        this.projectService
            .getBoundingBoxByProjectIDProject(this.projectID)
            .pipe(
                map((boundingBox) => boundsOfBoundingBox(boundingBox) ?? ORANGE_COUNTY_BOUNDS),
                catchError(() => of(ORANGE_COUNTY_BOUNDS))
            )
            .subscribe((bounds) => {
                // A BMP selected before the box arrived keeps the map.
                if (!this.mapBounds()) {
                    this.mapBounds.set(bounds);
                }
            });

        if (this.projectID) {
            forkJoin({
                project: this.projectService.getProject(this.projectID),
                treatmentBMPs: this.projectService.listTreatmentBMPsByProjectIDProject(this.projectID),
                delineations: this.projectService.listDelineationsByProjectIDProject(this.projectID),
            }).subscribe(({ project, treatmentBMPs, delineations }) => {
                // redirect to review step if project is shared with OCTA grant program
                if (project.ShareOCTAM2Tier2Scores) {
                    this.router.navigateByUrl(`/planning/projects/edit/${this.projectID}/review-and-share`);
                }
                if (treatmentBMPs.length == 0) {
                    this.router.navigateByUrl(`/planning/projects/edit/${this.projectID}`);
                    return;
                }

                this.projectTreatmentBMPs = treatmentBMPs;
                this.projectTreatmentBMPsSubject.next(this.projectTreatmentBMPs);
                this.delineations = delineations;
                this.delineationsChanged();
                this.originalDelineations = JSON.stringify(this.mapDelineationsToGeoJson(this.delineations));

                this.updateTreatmentBMPsLayer();
                this.selectFeatureImpl(this.projectTreatmentBMPs[0].TreatmentBMPID);
            });
        }
    }

    canExit() {
        let currentDelineations = JSON.stringify(this.mapDelineationsToGeoJson(this.delineations));
        return this.originalDelineations == currentDelineations;
    }

    // 2. Data Mapping & Layer Management

    private mapDelineationsToGeoJson(delineations: DelineationUpsertDto[]) {
        return delineations.filter((x) => x.Geometry != null).map((x) => JSON.parse(x.Geometry));
    }

    /** Tell the table and the map that the delineation list, or a delineation in it, has changed. */
    private delineationsChanged(): void {
        this.delineations = [...(this.delineations ?? [])];
        this.delineationsSubject.next(this.delineations);
        this.delineationsForMap.set(this.delineations);
        if (this.selectedTreatmentBMP) {
            this.selectedDelineation = this.delineations.find((x) => x.TreatmentBMPID == this.selectedTreatmentBMP.TreatmentBMPID);
        }
    }

    /** Redraw the pins from the BMPs as they now stand: a BMP moved by a click on the map is edited in place. */
    public updateTreatmentBMPsLayer() {
        this.treatmentBMPPins.set(treatmentBMPPins(this.projectTreatmentBMPs ?? []));
    }

    public toggleIsEditingLocation() {
        if (this.isEditingLocation) {
            this.save();
        } else {
            // The drawing tool is put away while the BMP is being placed; what was drawn so far is kept.
            this.polygonEditor()?.finish();
        }
        this.isEditingLocation = !this.isEditingLocation;
    }

    // 3. Selection & Interaction

    /**
     * Select a BMP: its row, its pin and its delineation. While a new delineation is half drawn the
     * selection stays where it is; one being reshaped is left as it stands and the selection moves.
     */
    public selectFeatureImpl(treatmentBMPID: number) {
        const editor = this.polygonEditor();
        if (editor?.mode() === "drawing") {
            return;
        }
        if (treatmentBMPID !== this.selectedTreatmentBMP?.TreatmentBMPID) {
            editor?.finish();
        }

        this.selectedListItem = treatmentBMPID;
        this.selectedTreatmentBMP = this.projectTreatmentBMPs.find((x) => x.TreatmentBMPID == treatmentBMPID);
        this.selectedDelineation = this.delineations?.find((x) => x.TreatmentBMPID == treatmentBMPID);
        this.selectedTreatmentBMPSubject.next(this.selectedTreatmentBMP ?? null);
        this.selectedPinID.set(this.selectedTreatmentBMP?.TreatmentBMPID ?? null);

        // The map goes to the BMP's delineation; one without a delineation is gone to by its pin.
        const delineationBounds = boundsOfGeoJSON(this.selectedGeometry());
        if (delineationBounds) {
            this.mapBounds.set(delineationBounds);
        }
    }

    public onTreatmentBMPPinClick(click: MapPinClick): void {
        // While a BMP is being placed, a click is for placing it.
        if (this.isEditingLocation) {
            return;
        }
        this.selectFeatureImpl(Number(click.id));
    }

    public onDelineationClick(click: MapGeojsonFeatureClick): void {
        // While a BMP is being placed or a delineation is being drawn or reshaped, a click on the map is for that.
        if (this.isEditingLocation || this.polygonEditor()?.isWorking()) {
            return;
        }
        const treatmentBMPID = Number(click.properties["TreatmentBMPID"]);
        if (Number.isFinite(treatmentBMPID)) {
            this.selectFeatureImpl(treatmentBMPID);
        }
    }

    /** While "Edit Location" is on, a click on the map puts the selected BMP there. */
    private readonly onMapClick = (event: MapMouseEvent): void => {
        if (!this.isEditingLocation || !this.selectedTreatmentBMP || this.mapHost()?.isTracingDrainageArea()) {
            return;
        }
        // A click on a pin is not a click on the map.
        const target = event.originalEvent?.target as Element | null;
        if (target && !target.classList?.contains("maplibregl-canvas")) {
            return;
        }
        this.selectedTreatmentBMP.Latitude = event.lngLat.lat;
        this.selectedTreatmentBMP.Longitude = event.lngLat.lng;
        this.selectedTreatmentBMPSubject.next(this.selectedTreatmentBMP);
        this.projectTreatmentBMPsSubject.next(this.projectTreatmentBMPs);
        this.updateTreatmentBMPsLayer();
    };

    scrollMapIntoView(): void {
        (this.mapElement()?.nativeElement as HTMLElement | undefined)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }

    // 4. Delineation Actions

    /** "Draw on Map": select the BMP and open the drawing tool on it, to reshape its delineation or draw one. */
    public drawDelineationForTreatmentBMP(treatmentBMPID: number) {
        this.selectFeatureImpl(treatmentBMPID);
        if (this.selectedTreatmentBMP?.TreatmentBMPID !== treatmentBMPID) {
            return;
        }
        // The drawing tool goes with the "Project Delineations" layer; asking to draw switches the layer back on.
        this.projectDelineationsOn.set(true);
        this.scrollMapIntoView();
        // The drawing tool learns of the newly selected BMP's shape when the page next draws; it is opened after that.
        afterNextRender(
            () => {
                const editor = this.polygonEditor();
                if (!editor || this.isEditingLocation || editor.isWorking()) {
                    return;
                }
                if (this.selectedGeometry()) {
                    editor.startEdit();
                } else {
                    editor.startDraw();
                }
            },
            { injector: this.injector }
        );
    }

    /**
     * The drawing tool changed the selected BMP's delineation: a shape drawn or reshaped makes it a
     * distributed delineation with that shape; a deleted shape leaves the BMP without one. An edit that
     * moves nothing never gets here, and one that is undone leaves the delineation as it was.
     */
    public onSelectedGeometryChange(geometry: MapDrawGeometry | null): void {
        const treatmentBMPID = this.selectedTreatmentBMP?.TreatmentBMPID;
        if (treatmentBMPID == null) {
            return;
        }
        let delineationUpsertDto = this.delineations.find((x) => x.TreatmentBMPID == treatmentBMPID);
        if (geometry && delineationUpsertDto) {
            // "Undo Changes" gives back the shape the edit began with: the delineation is what it was then, type and all.
            if (this.beforeDrawing.restore(geometry, delineationUpsertDto)) {
                this.delineationsChanged();
                return;
            }
            this.beforeDrawing.remember(this.selectedGeometry(), delineationUpsertDto);
        }
        if (!geometry) {
            if (delineationUpsertDto) {
                delineationUpsertDto.Geometry = null;
                delineationUpsertDto.DelineationArea = null;
                delineationUpsertDto.DelineationTypeID = null;
                this.delineationsChanged();
            }
            return;
        }
        if (delineationUpsertDto == null) {
            delineationUpsertDto = new DelineationUpsertDto({
                DelineationID: this.newDelineationID,
                TreatmentBMPID: treatmentBMPID,
            });
            this.delineations = this.delineations.concat(delineationUpsertDto);
            this.newDelineationID--;
        }
        const feature: GeoJSON.Feature = { type: "Feature", geometry, properties: { TreatmentBMPID: treatmentBMPID, DelineationID: delineationUpsertDto.DelineationID } };
        delineationUpsertDto.DelineationTypeID = DelineationTypeEnum.Distributed;
        delineationUpsertDto.Geometry = JSON.stringify(feature);
        delineationUpsertDto.DelineationArea = this.calculateAcreage(feature);
        this.delineationsChanged();
    }

    public getUpstreamRSBCatchmentForTreatmentBMP(treatmentBMPID: number) {
        this.treatmentBMPService.getUpstreamRSBCatchmentGeoJSONForTreatmentBMPTreatmentBMP(treatmentBMPID).subscribe((result) => {
            let currentDelineationForTreatmentBMP = this.delineations.find((x) => x.TreatmentBMPID == treatmentBMPID);
            if (currentDelineationForTreatmentBMP == null) {
                currentDelineationForTreatmentBMP = new DelineationUpsertDto({
                    TreatmentBMPID: treatmentBMPID,
                });
                this.delineations = this.delineations.concat(currentDelineationForTreatmentBMP);
            }
            currentDelineationForTreatmentBMP.DelineationTypeID = DelineationTypeEnum.Centralized;
            currentDelineationForTreatmentBMP.Geometry = result.GeometryGeoJSON;
            currentDelineationForTreatmentBMP.DelineationArea = result.Area;
            this.delineationsChanged();
            if (this.selectedTreatmentBMP) {
                this.selectFeatureImpl(this.selectedTreatmentBMP.TreatmentBMPID);
            }
        });
    }

    public save(continueToNextStep?: boolean) {
        this.isLoadingSubmitSubject.next(true);
        this.alertService.clearAlerts();
        var updatedDelineations = this.delineations.filter((x) => x.Geometry != null);
        forkJoin({
            delineations: this.projectService.mergeDelineationsForProjectProject(this.projectID, updatedDelineations),
            treatmentBMPs: this.projectService.mergeTreatmentBMPLocationsProject(this.projectID, this.projectTreatmentBMPs),
        }).subscribe({
            next: ({ delineations, treatmentBMPs }) => {
                window.scroll(0, 0);
                this.isLoadingSubmitSubject.next(false);
                this.projectWorkflowProgressService.updateProgress(this.projectID);
                this.projectService.listDelineationsByProjectIDProject(this.projectID).subscribe((delineations) => {
                    this.delineations = delineations;
                    this.delineationsChanged();
                    this.originalDelineations = JSON.stringify(this.mapDelineationsToGeoJson(this.delineations));
                    this.selectFeatureImpl(this.selectedTreatmentBMP.TreatmentBMPID);

                    if (continueToNextStep) {
                        this.router.navigateByUrl(`/planning/projects/edit/${this.projectID}/stormwater-treatments/modeled-performance-and-metrics`).then((x) => {
                            this.alertService.pushAlert(new Alert("Your Delineation changes have been saved.", AlertContext.Success, true));
                        });
                        return;
                    }

                    this.alertService.pushAlert(new Alert("Your Delineation changes have been saved.", AlertContext.Success, true));
                });
            },
            error: (error) => {
                this.isLoadingSubmitSubject.next(false);
                window.scroll(0, 0);
            },
        });
    }

    // 5. Utility & State

    private calculateAcreage(geoJson: any): number {
        return +(turf.area(geoJson) / this.squareMetersToAcreDivisor).toFixed(2);
    }

    // 6. Getters
    public treatmentBMPHasDelineationGeometry(treatmentBMPID: number) {
        return this.delineations?.find((x) => x.TreatmentBMPID == treatmentBMPID)?.Geometry;
    }

    public getTreatmentBMPDelineation(treatmentBMPID: number) {
        return this.delineations?.find((x) => x.TreatmentBMPID == treatmentBMPID);
    }

    public getDelineationAreaForTreatmentBMP(treatmentBMPID: number) {
        let delineation = this.delineations?.find((x) => x.TreatmentBMPID == treatmentBMPID);
        if (delineation?.DelineationArea == null) {
            return "Not provided yet";
        }
        return `${delineation.DelineationArea} ac`;
    }

    public treatmentBMPHasDelineation(treatmentBMPID: number) {
        return this.delineations?.find((x) => x.TreatmentBMPID == treatmentBMPID) != null;
    }
}
