import { ChangeDetectorRef, Component, computed, DestroyRef, effect, ElementRef, inject, signal, untracked, viewChild, ViewChild } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { Map as MapLibreMap, MapMouseEvent, Marker } from "maplibre-gl";
import { PageHeaderComponent } from "../../../../shared/components/page-header/page-header.component";
import { AsyncPipe } from "@angular/common";
import { catchError, map, Observable, of, shareReplay, switchMap, tap } from "rxjs";
import { Router } from "@angular/router";
import { Input } from "@angular/core";
import { OnlandVisualTrashAssessmentDetailDto } from "src/app/shared/generated/model/onland-visual-trash-assessment-detail-dto";
import { OnlandVisualTrashAssessmentService } from "src/app/shared/generated/api/onland-visual-trash-assessment.service";
import { FormArray, FormBuilder, FormControl, FormGroup, FormsModule, ReactiveFormsModule } from "@angular/forms";
import { FormFieldComponent, FormFieldType } from "src/app/shared/components/forms/form-field/form-field.component";
import { AlertDisplayComponent } from "../../../../shared/components/alert-display/alert-display.component";
import { AlertService } from "src/app/shared/services/alert.service";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";
import { OvtaWorkflowProgressService } from "src/app/shared/services/ovta-workflow-progress.service";
import {
    OnlandVisualTrashAssessmentObservationWithPhotoDto,
    OnlandVisualTrashAssessmentObservationWithPhotoDtoForm,
} from "src/app/shared/generated/model/onland-visual-trash-assessment-observation-with-photo-dto";
import { fileResourceUrl } from "src/app/shared/helpers/file-resource-url";
import { OnlandVisualTrashAssessmentObservationService } from "src/app/shared/generated/api/onland-visual-trash-assessment-observation.service";
import { StormwaterJurisdictionService } from "src/app/shared/generated/api/stormwater-jurisdiction.service";
import { WorkflowBodyComponent } from "src/app/shared/components/workflow-body/workflow-body.component";
import { parcelsWithPlansPanelItem } from "src/app/pages/trash-module/ovta-workflow/ovta-workflow-map-layers";
import { findObservation, observationsExcept } from "src/app/pages/trash-module/ovta-workflow/ovta-workflow-map-rules";
import { isLocatedObservation, OBSERVATION_ID_PROPERTY, observationPinLabel, observationPins } from "src/app/pages/trash-module/ovtas/observations-map/observation-pins";
import { boundsOfBoundingBox, boundsOfGeoJSON, boundsOfPoints, MapBounds } from "src/app/shared/components/map/map-bounds";
import { MapLayerManifestService } from "src/app/shared/components/map/map-layer-manifest.service";
import { isMapUsable } from "src/app/shared/components/map/map-layer-order";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { MapLayerComponent } from "src/app/shared/components/map/map-layer/map-layer.component";
import { createMapPinElement } from "src/app/shared/components/map/map-marker/map-marker.component";
import {
    MapOvtaAreaLayerComponent,
    OVTA_AREA_LAYER_TITLE,
    OVTA_AREA_LEGEND,
    OVTA_TRANSECT_LAYER_TITLE,
    OVTA_TRANSECT_LEGEND,
} from "src/app/shared/components/map/map-ovta-area-layer/map-ovta-area-layer.component";
import { MapPinClick, MapPointClusterLayerComponent } from "src/app/shared/components/map/map-point-cluster-layer/map-point-cluster-layer.component";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { GeolocationFailure, GeolocationService } from "src/app/shared/services/geolocation.service";

/** Set on the map while a click places or moves an observation; scss/components/_maplibre.scss turns the pointer into a crosshair. */
const PLACING_POINT_CLASS = "map-placing-point";
/** The zoom the map goes to for the user's own position, unless it is already closer. */
const CURRENT_LOCATION_ZOOM = 17;

const LOCATION_FAILURE_MESSAGES: Record<GeolocationFailure, string> = {
    unsupported: "This browser can't give your location. Add the observation by clicking the map instead.",
    denied: "Location access has been denied. Allow it in the browser's site settings, or add the observation by clicking the map.",
    unavailable: "Your location couldn't be found. Try again, or add the observation by clicking the map.",
    timeout: "Finding your location took too long. Try again, or add the observation by clicking the map.",
};

