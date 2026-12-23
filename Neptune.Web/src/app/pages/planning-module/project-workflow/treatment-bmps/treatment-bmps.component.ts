import { Component, ComponentRef, computed, effect, OnInit, signal, ViewChild, viewChild } from "@angular/core";
import type { MapMouseEvent } from "maplibre-gl";
import { Router } from "@angular/router";
import { Input } from "@angular/core";
import { ProjectService } from "src/app/shared/generated/api/project.service";
import { NeptunePageTypeEnum } from "src/app/shared/generated/enum/neptune-page-type-enum";
import { BehaviorSubject, catchError, distinctUntilChanged, forkJoin, map, Observable, of } from "rxjs";
import { TreatmentBMPService } from "src/app/shared/generated/api/treatment-bmp.service";
import { FieldDefinitionTypeEnum } from "src/app/shared/generated/enum/field-definition-type-enum";
import { TreatmentBMPModelingTypeEnum } from "src/app/shared/generated/enum/treatment-b-m-p-modeling-type-enum";
import { DelineationUpsertDto } from "src/app/shared/generated/model/delineation-upsert-dto";
import { ProjectUpsertDto } from "src/app/shared/generated/model/project-upsert-dto";
import { TreatmentBMPTypeWithModelingAttributesDto } from "src/app/shared/generated/model/treatment-bmp-type-with-modeling-attributes-dto";
import { TreatmentBMPUpsertDto } from "src/app/shared/generated/model/treatment-bmp-upsert-dto";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";
import { AlertService } from "src/app/shared/services/alert.service";
import { ProjectDto } from "src/app/shared/generated/model/models";
import { FieldDefinitionComponent } from "src/app/shared/components/field-definition/field-definition.component";
import { FormsModule } from "@angular/forms";
import { CustomRichTextComponent } from "src/app/shared/components/custom-rich-text/custom-rich-text.component";
import { AsyncPipe, CommonModule } from "@angular/common";
import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { WorkflowBodyComponent } from "src/app/shared/components/workflow-body/workflow-body.component";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { ModalService, ModalSizeEnum, ModalThemeEnum } from "src/app/shared/services/modal/modal.service";
import { ModalComponent } from "src/app/shared/components/modal/modal.component";
import { ConfirmOptions } from "src/app/shared/services/confirm/confirm-options";
import { ConfirmService } from "src/app/shared/services/confirm/confirm.service";
import { treatmentBMPPins } from "src/app/pages/planning-module/planning-map/planning-map-shapes";
import { boundsOfBoundingBox, MapBounds } from "src/app/shared/components/map/map-bounds";
import { isMapUsable } from "src/app/shared/components/map/map-layer-order";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { MapPinClick, MapPointClusterLayerComponent } from "src/app/shared/components/map/map-point-cluster-layer/map-point-cluster-layer.component";
import { MapReferenceLayerKey, MapReferenceLayersComponent } from "src/app/shared/components/map/map-reference-layers/map-reference-layers.component";
import { treatmentBMPPinLabel } from "src/app/shared/components/map/map-treatment-bmp-popup";
import { NeptuneMaplibreMapComponent, ORANGE_COUNTY_BOUNDS } from "src/app/shared/components/map/neptune-maplibre-map/neptune-maplibre-map.component";
import { ProjectWorkflowProgressService } from "src/app/shared/services/project-workflow-progress.service";
import { TreatmentBMPTypeService } from "src/app/shared/generated/api/treatment-bmp-type.service";
import { CustomAttributeTypePurposeEnum } from "src/app/shared/generated/enum/custom-attribute-type-purpose-enum";
import { CustomAttributeTypeDto } from "src/app/shared/generated/model/custom-attribute-type-dto";
import { CustomAttributeDataTypeEnum } from "src/app/shared/generated/enum/custom-attribute-data-type-enum";
import { CustomAttributeUpsertDto } from "src/app/shared/generated/model/custom-attribute-upsert-dto";
import { TreatmentBMPTypeCustomAttributeTypeDto } from "src/app/shared/generated/model/treatment-bmp-type-custom-attribute-type-dto";
import { TreatmentBMPTypeCustomAttributeTypeService } from "src/app/shared/generated/api/treatment-bmp-type-custom-attribute-type.service";
import { PopperDirective } from "src/app/shared/directives/popper.directive";

