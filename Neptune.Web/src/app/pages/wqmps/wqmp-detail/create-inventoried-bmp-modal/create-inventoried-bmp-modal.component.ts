import { Component, computed, DestroyRef, inject, OnInit, signal, viewChild } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { AsyncPipe } from "@angular/common";
import { FormGroup, ReactiveFormsModule } from "@angular/forms";
import { DialogRef } from "@ngneat/dialog";
import { map, Observable, of, startWith } from "rxjs";
import { treatmentBMPPoints, WQMP_BOUNDARY_COLOR, WQMP_BOUNDARY_FILL_OPACITY } from "src/app/pages/wqmps/wqmp-detail/wqmp-map-view";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { FormFieldComponent, FormFieldType, SelectDropdownOption } from "src/app/shared/components/forms/form-field/form-field.component";
import { LatLonPickerComponent } from "src/app/shared/components/lat-lon-picker/lat-lon-picker.component";
import { MapLayerFeaturesComponent } from "src/app/shared/components/map/map-layer-features/map-layer-features.component";
import { MapLayerPanelChange, MapLayerPanelComponent, MapLayerPanelItem } from "src/app/shared/components/map/map-layer-panel/map-layer-panel.component";
import { outlineStyleLayers, withOpacity } from "src/app/shared/components/map/map-layer-styles";
import { MapPointClusterLayerComponent } from "src/app/shared/components/map/map-point-cluster-layer/map-point-cluster-layer.component";
import { treatmentBMPPinLabel, treatmentBMPPopupContent } from "src/app/shared/components/map/map-treatment-bmp-popup";
import { MapLayerKey } from "src/app/shared/generated/model/map-layer-key";
import { TreatmentBMPService } from "src/app/shared/generated/api/treatment-bmp.service";
import { TreatmentBMPTypeService } from "src/app/shared/generated/api/treatment-bmp-type.service";
import { StormwaterJurisdictionService } from "src/app/shared/generated/api/stormwater-jurisdiction.service";
import { BoundingBoxDto } from "src/app/shared/generated/model/bounding-box-dto";
import { TreatmentBMPMinimalDto } from "src/app/shared/generated/model/treatment-bmp-minimal-dto";
import { TreatmentBMPCreateDto, TreatmentBMPCreateDtoForm, TreatmentBMPCreateDtoFormControls } from "src/app/shared/generated/model/treatment-bmp-create-dto";
import { SizingBasisTypesAsSelectDropdownOptions } from "src/app/shared/generated/enum/sizing-basis-type-enum";
import { TrashCaptureStatusTypeEnum, TrashCaptureStatusTypesAsSelectDropdownOptions } from "src/app/shared/generated/enum/trash-capture-status-type-enum";
import { AlertService } from "src/app/shared/services/alert.service";
import { validateFormOrAlert } from "src/app/shared/helpers/form-validation-helper";

@Component({
    selector: "create-inventoried-bmp-modal",
    imports: [
        AlertDisplayComponent,
        ReactiveFormsModule,
        FormFieldComponent,
        AsyncPipe,
        LatLonPickerComponent,
        MapLayerFeaturesComponent,
        MapLayerPanelComponent,
        MapPointClusterLayerComponent,
    ],
    templateUrl: "./create-inventoried-bmp-modal.component.html",
    styleUrls: ["./create-inventoried-bmp-modal.component.scss"],
})
export class CreateInventoriedBMPModalComponent implements OnInit {
    public ref: DialogRef<CreateInventoriedBMPModalContext, boolean> = inject(DialogRef);
    private treatmentBMPService = inject(TreatmentBMPService);
    private treatmentBMPTypeService = inject(TreatmentBMPTypeService);
    private stormwaterJurisdictionService = inject(StormwaterJurisdictionService);
    private alertService = inject(AlertService);
    private destroyRef = inject(DestroyRef);

    public FormFieldType = FormFieldType;
    public readonly MapLayerKey = MapLayerKey;

    public treatmentBMPTypeSelectOptions$: Observable<SelectDropdownOption[]>;
    public sizingBasisTypeSelectOptions: SelectDropdownOption[] = SizingBasisTypesAsSelectDropdownOptions;
    public trashCaptureStatusTypeSelectOptions: SelectDropdownOption[] = TrashCaptureStatusTypesAsSelectDropdownOptions;
    public showTrashCaptureEffectivenessField$: Observable<boolean>;

    // The WQMP boundary's extent when it has one, otherwise the jurisdiction's. The picker reads its
    // bounding box once, when it is created, so it isn't rendered until this resolves.
    public boundingBox$: Observable<BoundingBoxDto>;

