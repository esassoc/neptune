import { Component, computed, DestroyRef, inject, signal, viewChild } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { PageHeaderComponent } from "../../../../shared/components/page-header/page-header.component";
import { FormControl, FormGroup, FormsModule, ReactiveFormsModule } from "@angular/forms";
import { FormFieldComponent, FormFieldType, FormInputOption } from "src/app/shared/components/forms/form-field/form-field.component";
import { StormwaterJurisdictionService } from "src/app/shared/generated/api/stormwater-jurisdiction.service";
import { BehaviorSubject, Observable, switchMap, tap } from "rxjs";
import { AsyncPipe } from "@angular/common";
import type { FilterSpecification } from "maplibre-gl";
import { OnlandVisualTrashAssessmentService } from "src/app/shared/generated/api/onland-visual-trash-assessment.service";
import {
    OnlandVisualTrashAssessmentSimpleDtoForm,
    OnlandVisualTrashAssessmentSimpleDtoFormControls,
} from "src/app/shared/generated/model/onland-visual-trash-assessment-simple-dto";
import { AlertService } from "src/app/shared/services/alert.service";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";
import { OvtaWorkflowProgressService } from "src/app/shared/services/ovta-workflow-progress.service";
import { ActivatedRoute, Router } from "@angular/router";
import { WorkflowBodyComponent } from "../../../../shared/components/workflow-body/workflow-body.component";
import { AlertDisplayComponent } from "../../../../shared/components/alert-display/alert-display.component";
import { OnlandVisualTrashAssessmentAreaSimpleDto, StormwaterJurisdictionDisplayDto } from "src/app/shared/generated/model/models";
import { OnlandVisualTrashAssessmentAreaService } from "src/app/shared/generated/api/onland-visual-trash-assessment-area.service";
import { NgSelectModule } from "@ng-select/ng-select";
import { parcelsWithPlansPanelItem } from "src/app/pages/trash-module/ovta-workflow/ovta-workflow-map-layers";
import { boundsOfBoundingBox, MapBounds } from "src/app/shared/components/map/map-bounds";
import { MapLayerFeaturesComponent } from "src/app/shared/components/map/map-layer-features/map-layer-features.component";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem, panelItemForMapLayer } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { highlightStyleLayers, keepIDsFilter } from "src/app/shared/components/map/map-layer-styles";
import { MapLayerComponent, MapLayerFeatureClick } from "src/app/shared/components/map/map-layer/map-layer.component";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";

@Component({
    selector: "trash-initiate-ovta",
    imports: [
        PageHeaderComponent,
        ReactiveFormsModule,
        FormsModule,
        FormFieldComponent,
        AsyncPipe,
        NeptuneMaplibreMapComponent,
        MapLayerComponent,
        MapLayerFeaturesComponent,
        MapLayerPanelComponent,
        WorkflowBodyComponent,
        AlertDisplayComponent,
        NgSelectModule,
    ],
    templateUrl: "./trash-initiate-ovta.component.html",
    styleUrl: "./trash-initiate-ovta.component.scss",
})
export class TrashInitiateOvtaComponent {
    public readonly MapLayerKey = MapLayerKey;
    public FormFieldType = FormFieldType;
    public isLoading: boolean = false;

    private readonly destroyRef = inject(DestroyRef);
    public readonly isLoadingSubmit = signal(false);

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    private readonly mapHost = viewChild(NeptuneMaplibreMapComponent);
    /** Where the map is: the selected jurisdiction, until an area is picked and the map goes to that. */
    public readonly mapBounds = signal<MapBounds>(ORANGE_COUNTY_BOUNDS);
    /** The selected jurisdiction; its assessment areas are the ones drawn and offered. */
    private readonly jurisdictionID = signal<number | null>(null);
    public readonly areasFilter = computed<FilterSpecification | null>(() => {
        const jurisdictionID = this.jurisdictionID();
        return keepIDsFilter("StormwaterJurisdictionID", jurisdictionID == null ? [] : [jurisdictionID]);
    });
    /** The area picked to reassess, outlined in yellow; the map goes to it when it is picked. */
    private readonly selectedAreaID = signal<number | null>(null);
    public readonly selectedAreaIDs = computed<number[]>(() => {
        const id = this.selectedAreaID();
        return id == null ? [] : [id];
    });
    public readonly selectedAreaStyleLayers = highlightStyleLayers();