/** Set on the map while a click places the BMP; scss/components/_maplibre.scss turns the pointer into a crosshair. */
const PLACING_POINT_CLASS = "map-placing-point";

@Component({
    selector: "treatment-bmps",
    templateUrl: "./treatment-bmps.component.html",
    styleUrls: ["./treatment-bmps.component.scss"],
    imports: [
        AsyncPipe,
        CustomRichTextComponent,
        FormsModule,
        FieldDefinitionComponent,
        PageHeaderComponent,
        WorkflowBodyComponent,
        AlertDisplayComponent,
        NeptuneMaplibreMapComponent,
        MapLayerPanelComponent,
        MapPointClusterLayerComponent,
        MapReferenceLayersComponent,
        PopperDirective,
        CommonModule,
    ],
})
export class TreatmentBmpsComponent implements OnInit {
    @Input() projectID!: number;
    public customRichTextTypeID = NeptunePageTypeEnum.HippocampTreatmentBMPs;

    @ViewChild("editTreatmentBMPTypeModal") editTreatmentBMPTypeModal;
    private editTreatmentBMPTypeModalComponent: ComponentRef<ModalComponent>;

    // The map is drawn with MapLibre from layers the API serves (NPT-1165).
    private readonly mapHost = viewChild(NeptuneMaplibreMapComponent);
    /** Where the map opens: the project. */
    public mapBounds$: Observable<MapBounds>;
    /** The project's BMPs that have a position, one pin each. Rebuilt whenever a BMP is added, moved or removed. */
    public readonly treatmentBMPPins = signal<GeoJSON.FeatureCollection>({ type: "FeatureCollection", features: [] });
    /** The selected BMP, whose pin is drawn in the selected colour. */
    public readonly selectedPinID = signal<number | null>(null);
    public readonly treatmentBMPPinLabel = treatmentBMPPinLabel;
    public readonly projectBMPsOn = signal(true);
    /** Every reference layer starts switched off here; the project's own BMPs are what the page is about. */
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

    public projectTreatmentBMPs: Array<TreatmentBMPUpsertDto> = [];
    private readonly projectTreatmentBMPsSubject = new BehaviorSubject<Array<TreatmentBMPUpsertDto>>([]);
    public readonly projectTreatmentBMPs$ = this.projectTreatmentBMPsSubject.asObservable();
    public project: ProjectUpsertDto = new ProjectUpsertDto();
    private originalTreatmentBMPs: string;
    private originalDoesNotIncludeTreatmentBMPs: boolean;
    public mapHeight: string = "750px";

    public selectedListItem: number;
    public selectedTreatmentBMP: TreatmentBMPUpsertDto;
    private readonly selectedTreatmentBMPSubject = new BehaviorSubject<TreatmentBMPUpsertDto | null>(null);
    public readonly selectedTreatmentBMP$ = this.selectedTreatmentBMPSubject.asObservable();
    public readonly selectedTreatmentBMPID$ = this.selectedTreatmentBMP$.pipe(
        map((bmp) => bmp?.TreatmentBMPID ?? null),
        distinctUntilChanged()
    );
    public selectedTreatmentBMPType: number;
    public newTreatmentBMPType: TreatmentBMPTypeWithModelingAttributesDto;

    public treatmentBMPModelingTypeEnum = TreatmentBMPModelingTypeEnum;
    public fieldDefinitionTypeEnum = FieldDefinitionTypeEnum;
    public treatmentBMPTypes: Array<TreatmentBMPTypeWithModelingAttributesDto>;
    public newTreatmentBMPIndex = -1;
    private readonly isLoadingSubmitSubject = new BehaviorSubject<boolean>(false);
    public readonly isLoadingSubmit$ = this.isLoadingSubmitSubject.asObservable();
    // A signal behind a plain property: while it is on, a click on the map places the selected BMP, and
    // the map's pointer is a crosshair.
    private readonly editingLocation = signal(false);
    public get isEditingLocation(): boolean {
        return this.editingLocation();
    }
    public set isEditingLocation(value: boolean) {
        this.editingLocation.set(value);
    }

    public delineations: DelineationUpsertDto[];
    public treatmentBMPTypeCustomAttributeTypes: TreatmentBMPTypeCustomAttributeTypeDto[];