@Component({
    selector: "trash-ovta-record-observations",
    imports: [
        PageHeaderComponent,
        NeptuneMaplibreMapComponent,
        MapLayerComponent,
        MapLayerPanelComponent,
        MapOvtaAreaLayerComponent,
        MapPointClusterLayerComponent,
        AsyncPipe,
        FormFieldComponent,
        ReactiveFormsModule,
        FormsModule,
        AlertDisplayComponent,
        WorkflowBodyComponent,
    ],
    templateUrl: "./trash-ovta-record-observations.component.html",
    styleUrl: "./trash-ovta-record-observations.component.scss",
})
export class TrashOvtaRecordObservationsComponent {
    public readonly MapLayerKey = MapLayerKey;
    public FormFieldType = FormFieldType;

    private readonly destroyRef = inject(DestroyRef);
    private readonly changeDetectorRef = inject(ChangeDetectorRef);
    private readonly mapLayerManifestService = inject(MapLayerManifestService);
    private readonly geolocationService = inject(GeolocationService);
    private readonly stormwaterJurisdictionService = inject(StormwaterJurisdictionService);

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    private readonly mapHost = viewChild(NeptuneMaplibreMapComponent);
    private readonly map = computed(() => this.mapHost()?.map() ?? null);
    public readonly mapIsReady = computed(() => !!this.map());
    /** Where the map opens: the observations, else the assessment's area, else its jurisdiction. */
    public readonly mapBounds = signal<MapBounds>(ORANGE_COUNTY_BOUNDS);

    public readonly isLoadingSubmit = signal(false);
    public uploadFormField: FormControl<Blob> = new FormControl<Blob>(null);
    public formGroup: FormGroup<OnlandVisualTrashAssessmentObservationsUpsertDtoCustomForm> = new FormGroup<OnlandVisualTrashAssessmentObservationsUpsertDtoCustomForm>({
        Observations: new FormArray<FormGroup<OnlandVisualTrashAssessmentObservationWithPhotoDtoForm>>([]),
    });

    public readonly selectedObservationID = signal<number | null>(null);
    public newObservationIDIndex: number = -1;
    /** True while the next click on the map places a new observation. */
    public readonly isAddingObservation = signal(false);
    /** True while the selected observation can be dragged, or moved with a click on the map. */
    public readonly isEditingLocation = signal(false);
    public editingObservationIndex: number = null;
    /** Why "Record Observation at Current Location" did nothing. */
    public readonly locationMessage = signal<string | null>(null);

    /** The observation being moved, which has a pin of its own that can be dragged. */
    private readonly movingObservationID = computed(() => (this.isEditingLocation() ? this.selectedObservationID() : null));
    /** The observations as pins. The one being moved is left out: its draggable pin stands in for it. */
    public readonly pins = signal<GeoJSON.FeatureCollection>({ type: "FeatureCollection", features: [] });
    public readonly observationIDProperty = OBSERVATION_ID_PROPERTY;
    public readonly pinLabel = (properties: Record<string, unknown>): string => observationPinLabel(this.observationValues(), properties[OBSERVATION_ID_PROPERTY]);