    // The picker's map is drawn with MapLibre from layers the API serves (NPT-1165).
    /** The BMPs already on this WQMP that have a location, as pins to place the new one against. */
    public existingBMPs: GeoJSON.FeatureCollection<GeoJSON.Point> | null = null;
    public readonly boundaryStyleLayers = outlineStyleLayers(WQMP_BOUNDARY_COLOR, 2, WQMP_BOUNDARY_FILL_OPACITY);
    public readonly treatmentBMPPinLabel = treatmentBMPPinLabel;
    /** A BMP's page opens in a new tab, so the half-filled form stays open here. */
    public readonly treatmentBMPPopupContent = (properties: Record<string, unknown>): HTMLElement => treatmentBMPPopupContent(properties);
    public readonly mapLayersOn = signal({ boundary: true, existingBMPs: true });
    private readonly boundaryLayer = viewChild<MapLayerFeaturesComponent>("boundaryLayer");
    public readonly mapLayerItems = computed<MapLayerPanelItem[]>(() => {
        const on = this.mapLayersOn();
        const items: MapLayerPanelItem[] = [];
        if (this.ref.data.boundingBox) {
            items.push({
                key: "boundary",
                title: "WQMP Boundary",
                visible: on.boundary,
                legend: [{ label: "WQMP Boundary", fill: withOpacity(WQMP_BOUNDARY_COLOR, WQMP_BOUNDARY_FILL_OPACITY), stroke: WQMP_BOUNDARY_COLOR }],
                error: this.boundaryLayer()?.error() ? "The WQMP boundary could not be loaded." : null,
            });
        }
        if (this.existingBMPs) {
            items.push({ key: "existingBMPs", title: "Existing BMPs on this WQMP", visible: on.existingBMPs, pin: "orange" });
        }
        return items;
    });

    public setMapLayerOn(change: MapLayerPanelChange): void {
        this.mapLayersOn.update((on) => ({ ...on, [change.key]: change.visible }));
    }

    public isLoadingSubmit: boolean = false;

    public formGroup: FormGroup<TreatmentBMPCreateDtoForm> = new FormGroup<TreatmentBMPCreateDtoForm>({
        TreatmentBMPName: TreatmentBMPCreateDtoFormControls.TreatmentBMPName(undefined),
        TreatmentBMPTypeID: TreatmentBMPCreateDtoFormControls.TreatmentBMPTypeID(undefined),
        StormwaterJurisdictionID: TreatmentBMPCreateDtoFormControls.StormwaterJurisdictionID(undefined),
        WaterQualityManagementPlanID: TreatmentBMPCreateDtoFormControls.WaterQualityManagementPlanID(undefined),
        SizingBasisTypeID: TreatmentBMPCreateDtoFormControls.SizingBasisTypeID(undefined),
        TrashCaptureStatusTypeID: TreatmentBMPCreateDtoFormControls.TrashCaptureStatusTypeID(undefined),
        TrashCaptureEffectiveness: TreatmentBMPCreateDtoFormControls.TrashCaptureEffectiveness(undefined),
        Latitude: TreatmentBMPCreateDtoFormControls.Latitude(undefined),
        Longitude: TreatmentBMPCreateDtoFormControls.Longitude(undefined),
    });

    ngOnInit(): void {
        this.alertService.clearAlerts();

        const data = this.ref.data;
        this.formGroup.patchValue({
            StormwaterJurisdictionID: data.stormwaterJurisdictionID,
            WaterQualityManagementPlanID: data.wqmpID,
        });

        this.treatmentBMPTypeSelectOptions$ = this.treatmentBMPTypeService
            .listTreatmentBMPType()
            .pipe(map((types) => types.map((type) => ({ Label: type.TreatmentBMPTypeName, Value: type.TreatmentBMPTypeID, disabled: false }) as SelectDropdownOption)));

        const trashCaptureStatusControl = this.formGroup.controls.TrashCaptureStatusTypeID;
        this.showTrashCaptureEffectivenessField$ = trashCaptureStatusControl.valueChanges.pipe(
            startWith(trashCaptureStatusControl.value),
            map((value) => value === TrashCaptureStatusTypeEnum.Partial)
        );
        // Effectiveness only applies to Partial (the server discards it otherwise). Clear it when the field
        // is hidden so a stale out-of-range value can't fail validation on a control the user can't see.
        trashCaptureStatusControl.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((value) => {
            if (value !== TrashCaptureStatusTypeEnum.Partial) {
                this.formGroup.controls.TrashCaptureEffectiveness.reset();
            }
        });

        this.boundingBox$ = data.boundingBox
            ? of(data.boundingBox)
            : this.stormwaterJurisdictionService.getBoundingBoxByJurisdictionIDStormwaterJurisdiction(data.stormwaterJurisdictionID);

        this.existingBMPs = treatmentBMPPoints(data.existingTreatmentBMPs);
    }

    public save(): void {
        if (!validateFormOrAlert(this.formGroup, this.alertService)) return;

        this.isLoadingSubmit = true;
        this.treatmentBMPService.createTreatmentBMP(this.formGroup.getRawValue() as TreatmentBMPCreateDto).subscribe({
            next: () => {
                this.ref.close(true);
            },
            error: () => {
                // httpErrorInterceptor surfaces the server's validation messages in the modal's alert display
                this.isLoadingSubmit = false;
            },
        });
    }

    public cancel(): void {
        this.ref.close(null);
    }
}

export class CreateInventoriedBMPModalContext {
    wqmpID: number;
    wqmpName: string;
    stormwaterJurisdictionID: number;
    stormwaterJurisdictionName: string;
    // the WQMP boundary's extent; unset when the WQMP has no parcels
    boundingBox?: BoundingBoxDto;
    existingTreatmentBMPs: TreatmentBMPMinimalDto[];
}