    constructor(
        private projectService: ProjectService,
        private treatmentBMPService: TreatmentBMPService,
        private treatmentBMPTypeService: TreatmentBMPTypeService,
        private modalService: ModalService,
        private alertService: AlertService,
        private projectWorkflowProgressService: ProjectWorkflowProgressService,
        private router: Router,
        private confirmService: ConfirmService,
        private treatmentBMPTypeCustomAttributeTypeService: TreatmentBMPTypeCustomAttributeTypeService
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

    canExit() {
        if (this.projectID) {
            return this.originalDoesNotIncludeTreatmentBMPs == this.project.DoesNotIncludeTreatmentBMPs && this.originalTreatmentBMPs == JSON.stringify(this.projectTreatmentBMPs);
        }
        return true;
    }

    public ngOnInit(): void {
        this.mapBounds$ = this.projectService.getBoundingBoxByProjectIDProject(this.projectID).pipe(
            map((boundingBox) => boundsOfBoundingBox(boundingBox) ?? ORANGE_COUNTY_BOUNDS),
            catchError(() => of(ORANGE_COUNTY_BOUNDS))
        );

        if (this.projectID) {
            this.projectService.getProject(this.projectID).subscribe((project) => {
                // redirect to review step if project is shared with OCTA grant program
                if (project.ShareOCTAM2Tier2Scores) {
                    this.router.navigateByUrl(`/planning/projects/edit/${this.projectID}/review-and-share`);
                } else {
                    this.mapProjectDtoToProject(project);
                    forkJoin({
                        projectTreatmentBMPs: this.projectService.listTreatmentBMPsAsUpsertDtosByProjectIDProject(this.projectID),
                        delineations: this.projectService.listDelineationsByProjectIDProject(this.projectID),
                        treatmentBMPTypes: this.treatmentBMPTypeService.listTreatmentBMPType(),
                        treatmentBMPTypeCustomAttributeTypes:
                            this.treatmentBMPTypeCustomAttributeTypeService.getTreatmentBMPTypeCustomAttributeTypeByCustomAttributePurposeIDTreatmentBMPTypeCustomAttributeType(
                                CustomAttributeTypePurposeEnum.Modeling
                            ),
                    }).subscribe(({ projectTreatmentBMPs, delineations, treatmentBMPTypes, treatmentBMPTypeCustomAttributeTypes: treatmentBMPTypeCustomAttributeTypes }) => {
                        this.originalDoesNotIncludeTreatmentBMPs = project.DoesNotIncludeTreatmentBMPs;
                        this.projectTreatmentBMPs = projectTreatmentBMPs ?? [];
                        this.projectTreatmentBMPsSubject.next(this.projectTreatmentBMPs);
                        this.originalTreatmentBMPs = JSON.stringify(this.projectTreatmentBMPs);
                        this.delineations = delineations;
                        this.treatmentBMPTypes = treatmentBMPTypes;
                        this.treatmentBMPTypeCustomAttributeTypes = treatmentBMPTypeCustomAttributeTypes;
                        this.updateMapLayers();
                    });
                }
            });
        }
    }

    private mapProjectDtoToProject(project: ProjectDto) {
        this.project.ProjectName = project.ProjectName;
        this.project.OrganizationID = project.OrganizationID;
        this.project.StormwaterJurisdictionID = project.StormwaterJurisdictionID;
        this.project.PrimaryContactPersonID = project.PrimaryContactPersonID;
        this.project.ProjectDescription = project.ProjectDescription;
        this.project.AdditionalContactInformation = project.AdditionalContactInformation;
        this.project.DoesNotIncludeTreatmentBMPs = project.DoesNotIncludeTreatmentBMPs;
        this.project.CalculateOCTAM2Tier2Scores = project.CalculateOCTAM2Tier2Scores;
        this.project.ShareOCTAM2Tier2Scores = project.ShareOCTAM2Tier2Scores;
    }

    public updateMapLayers(): void {
        this.updateTreatmentBMPsLayer();

        if (this.projectTreatmentBMPs.length > 0) {
            this.selectTreatmentBMP(this.projectTreatmentBMPs[0].TreatmentBMPID);
        }
    }

    /**
     * Redraw the pins from the list as it now stands. The BMPs are edited in place (a new one added, one
     * moved by a click on the map), which the map only sees when the pins are rebuilt. A BMP with no
     * position yet has no pin.
     */
    public updateTreatmentBMPsLayer() {
        this.treatmentBMPPins.set(treatmentBMPPins(this.projectTreatmentBMPs));
        this.selectedPinID.set(this.selectedTreatmentBMP?.TreatmentBMPID ?? null);
    }

    public onTreatmentBMPPinClick(click: MapPinClick): void {
        // While a BMP is being placed, a click is for placing it.
        if (this.isEditingLocation) {
            return;
        }
        this.selectTreatmentBMP(Number(click.id));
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
        this.updateTreatmentBMPsLayer();
    };

    public selectTreatmentBMP(treatmentBMPID: number) {
        this.isEditingLocation = false;
        this.selectTreatmentBMPImpl(treatmentBMPID);
        this.updateTreatmentBMPsLayer();
    }

    private selectTreatmentBMPImpl(treatmentBMPID: number) {
        this.clearSelectedItem();

        this.selectedListItem = treatmentBMPID;
        this.selectedTreatmentBMP = this.projectTreatmentBMPs.find((x) => x.TreatmentBMPID == treatmentBMPID);
        this.selectedTreatmentBMPSubject.next(this.selectedTreatmentBMP ?? null);

        if (!this.selectedTreatmentBMP) {
            return;
        }

        if (this.selectedTreatmentBMP.TreatmentBMPTypeID != null) {
            this.updateModelingAttributesForSelectedTreatmentBMP();
        }
    }

    public updateModelingAttributesForSelectedTreatmentBMP(): void {
        if (!this.selectedTreatmentBMP || this.selectedTreatmentBMP.TreatmentBMPTypeID == null) return;
        if (this.selectedTreatmentBMP.ModelingAttributes == null) {
            this.selectedTreatmentBMP.ModelingAttributes = new Array<CustomAttributeUpsertDto>();
        }
        let treatmentBMPTypeCustomAttributeTypes = this.getTreatmentBMPTypeCustomAttributeTypesForTreatmentBMPType(this.selectedTreatmentBMP.TreatmentBMPTypeID);
        for (let treatmentBMPTypeCustomAttributeType of treatmentBMPTypeCustomAttributeTypes) {
            let index = this.selectedTreatmentBMP.ModelingAttributes.findIndex((x) => x.CustomAttributeTypeID == treatmentBMPTypeCustomAttributeType.CustomAttributeTypeID);
            if (index == -1) {
                this.selectedTreatmentBMP.ModelingAttributes.push(
                    new CustomAttributeUpsertDto({
                        TreatmentBMPID: this.selectedTreatmentBMP.TreatmentBMPID,
                        TreatmentBMPTypeID: this.selectedTreatmentBMP.TreatmentBMPTypeID,
                        TreatmentBMPTypeCustomAttributeTypeID: treatmentBMPTypeCustomAttributeType.TreatmentBMPTypeCustomAttributeTypeID,
                        CustomAttributeTypeID: treatmentBMPTypeCustomAttributeType.CustomAttributeTypeID,
                        CustomAttributeValues: new Array(treatmentBMPTypeCustomAttributeType.CustomAttributeType.CustomAttributeTypeDefaultValue),
                    })
                );
            } else if (
                treatmentBMPTypeCustomAttributeType.CustomAttributeType.CustomAttributeTypeDefaultValue != null &&
                (this.selectedTreatmentBMP.ModelingAttributes[index].CustomAttributeValues == null ||
                    this.selectedTreatmentBMP.ModelingAttributes[index].CustomAttributeValues.length == 0 ||
                    this.selectedTreatmentBMP.ModelingAttributes[index].CustomAttributeValues[0] == null ||
                    this.selectedTreatmentBMP.ModelingAttributes[index].CustomAttributeValues[0] == "")
            ) {
                this.selectedTreatmentBMP.ModelingAttributes[index].CustomAttributeValues = new Array(
                    treatmentBMPTypeCustomAttributeType.CustomAttributeType.CustomAttributeTypeDefaultValue
                );
            }
        }
    }

    public getTreatmentBMPTypeCustomAttributeTypesForTreatmentBMPType(treatmentBMPTypeID: number) {
        return this.treatmentBMPTypeCustomAttributeTypes.filter((x) => x.TreatmentBMPTypeID == treatmentBMPTypeID);
    }

    public getCustomAttributeFieldsToDisplay(treatmentBMPTypeID: number): Array<CustomAttributeTypeDto> {
        return this.getTreatmentBMPTypeCustomAttributeTypesForTreatmentBMPType(treatmentBMPTypeID)
            .sort((a, b) => a.SortOrder - b.SortOrder)
            .map((x) => x.CustomAttributeType);
    }

    public getTypeNameByTypeID(typeID: number) {
        return this.treatmentBMPTypes.find((x) => x.TreatmentBMPTypeID == typeID).TreatmentBMPTypeName ?? -1;
    }

    public isFieldWithDropdown(customAttributeDataTypeID: number): boolean {
        return customAttributeDataTypeID == CustomAttributeDataTypeEnum.PickFromList;
    }

    public getFieldName(customAttributeDataTypeID: number): string {
        return `selectedTreatmentBMP.ModelingAttributes[${this.getIndexOfCustomAttribute(customAttributeDataTypeID)}].CustomAttributeValues[0]`;
    }

    public getDropdownItemsForCustomAttributeType(optionsSchema: string): string[] {
        return optionsSchema
            .replaceAll("[", "")
            .replaceAll("]", "")
            .replaceAll('"', "")
            .split(",")
            .map((x) => x.trim());
    }

    public getIndexOfCustomAttribute(customAttributeTypeID: number): number {
        let value = this.selectedTreatmentBMP.ModelingAttributes.findIndex((x) => x.CustomAttributeTypeID == customAttributeTypeID);
        return value;
    }

    public convertSelectedBMPNumericFieldToString(enteredVal: number, customAttributeTypeID: number) {
        let index = this.getIndexOfCustomAttribute(customAttributeTypeID);
        this.selectedTreatmentBMP.ModelingAttributes[index].CustomAttributeValues[0] = enteredVal.toString();
    }

    public toggleIsEditingLocation() {
        this.isEditingLocation = !this.isEditingLocation;
        this.updateTreatmentBMPsLayer();
    }

    openEditTreatmentBMPTypeModal(): void {
        this.selectedTreatmentBMPType = this.selectedTreatmentBMP.TreatmentBMPTypeID;
        this.editTreatmentBMPTypeModalComponent = this.modalService.open(this.editTreatmentBMPTypeModal, null, {
            ModalTheme: ModalThemeEnum.Light,
            ModalSize: ModalSizeEnum.Medium,
        });
    }

    closeEditTreatmentBMPTypeModal(): void {
        if (!this.editTreatmentBMPTypeModalComponent) return;
        this.modalService.close(this.editTreatmentBMPTypeModalComponent);
    }

    public onDelete() {
        const options = {
            title: "Confirm: Delete Treatment BMP",
            message: `<p>You are about to delete ${this.selectedTreatmentBMP.TreatmentBMPName}.</p><p>Are you sure you wish to proceed?</p>`,
            buttonClassYes: "btn-danger",
            buttonTextYes: "Confirm",
            buttonTextNo: "Cancel",
        } as ConfirmOptions;
        this.confirmService.confirm(options).then((confirmed) => {
            if (confirmed) {
                const index = this.projectTreatmentBMPs.indexOf(this.selectedTreatmentBMP);
                this.projectTreatmentBMPs.splice(index, 1);
                this.projectTreatmentBMPsSubject.next(this.projectTreatmentBMPs);
                this.selectedTreatmentBMP = null;
                this.clearSelectedItem();
                this.updateTreatmentBMPsLayer();
                if (this.projectTreatmentBMPs.length > 0) {
                    this.selectTreatmentBMP(this.projectTreatmentBMPs[0].TreatmentBMPID);
                }
            }
        });
    }

    public changeTreatmentBMPType(treatmentBMPType: number) {
        this.treatmentBMPService.changeTreatmentBMPTypeTreatmentBMP(this.selectedTreatmentBMP.TreatmentBMPID, treatmentBMPType).subscribe((temp) => {
            this.closeEditTreatmentBMPTypeModal();
            this.selectedTreatmentBMP.TreatmentBMPTypeID = treatmentBMPType;
            this.selectedTreatmentBMP.TreatmentBMPModelingTypeID = temp;
            this.updateModelingAttributesForSelectedTreatmentBMP();
            this.originalTreatmentBMPs = JSON.stringify(this.projectTreatmentBMPs);
        });
    }

    private clearSelectedItem() {
        if (this.selectedListItem) {
            this.selectedListItem = null;
        }

        this.selectedTreatmentBMPSubject.next(null);
    }

    public addTreatmentBMP() {
        var newTreatmentBMP = new TreatmentBMPUpsertDto();
        newTreatmentBMP.TreatmentBMPID = this.newTreatmentBMPIndex;
        this.newTreatmentBMPIndex--;

        this.projectTreatmentBMPs.push(newTreatmentBMP);
        this.projectTreatmentBMPsSubject.next(this.projectTreatmentBMPs);
        this.selectTreatmentBMP(newTreatmentBMP.TreatmentBMPID);

        this.isEditingLocation = true;
    }

    public treatmentBMPHasDelineation(treatmentBMPID: number) {
        return this.delineations?.find((x) => x.TreatmentBMPID == treatmentBMPID) != null;
    }

    public getDelineationAreaForTreatmentBMP(treatmentBMPID: number) {
        let delineation = this.delineations?.find((x) => x.TreatmentBMPID == treatmentBMPID);

        if (delineation?.DelineationArea == null) {
            return "Not provided yet";
        }

        return `${delineation.DelineationArea} ac`;
    }

    public clearNonApplicableModelingAttributesForTreatmentBMPs() {
        this.projectTreatmentBMPs.forEach((treatmentBMP) => {
            let applicableCustomAttributeTypes = this.treatmentBMPTypeCustomAttributeTypes
                .filter((x) => x.TreatmentBMPTypeID == treatmentBMP.TreatmentBMPTypeID)
                .map((x) => x.CustomAttributeTypeID);
            treatmentBMP.ModelingAttributes = treatmentBMP.ModelingAttributes.filter((attribute) => applicableCustomAttributeTypes.includes(attribute.CustomAttributeTypeID));
        });
    }

    public save(continueToNextStep?: boolean) {
        this.isLoadingSubmitSubject.next(true);
        this.alertService.clearAlerts();

        this.project.DoesNotIncludeTreatmentBMPs = this.project.DoesNotIncludeTreatmentBMPs && (this.projectTreatmentBMPs == null || this.projectTreatmentBMPs.length == 0);
        this.clearNonApplicableModelingAttributesForTreatmentBMPs();
        this.projectService.updateProject(this.projectID, this.project).subscribe(
            () => {
                this.projectService.mergeTreatmentBMPsProject(this.projectID, this.projectTreatmentBMPs).subscribe(
                    () => {
                        this.isLoadingSubmitSubject.next(false);
                        this.projectWorkflowProgressService.updateProgress(this.projectID);
                        this.projectService.listTreatmentBMPsAsUpsertDtosByProjectIDProject(this.projectID).subscribe(
                            (treatmentBMPs) => {
                                this.projectTreatmentBMPs = treatmentBMPs;
                                this.projectTreatmentBMPsSubject.next(this.projectTreatmentBMPs);
                                this.originalTreatmentBMPs = JSON.stringify(treatmentBMPs);
                                this.originalDoesNotIncludeTreatmentBMPs = this.project.DoesNotIncludeTreatmentBMPs;
                                this.updateTreatmentBMPsLayer();
                                if (this.projectTreatmentBMPs.length > 0) {
                                    this.selectTreatmentBMP(this.projectTreatmentBMPs[0].TreatmentBMPID);
                                }

                                if (continueToNextStep) {
                                    const rerouteURL =
                                        this.projectTreatmentBMPs.length > 0
                                            ? `/planning/projects/edit/${this.projectID}/stormwater-treatments/delineations`
                                            : `/planning/projects/edit/${this.projectID}/attachments`;
                                    this.router.navigateByUrl(rerouteURL).then((x) => {
                                        this.alertService.pushAlert(new Alert("Your Treatment BMP changes have been saved.", AlertContext.Success));
                                    });
                                    return;
                                }
                                this.alertService.pushAlert(new Alert("Your Treatment BMP changes have been saved.", AlertContext.Success));
                                window.scroll(0, 0);
                            },
                            (error) => {
                                this.isLoadingSubmitSubject.next(false);
                                window.scroll(0, 0);
                            }
                        );
                    },
                    (error) => {
                        this.isLoadingSubmitSubject.next(false);
                        window.scroll(0, 0);
                    }
                );
            },
            (error) => {
                this.isLoadingSubmitSubject.next(false);
                window.scroll(0, 0);
            }
        );
    }
}
