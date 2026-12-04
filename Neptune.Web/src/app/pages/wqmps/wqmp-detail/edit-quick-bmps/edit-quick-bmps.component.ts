import { Component, inject, OnInit } from "@angular/core";
import { Router, ActivatedRoute, RouterLink } from "@angular/router";
import { ReactiveFormsModule, FormGroup, FormArray, FormControl, Validators } from "@angular/forms";
import { AsyncPipe } from "@angular/common";
import { Observable, map, forkJoin, tap, shareReplay } from "rxjs";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { FormFieldComponent, FormFieldType, SelectDropdownOption } from "src/app/shared/components/forms/form-field/form-field.component";
import { AlertService } from "src/app/shared/services/alert.service";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";
import { WaterQualityManagementPlanService } from "src/app/shared/generated/api/water-quality-management-plan.service";
import { TreatmentBMPTypeService } from "src/app/shared/generated/api/treatment-bmp-type.service";
import { QuickBMPUpsertDto } from "src/app/shared/generated/model/quick-bmp-upsert-dto";
import { DryWeatherFlowOverrideEnum, DryWeatherFlowOverridesAsSelectDropdownOptions } from "src/app/shared/generated/enum/dry-weather-flow-override-enum";
import { routeParams } from "src/app/app.routes";

@Component({
    selector: "edit-quick-bmps",
    imports: [AlertDisplayComponent, PageHeaderComponent, RouterLink, ReactiveFormsModule, FormFieldComponent, AsyncPipe],
    templateUrl: "./edit-quick-bmps.component.html",
    styleUrls: ["./edit-quick-bmps.component.scss"],
})
export class EditQuickBMPsComponent implements OnInit {
    private router = inject(Router);
    private route = inject(ActivatedRoute);
    private wqmpService = inject(WaterQualityManagementPlanService);
    private treatmentBMPTypeService = inject(TreatmentBMPTypeService);
    private alertService = inject(AlertService);

    public FormFieldType = FormFieldType;
    public dryWeatherFlowOverrideOptions = DryWeatherFlowOverridesAsSelectDropdownOptions;
    public treatmentBMPTypeOptions: SelectDropdownOption[] = [];
    public waterQualityManagementPlanID: number;
    public quickBMPRows = new FormArray<FormGroup>([]);
    public validationErrors: string[] = [];
    public loaded$: Observable<boolean>;

    ngOnInit(): void {
        this.alertService.clearAlerts();
        this.waterQualityManagementPlanID = +this.route.snapshot.paramMap.get(routeParams.waterQualityManagementPlanID);

        const treatmentBMPTypeOptions$ = this.treatmentBMPTypeService.listTreatmentBMPType().pipe(
            map((types) => types.map((type) => ({ Label: type.TreatmentBMPTypeName, Value: type.TreatmentBMPTypeID, disabled: false }) as SelectDropdownOption)),
            shareReplay(1)
        );

        const existingBMPs$ = this.wqmpService.listQuickBMPsWaterQualityManagementPlan(this.waterQualityManagementPlanID);

        this.loaded$ = forkJoin({ types: treatmentBMPTypeOptions$, bmps: existingBMPs$ }).pipe(
            tap(({ types, bmps }) => {
                this.treatmentBMPTypeOptions = types;
                for (const bmp of bmps) {
                    this.addRow({
                        TreatmentBMPTypeID: bmp.TreatmentBMPTypeID,
                        QuickBMPName: bmp.QuickBMPName,
                        QuickBMPNote: bmp.QuickBMPNote,
                        NumberOfIndividualBMPs: bmp.NumberOfIndividualBMPs,
                        PercentOfSiteTreated: bmp.PercentOfSiteTreated,
                        PercentCaptured: bmp.PercentCaptured,
                        PercentRetained: bmp.PercentRetained,
                        DryWeatherFlowOverrideID: bmp.DryWeatherFlowOverrideID,
                    });
                }
            }),
            map(() => true),
            shareReplay(1)
        );
    }

    public addRow(data?: Partial<QuickBMPUpsertDto>): void {
        const row = new FormGroup({
            QuickBMPName: new FormControl<string>(data?.QuickBMPName ?? "", { nonNullable: true, validators: [Validators.required, Validators.maxLength(100)] }),
            TreatmentBMPTypeID: new FormControl<number>(data?.TreatmentBMPTypeID ?? undefined, { nonNullable: true, validators: [Validators.required] }),
            QuickBMPNote: new FormControl<string>(data?.QuickBMPNote ?? "", { nonNullable: false, validators: [Validators.maxLength(200)] }),
            NumberOfIndividualBMPs: new FormControl<number>(data?.NumberOfIndividualBMPs ?? 1, { nonNullable: true, validators: [Validators.required, Validators.min(1)] }),
            PercentOfSiteTreated: new FormControl<number>(data?.PercentOfSiteTreated ?? undefined, { nonNullable: false, validators: [Validators.min(0), Validators.max(100)] }),
            PercentCaptured: new FormControl<number>(data?.PercentCaptured ?? undefined, { nonNullable: false, validators: [Validators.min(0), Validators.max(100)] }),
            PercentRetained: new FormControl<number>(data?.PercentRetained ?? undefined, { nonNullable: false, validators: [Validators.min(0), Validators.max(100)] }),
            DryWeatherFlowOverrideID: new FormControl<number>(data?.DryWeatherFlowOverrideID ?? undefined, { nonNullable: false }),
        });
        this.quickBMPRows.push(row);
    }