    /** The areas and the land use blocks are on when the map opens; parcels are there to switch on. */
    public readonly mapLayersOn = signal({ areas: true, landUseBlocks: true, parcels: false });
    private readonly areasLayer = viewChild<MapLayerComponent>("areasLayer");
    private readonly landUseBlocksLayer = viewChild<MapLayerComponent>("landUseBlocksLayer");
    private readonly parcelsLayer = viewChild<MapLayerComponent>("parcelsLayer");
    private readonly parcelsWithPlansLayer = viewChild<MapLayerComponent>("parcelsWithPlansLayer");
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => {
        const on = this.mapLayersOn();
        return [
            panelItemForMapLayer("areas", MapLayerKey.OnlandVisualTrashAssessmentAreas, "ovtaAreaPlain", on.areas, this.areasLayer()),
            panelItemForMapLayer("landUseBlocks", MapLayerKey.LandUseBlocks, "landUseBlock", on.landUseBlocks, this.landUseBlocksLayer()),
            parcelsWithPlansPanelItem("parcels", on.parcels, this.parcelsLayer(), this.parcelsWithPlansLayer()),
        ];
    });

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    public selectedOVTAArea: FormControl = new FormControl("");
    public selectedOVTAAreaID: number;
    public selectedOVTAAreaName: string = "";
    // Set when arriving from the homepage Field Actions deep link; the area highlight owns the initial zoom
    private preselectedAreaID: number | null = null;
    /** Counts up with each request for a jurisdiction's box, so a slower answer to an earlier one is dropped. */
    private boundsGeneration = 0;

    public layerIsOnByDefaultOptions: FormInputOption[] = [
        { Value: false, Label: "Reassess existing area", disabled: false },
        { Value: true, Label: "Assess new area", disabled: false },
    ];

    public stormwaterJurisdictions$: Observable<StormwaterJurisdictionDisplayDto[]>;
    private stormwaterJurisdictionSubject = new BehaviorSubject<StormwaterJurisdictionDisplayDto | null>(null);
    public stormwaterJurisdiction$ = this.stormwaterJurisdictionSubject.asObservable();
    public onlandVisualTrashAssessmentAreas$: Observable<OnlandVisualTrashAssessmentAreaSimpleDto[]>;

    public formGroup: FormGroup<OnlandVisualTrashAssessmentSimpleDtoForm> = new FormGroup<any>({
        AssessingNewArea: OnlandVisualTrashAssessmentSimpleDtoFormControls.AssessingNewArea(),
        OnlandVisualTrashAssessmentAreaID: OnlandVisualTrashAssessmentSimpleDtoFormControls.OnlandVisualTrashAssessmentAreaID(),
        StormwaterJurisdictionID: OnlandVisualTrashAssessmentSimpleDtoFormControls.StormwaterJurisdictionID(),
    });

    constructor(
        private stormwaterJurisdictionService: StormwaterJurisdictionService,
        private onlandVisualTrashAssessmentAreaService: OnlandVisualTrashAssessmentAreaService,
        private onlandVisualTrashAssessmentService: OnlandVisualTrashAssessmentService,
        private alertService: AlertService,
        private ovtaWorkflowProgressService: OvtaWorkflowProgressService,
        private router: Router,
        private route: ActivatedRoute
    ) {}

    ngOnInit() {
        // The map follows the area field, however it was filled: the dropdown, a click on the map, the deep link.
        this.formGroup.controls.OnlandVisualTrashAssessmentAreaID.valueChanges
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((areaID) => this.selectedAreaID.set(areaID == null ? null : Number(areaID)));

        this.formGroup.controls.AssessingNewArea.patchValue(false);
        // NPT-1123: homepage Field Actions deep-links here with the nearby assessment area pre-selected
        const queryParams = this.route.snapshot.queryParamMap;
        this.preselectedAreaID = Number(queryParams.get("ovtaAreaID")) || null;
        const preselectedJurisdictionID = Number(queryParams.get("jurisdictionID")) || null;
        this.stormwaterJurisdictions$ = this.stormwaterJurisdictionService.listViewableStormwaterJurisdiction().pipe(
            tap((x) => {
                const defaultJurisdiction = x.find((j) => j.StormwaterJurisdictionID === preselectedJurisdictionID) ?? x[0];
                if (this.preselectedAreaID && defaultJurisdiction.StormwaterJurisdictionID === preselectedJurisdictionID) {
                    this.formGroup.controls.OnlandVisualTrashAssessmentAreaID.patchValue(this.preselectedAreaID);
                } else {
                    this.preselectedAreaID = null;
                }
                this.formGroup.controls.StormwaterJurisdictionID.patchValue(defaultJurisdiction.StormwaterJurisdictionID);
                this.stormwaterJurisdictionSubject.next(defaultJurisdiction);
                this.getStormwaterJurisdictionBounds(defaultJurisdiction.StormwaterJurisdictionID);
            })
        );

        this.onlandVisualTrashAssessmentAreas$ = this.stormwaterJurisdiction$.pipe(
            tap((x) => {
                this.isLoading = true;
                this.jurisdictionID.set(x.StormwaterJurisdictionID);
            }),
            switchMap((x) => {
                return this.onlandVisualTrashAssessmentAreaService.listByJurisdictionIDOnlandVisualTrashAssessmentArea(x.StormwaterJurisdictionID);
            }),
            tap((areas) => {
                this.isLoading = false;
                // The deep-linked area isn't one of this jurisdiction's, so there is nothing to highlight or go to.
                if (this.preselectedAreaID && !areas.some((area) => area.OnlandVisualTrashAssessmentAreaID === this.preselectedAreaID)) {
                    this.abandonPreselection(this.jurisdictionID());
                }
            })
        );
    }

    public save(andContinue: boolean = false) {
        this.isLoadingSubmit.set(true);
        this.onlandVisualTrashAssessmentService.createOnlandVisualTrashAssessment(this.formGroup.value).subscribe({
            next: (response) => {
                this.isLoadingSubmit.set(false);
                this.alertService.clearAlerts();
                this.alertService.pushAlert(new Alert("Your OVTA was successfully created.", AlertContext.Success));
                this.ovtaWorkflowProgressService.updateProgress(response.OnlandVisualTrashAssessmentID);
                if (andContinue) {
                    this.router.navigate([`/trash/onland-visual-trash-assessments/edit/${response.OnlandVisualTrashAssessmentID}/record-observations`]);
                }
            },
            // The button comes back, so the user can try again once whatever went wrong is put right.
            error: () => this.isLoadingSubmit.set(false),
        });
    }

    /** A click on one of the jurisdiction's areas picks it, as choosing it in the dropdown does. */
    public onAreaClick(click: MapLayerFeatureClick): void {
        // While "View Drainage Areas" is on, a click starts a trace and nothing else.
        if (this.mapHost()?.isTracingDrainageArea()) {
            return;
        }
        const areaID = Number(click.id);
        if (click.id != null && Number.isFinite(areaID)) {
            this.formGroup.controls.OnlandVisualTrashAssessmentAreaID.patchValue(areaID);
        }
    }

    // Drop the preselection and restore the jurisdiction view that getStormwaterJurisdictionBounds suppressed.
    private abandonPreselection(jurisdictionID: number | null) {
        if (!this.preselectedAreaID) {
            return;
        }
        this.preselectedAreaID = null;
        this.formGroup.controls.OnlandVisualTrashAssessmentAreaID.reset();
        if (jurisdictionID != null) {
            this.getStormwaterJurisdictionBounds(jurisdictionID);
        }
    }

    /** Take the map to a jurisdiction, unless a deep-linked area is waiting to be shown instead. */
    private getStormwaterJurisdictionBounds(jurisdictionID: number) {
        const generation = ++this.boundsGeneration;
        this.stormwaterJurisdictionService
            .getBoundingBoxByJurisdictionIDStormwaterJurisdiction(jurisdictionID)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((boundingBox) => {
                if (this.preselectedAreaID || generation !== this.boundsGeneration) {
                    return;
                }
                const bounds = boundsOfBoundingBox(boundingBox);
                if (bounds) {
                    this.mapBounds.set(bounds);
                }
            });
    }

    public onJurisdictionSelected(event: StormwaterJurisdictionDisplayDto) {
        if (!event) {
            return;
        }
        this.preselectedAreaID = null;
        // An area picked in the jurisdiction before this one is not one of this jurisdiction's.
        this.formGroup.controls.OnlandVisualTrashAssessmentAreaID.reset();
        this.stormwaterJurisdictionSubject.next(event);
        this.getStormwaterJurisdictionBounds(event.StormwaterJurisdictionID);
    }
}