    /** The land use blocks, the area and the transect are on when the map opens; parcels are there to switch on. */
    public readonly mapLayersOn = signal({ landUseBlocks: true, parcels: false, area: true, transect: true });
    private readonly landUseBlocksLayer = viewChild<MapLayerComponent>("landUseBlocksLayer");
    private readonly parcelsLayer = viewChild<MapLayerComponent>("parcelsLayer");
    private readonly parcelsWithPlansLayer = viewChild<MapLayerComponent>("parcelsWithPlansLayer");
    // Asked to fetch again after a save, so the map shows the transect the saved observations make.
    private readonly areaLayer = viewChild(MapOvtaAreaLayerComponent);
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => {
        const on = this.mapLayersOn();
        return [
            { key: "area", title: OVTA_AREA_LAYER_TITLE, visible: on.area, legend: OVTA_AREA_LEGEND, error: this.areaLayer()?.error() ?? null },
            { key: "transect", title: OVTA_TRANSECT_LAYER_TITLE, visible: on.transect, legend: OVTA_TRANSECT_LEGEND },
            panelItemForMapLayer("landUseBlocks", MapLayerKey.LandUseBlocks, "landUseBlock", on.landUseBlocks, this.landUseBlocksLayer()),
            parcelsWithPlansPanelItem("parcels", on.parcels, this.parcelsLayer(), this.parcelsWithPlansLayer()),
        ];
    });

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    public onlandVisualTrashAssessmentObservations$: Observable<OnlandVisualTrashAssessmentObservationWithPhotoDto[]>;

    public onlandVisualTrashAssessment$: Observable<OnlandVisualTrashAssessmentDetailDto>;

    @Input() onlandVisualTrashAssessmentID!: number;

    @ViewChild("alertAnchor", { read: ElementRef }) alertAnchor?: ElementRef<HTMLElement>;

    constructor(
        private onlandVisualTrashAssessmentService: OnlandVisualTrashAssessmentService,
        private onlandVisualTrashAssessmentObservationService: OnlandVisualTrashAssessmentObservationService,
        private alertService: AlertService,
        private ovtaWorkflowProgressService: OvtaWorkflowProgressService,
        private router: Router,
        private formBuilder: FormBuilder
    ) {
        // While adding, the next click on the map places the new observation.
        effect((onCleanup) => {
            const map = this.map();
            if (!map || !this.isAddingObservation() || !isMapUsable(map)) {
                return;
            }
            const onClick = (event: MapMouseEvent): void => {
                if (!this.isPageClick(event)) {
                    return;
                }
                this.isAddingObservation.set(false);
                this.addObservation(event.lngLat.lat, event.lngLat.lng);
            };
            map.on("click", onClick);
            map.getCanvasContainer().classList.add(PLACING_POINT_CLASS);
            onCleanup(() => {
                if (isMapUsable(map)) {
                    map.off("click", onClick);
                    map.getCanvasContainer().classList.remove(PLACING_POINT_CLASS);
                }
            });
        });

        // While an observation is being moved it has a pin that can be dragged, and a click on the map moves it too.
        effect((onCleanup) => {
            const map = this.map();
            const observationID = this.movingObservationID();
            if (!map || observationID == null || !isMapUsable(map)) {
                return;
            }
            const start = untracked(() => findObservation(this.observationValues(), observationID));
            let marker: Marker | null = null;
            const place = (longitude: number, latitude: number): void => {
                if (marker) {
                    marker.setLngLat([longitude, latitude]);
                    return;
                }
                marker = this.createDraggablePin(map, longitude, latitude);
            };
            if (start && isLocatedObservation(start)) {
                place(start.Longitude, start.Latitude);
            }
            const onClick = (event: MapMouseEvent): void => {
                if (!this.isPageClick(event)) {
                    return;
                }
                place(event.lngLat.lng, event.lngLat.lat);
                this.moveEditedObservation(event.lngLat.lat, event.lngLat.lng);
            };
            map.on("click", onClick);
            map.getCanvasContainer().classList.add(PLACING_POINT_CLASS);
            onCleanup(() => {
                marker?.remove();
                if (isMapUsable(map)) {
                    map.off("click", onClick);
                    map.getCanvasContainer().classList.remove(PLACING_POINT_CLASS);
                }
            });
        });
    }

    ngOnInit() {
        // Shared: the template and the observations below both read the assessment, with one request.
        this.onlandVisualTrashAssessment$ = this.onlandVisualTrashAssessmentService
            .getOnlandVisualTrashAssessment(this.onlandVisualTrashAssessmentID)
            .pipe(shareReplay({ bufferSize: 1, refCount: true }));
        this.onlandVisualTrashAssessmentObservations$ = this.onlandVisualTrashAssessment$.pipe(
            switchMap((onlandVisualTrashAssessment) => {
                return this.onlandVisualTrashAssessmentObservationService
                    .listByOnlandVisualTrashAssessmentIDOnlandVisualTrashAssessmentObservation(onlandVisualTrashAssessment.OnlandVisualTrashAssessmentID)
                    .pipe(tap((observations) => this.openMapOn(onlandVisualTrashAssessment, observations)));
            }),
            tap((onlandVisualTrashAssessmentObservations) => {
                const formArray = this.formGroup.controls.Observations as FormArray;
                onlandVisualTrashAssessmentObservations.forEach((onlandVisualTrashAssessmentObservation) => {
                    let observation = this.formBuilder.group<OnlandVisualTrashAssessmentObservationWithPhotoDto>({
                        OnlandVisualTrashAssessmentObservationID: onlandVisualTrashAssessmentObservation.OnlandVisualTrashAssessmentObservationID,
                        OnlandVisualTrashAssessmentID: onlandVisualTrashAssessmentObservation.OnlandVisualTrashAssessmentID,
                        Note: onlandVisualTrashAssessmentObservation.Note,
                        Latitude: onlandVisualTrashAssessmentObservation.Latitude,
                        Longitude: onlandVisualTrashAssessmentObservation.Longitude,
                        FileResourceID: onlandVisualTrashAssessmentObservation.FileResourceID,
                        FileResourceGUID: onlandVisualTrashAssessmentObservation.FileResourceGUID,
                        // Preserve the original observation timestamp so the transect line
                        // orders observations the same way across edits.
                        ObservationDatetime: onlandVisualTrashAssessmentObservation.ObservationDatetime,
                    });
                    formArray.push(observation);
                });
                this.refreshPins();
            })
        );
    }

    /** The observations as the form holds them now. */
    private observationValues(): OnlandVisualTrashAssessmentObservationWithPhotoDto[] {
        return this.formGroup.controls.Observations.value as OnlandVisualTrashAssessmentObservationWithPhotoDto[];
    }

    /** Draw the pins again from the form, after an observation was added, moved or deleted. */
    private refreshPins(): void {
        this.pins.set(observationPins(observationsExcept(this.observationValues(), this.movingObservationID())));
    }

    /** Open the map on the observations; with none yet, on the assessment's area; with no area, on its jurisdiction. */
    private openMapOn(onlandVisualTrashAssessment: OnlandVisualTrashAssessmentDetailDto, observations: OnlandVisualTrashAssessmentObservationWithPhotoDto[]): void {
        const located = observations.filter(isLocatedObservation).map((observation) => ({ longitude: observation.Longitude, latitude: observation.Latitude }));
        const observationBounds = boundsOfPoints(located);
        if (observationBounds) {
            this.mapBounds.set(observationBounds);
            return;
        }
        const bounds$: Observable<MapBounds | null> = onlandVisualTrashAssessment.OnlandVisualTrashAssessmentAreaID
            ? this.mapLayerManifestService
                  .getFeatures(MapLayerKey.OnlandVisualTrashAssessmentAreas, [onlandVisualTrashAssessment.OnlandVisualTrashAssessmentAreaID])
                  .pipe(map((area) => boundsOfGeoJSON(area)))
            : this.stormwaterJurisdictionService
                  .getBoundingBoxByJurisdictionIDStormwaterJurisdiction(onlandVisualTrashAssessment.StormwaterJurisdictionID)
                  .pipe(map((boundingBox) => boundsOfBoundingBox(boundingBox)));
        bounds$
            .pipe(
                catchError(() => of(null)),
                takeUntilDestroyed(this.destroyRef)
            )
            .subscribe((bounds) => {
                if (bounds) {
                    this.mapBounds.set(bounds);
                }
            });
    }

    /** Whether a click on the map is this page's to act on: not one for the drainage-area trace, a pin or a popup. */
    private isPageClick(event: MapMouseEvent): boolean {
        if (this.mapHost()?.isTracingDrainageArea()) {
            return false;
        }
        const target = event.originalEvent?.target as Element | null;
        return !target || !!target.classList?.contains("maplibregl-canvas");
    }

    private createDraggablePin(map: MapLibreMap, longitude: number, latitude: number): Marker {
        const marker = new Marker({ element: createMapPinElement("selected", "Observation being moved"), anchor: "bottom", draggable: true }).setLngLat([longitude, latitude]).addTo(map);
        marker.getElement().style.cursor = "grab";
        marker.on("dragend", () => {
            const position = marker.getLngLat();
            this.moveEditedObservation(position.lat, position.lng);
        });
        return marker;
    }

    public cancelEditMode() {
        this.isAddingObservation.set(false);
        this.isEditingLocation.set(false);
        // The observation that was being moved goes back among the other pins, where it now is.
        this.refreshPins();
    }

    public addObservationMarker() {
        this.locationMessage.set(null);
        this.isAddingObservation.set(true);
    }

    public addObservation(latitude: number, longitude: number) {
        this.uploadFormField.reset();
        let observation = this.formBuilder.group<OnlandVisualTrashAssessmentObservationWithPhotoDto>({
            OnlandVisualTrashAssessmentObservationID: this.newObservationIDIndex,
            OnlandVisualTrashAssessmentID: this.onlandVisualTrashAssessmentID,
            Note: null,
            Latitude: latitude,
            Longitude: longitude,
            FileResourceID: null,
            FileResourceGUID: null,
            // Stamp new observations with the client clock at add-time so each one gets a
            // distinct timestamp (avoids the backend's UtcNow fallback collapsing everything
            // into a single value and breaking transect-line ordering).
            ObservationDatetime: new Date().toISOString(),
        });
        const formArray = this.formGroup.controls.Observations as FormArray;
        formArray.push(observation);
        this.selectedObservationID.set(observation.controls.OnlandVisualTrashAssessmentObservationID.value);
        this.refreshPins();
        this.newObservationIDIndex--;
    }

    save(andContinue: boolean = false) {
        this.onlandVisualTrashAssessmentObservationService
            .updateObservationsOnlandVisualTrashAssessmentObservation(this.onlandVisualTrashAssessmentID, this.formGroup.value)
            .subscribe(() => {
                this.isLoadingSubmit.set(false);
                this.alertService.clearAlerts();
                this.alertService.pushAlert(new Alert("Your observations were successfully updated.", AlertContext.Success));
                this.ovtaWorkflowProgressService.updateProgress(this.onlandVisualTrashAssessmentID);
                // Observation edits may have redrawn the area's transect line (when this is
                // the backing assessment). Ask the layer to re-fetch so the map stays current.
                this.areaLayer()?.refresh();

                if (andContinue) {
                    this.onlandVisualTrashAssessmentService.getWorkflowProgressOnlandVisualTrashAssessment(this.onlandVisualTrashAssessmentID).subscribe((response) => {
                        if (response.Steps.RefineAssessmentArea.Disabled) {
                            this.router.navigate([`/trash/onland-visual-trash-assessments/edit/${this.onlandVisualTrashAssessmentID}/review-and-finalize`]);
                        } else {
                            this.router.navigate([`/trash/onland-visual-trash-assessments/edit/${this.onlandVisualTrashAssessmentID}/add-or-remove-parcels`]);
                        }
                    });
                    return;
                }
                this.alertAnchor?.nativeElement.scrollIntoView({ behavior: "smooth", block: "start" });
            });
    }

    /** A click on an observation's pin selects it, and its card shows below the map. */
    public onPinClick(click: MapPinClick): void {
        // While an observation is being placed or moved, a click is for that.
        if (this.isAddingObservation() || this.isEditingLocation()) {
            return;
        }
        this.uploadFormField.reset();
        this.selectedObservationID.set(Number(click.id));
    }

    public editObservationLocation(index: number) {
        this.editingObservationIndex = index;
        this.isEditingLocation.set(true);
        // The observation's draggable pin takes the place of its ordinary one.
        this.refreshPins();
    }

    /** Put the observation being moved at a new position. */
    private moveEditedObservation(latitude: number, longitude: number): void {
        const control = this.formGroup.controls.Observations.controls[this.editingObservationIndex];
        if (!control) {
            return;
        }
        const observation = control.value;
        observation.Latitude = latitude;
        observation.Longitude = longitude;
        control.patchValue(observation);
    }

    public deleteObservation(index: number) {
        this.formGroup.controls.Observations.removeAt(index);
        this.selectedObservationID.set(null);
        this.refreshPins();
    }

    /** Take the map to where the user is standing, ready for an observation to be added there. */
    public goToCurrentLocation() {
        this.locationMessage.set(null);
        this.geolocationService
            .getCurrentPosition()
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: (position) => {
                    const map = this.map();
                    if (map && isMapUsable(map)) {
                        map.jumpTo({ center: [position.longitude, position.latitude], zoom: Math.max(map.getZoom(), CURRENT_LOCATION_ZOOM) });
                    }
                },
                error: (failure: GeolocationFailure) => this.locationMessage.set(LOCATION_FAILURE_MESSAGES[failure] ?? LOCATION_FAILURE_MESSAGES.unavailable),
            });
    }

    public getFile(index: number) {
        if (typeof this.uploadFormField.value != typeof "string") {
            this.isLoadingSubmit.set(true);
            this.onlandVisualTrashAssessmentObservationService
                .stageObservationPhotoOnlandVisualTrashAssessmentObservation(this.onlandVisualTrashAssessmentID, this.uploadFormField.value)
                .subscribe((response) => {
                    const observation = this.formGroup.controls.Observations.controls[index].value;
                    observation.FileResourceID = response.FileResourceID;
                    observation.FileResourceGUID = response.FileResourceGUID;
                    this.formGroup.controls.Observations.controls[index].patchValue(observation);
                    this.isLoadingSubmit.set(false);
                    // The card reads the photo from the form, which is not a signal.
                    this.changeDetectorRef.markForCheck();
                });
        }
    }

    public getUrl(fileResourceGUID) {
        return fileResourceUrl(fileResourceGUID);
    }

    public deletePhotoFromSelectedObservation(index: number) {
        const observation = this.formGroup.controls.Observations.controls[index].value;
        if (observation.FileResourceID) {
            this.onlandVisualTrashAssessmentObservationService
                .deleteObservationPhotoOnlandVisualTrashAssessmentObservation(this.onlandVisualTrashAssessmentID, observation.FileResourceID)
                .subscribe((x) => {
                    observation.FileResourceID = null;
                    observation.FileResourceGUID = null;
                    this.formGroup.controls.Observations.controls[index].patchValue(observation);
                    this.changeDetectorRef.markForCheck();
                });
        }
    }
}

export class OnlandVisualTrashAssessmentObservationsUpsertDtoCustomForm {
    Observations: FormArray<FormGroup<OnlandVisualTrashAssessmentObservationWithPhotoDtoForm>>;
}