    public removeRow(index: number): void {
        this.quickBMPRows.removeAt(index);
    }

    public setAllDryWeatherOverridesToYes(): void {
        for (const row of this.quickBMPRows.controls) {
            row.get("DryWeatherFlowOverrideID").setValue(DryWeatherFlowOverrideEnum.Yes);
        }
    }

    public calculateUntreatedPercentage(): number {
        // Coerce to Number — the FormFieldType.Number field can hand back string values
        // depending on how the user edits the cell, which silently turns + into string
        // concat ("33.3" + "33.3" + "33.4" = "33.333.333.4") and renders NaN%.
        const total = this.quickBMPRows.controls
            .map((r) => Number(r.get("PercentOfSiteTreated").value))
            .filter((v) => !isNaN(v))
            .reduce((sum, v) => sum + v, 0);
        return Math.round((100 - total) * 100) / 100;
    }

    // The form-field's Number input runs through ngx-mask, which hands back strings: a cleared
    // field is "" (not null) and a typed 7 is "7". Convert so a cleared percent is sent as null
    // and the captured/retained comparison is numeric.
    private numberOrNull(value: unknown): number | null {
        if (value === null || value === undefined || value === "") {
            return null;
        }
        const n = Number(value);
        return isNaN(n) ? null : n;
    }

    private validate(): boolean {
        this.validationErrors = [];
        const rows = this.quickBMPRows.controls;

        // Duplicate names
        const names = rows.map((r) => r.get("QuickBMPName").value).filter((n) => n);
        const duplicates = names.filter((name, i) => names.indexOf(name) !== i);
        const uniqueDuplicates = [...new Set(duplicates)];
        for (const dup of uniqueDuplicates) {
            this.validationErrors.push(`"${dup}" has already been used. Make sure that all names are unique.`);
        }

        // Percent captured >= percent retained
        for (const row of rows) {
            const captured = this.numberOrNull(row.get("PercentCaptured").value);
            const retained = this.numberOrNull(row.get("PercentRetained").value);
            if (captured != null && retained != null && retained > captured) {
                this.validationErrors.push("Percent Captured needs to be greater than or equal to Percent Retained.");
                break;
            }
        }

        // Sum of percent of site treated <= 100. NPT-1051: coerce values to Number (the
        // form field can yield strings, which would silently string-concat instead of sum)
        // and round to 2 decimals before comparing so floating-point overshoot like
        // 33.3 + 33.3 + 33.4 = 100.00000000000001 doesn't reject valid inputs.
        const totalPercentOfSiteTreated = rows
            .map((r) => Number(r.get("PercentOfSiteTreated").value))
            .filter((v) => !isNaN(v))
            .reduce((sum, v) => sum + v, 0);
        if (Math.round(totalPercentOfSiteTreated * 100) / 100 > 100) {
            this.validationErrors.push("The Percent of Site Treated exceeds 100 percent, please correct any errors before saving.");
        }

        return this.validationErrors.length === 0;
    }

    public save(): void {
        if (this.quickBMPRows.invalid) {
            this.quickBMPRows.markAllAsTouched();
            this.alertService.pushAlert(new Alert("Please complete the highlighted required fields before saving.", AlertContext.Danger));
            return;
        }
        if (!this.validate()) {
            return;
        }

        const dtos: QuickBMPUpsertDto[] = this.quickBMPRows.controls.map((row) => {
            return new QuickBMPUpsertDto({
                QuickBMPName: row.get("QuickBMPName").value,
                TreatmentBMPTypeID: row.get("TreatmentBMPTypeID").value,
                QuickBMPNote: row.get("QuickBMPNote").value || null,
                NumberOfIndividualBMPs: row.get("NumberOfIndividualBMPs").value,
                PercentOfSiteTreated: this.numberOrNull(row.get("PercentOfSiteTreated").value),
                PercentCaptured: this.numberOrNull(row.get("PercentCaptured").value),
                PercentRetained: this.numberOrNull(row.get("PercentRetained").value),
                DryWeatherFlowOverrideID: row.get("DryWeatherFlowOverrideID").value ?? null,
            });
        });

        this.wqmpService.mergeQuickBMPsWaterQualityManagementPlan(this.waterQualityManagementPlanID, dtos).subscribe(() => {
            // Push the success alert *after* navigation completes — the alert-display on
            // the source page calls clearAlerts() in ngOnDestroy, which wipes anything
            // pushed before the route transition. Pushing post-navigate lands the alert
            // on the destination page after its alert-display has mounted and subscribed.
            this.router.navigate(["/water-quality-management-plans", this.waterQualityManagementPlanID]).then(() => {
                this.alertService.pushAlert(new Alert("Simplified structural BMPs updated successfully.", AlertContext.Success));
            });
        });
    }

    public cancel(): void {
        this.router.navigate(["/water-quality-management-plans", this.waterQualityManagementPlanID]);
    }
}
