import { Component, DestroyRef, inject, OnInit, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { AsyncPipe } from "@angular/common";
import { HttpContext, HttpErrorResponse } from "@angular/common/http";
import { AbstractControl, FormControl, FormGroup, ReactiveFormsModule, ValidationErrors, Validators } from "@angular/forms";
import { DialogRef } from "@ngneat/dialog";
import { NgSelectModule } from "@ng-select/ng-select";
import { catchError, map, Observable, of, shareReplay, switchMap, tap } from "rxjs";
import { escapeHtml } from "src/app/shared/helpers/html-escape";
import { todayLocalDateString } from "src/app/shared/helpers/local-date";

import { FormFieldComponent, FormFieldType } from "src/app/shared/components/forms/form-field/form-field.component";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { NoteComponent } from "src/app/shared/components/note/note.component";
import { AlertService } from "src/app/shared/services/alert.service";
import { HANDLES_ERRORS_INLINE } from "src/app/shared/interceptors/httpErrorInterceptor";

import { FieldVisitService } from "src/app/shared/generated/api/field-visit.service";
import { TreatmentBMPService } from "src/app/shared/generated/api/treatment-bmp.service";
import { FieldVisitCreateDto, FieldVisitCreateDtoForm, FieldVisitCreateDtoFormControls } from "src/app/shared/generated/model/field-visit-create-dto";
import { FieldVisitDto } from "src/app/shared/generated/model/field-visit-dto";
import { TreatmentBMPMinimalDto } from "src/app/shared/generated/model/treatment-bmp-minimal-dto";
import { FieldVisitTypesAsSelectDropdownOptions, FieldVisitTypeEnum } from "src/app/shared/generated/enum/field-visit-type-enum";
import { FieldVisitStyleEnum, FieldVisitStylesAsSelectDropdownOptions } from "src/app/shared/generated/enum/field-visit-style-enum";

import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";

export interface BeginFieldVisitModalContext {
    // NPT-1122: omit treatmentBMPID to open in picker mode (Field Records "Start Field Visit"); the
    // in-progress visit is then looked up reactively when a BMP is selected.
    treatmentBMPID?: number | null;
    inProgressFieldVisit?: FieldVisitDto | null;
}

// NPT-1146: a Simple visit has no Inventory step, so it needs at least one part. A BMP type-specific
// visit with nothing checked is an inventory-only visit. Continuing a visit keeps its own parts.
export function simpleVisitNeedsAPart(group: AbstractControl): ValidationErrors | null {
    const value = (group as FormGroup<FieldVisitCreateDtoForm>).getRawValue();
    if (value.ContinueExistingInProgress === true || value.FieldVisitStyleID !== FieldVisitStyleEnum.Simple) {
        return null;
    }
    return value.IncludesAssessment || value.IncludesMaintenance || value.IncludesPostMaintenanceAssessment ? null : { partsRequired: true };
}

@Component({
    selector: "begin-field-visit-modal",
    standalone: true,
    imports: [ReactiveFormsModule, FormFieldComponent, AlertDisplayComponent, NoteComponent, NgSelectModule, AsyncPipe],
    templateUrl: "./begin-field-visit-modal.component.html",
    styleUrl: "./begin-field-visit-modal.component.scss",
})
export class BeginFieldVisitModalComponent implements OnInit {
    public ref: DialogRef<BeginFieldVisitModalContext, FieldVisitDto | null> = inject(DialogRef);
    private treatmentBMPService = inject(TreatmentBMPService);
    private destroyRef = inject(DestroyRef);
    public FormFieldType = FormFieldType;
    public fieldVisitTypeOptions = FieldVisitTypesAsSelectDropdownOptions;
    public fieldVisitStyleOptions = FieldVisitStylesAsSelectDropdownOptions;

    public continueOptions = [
        { Label: "Continue the in-progress visit", Value: true, disabled: false },
        { Label: "Start a new visit (the in-progress visit will be marked Unresolved)", Value: false, disabled: false },
    ];

    public formGroup = new FormGroup<FieldVisitCreateDtoForm>(
        {
            VisitDate: FieldVisitCreateDtoFormControls.VisitDate(todayLocalDateString(), { validators: [Validators.required] }),
            FieldVisitTypeID: FieldVisitCreateDtoFormControls.FieldVisitTypeID(FieldVisitTypeEnum.DryWeather, { validators: [Validators.required] }),
            ContinueExistingInProgress: FieldVisitCreateDtoFormControls.ContinueExistingInProgress(),
            // NPT-1146: no default style, so the inspector makes the choice each time.
            FieldVisitStyleID: FieldVisitCreateDtoFormControls.FieldVisitStyleID(null, { validators: [Validators.required] }),
            IncludesAssessment: FieldVisitCreateDtoFormControls.IncludesAssessment(false),
            IncludesMaintenance: FieldVisitCreateDtoFormControls.IncludesMaintenance(false),
            IncludesPostMaintenanceAssessment: FieldVisitCreateDtoFormControls.IncludesPostMaintenanceAssessment(false),
        },
        { validators: [simpleVisitNeedsAPart] }
    );

    // Picker mode only. Kept outside formGroup since it isn't part of FieldVisitCreateDto (it's the route param).
    public showBMPPicker = false;
    public treatmentBMPControl = new FormControl<number | null>(null, { validators: [Validators.required] });
    public treatmentBMPs$: Observable<TreatmentBMPMinimalDto[]>;

    // Signals: in picker mode these change after async lookups, which zoneless CD won't pick up from plain fields.
    public hasInProgressVisit = signal(false);
    public isCheckingInProgress = signal(false);
    public inProgressCheckFailed = signal(false);
    public selectedTreatmentBMPID = signal<number | null>(null);
    // NPT-1146: true while the modal shows an in-progress visit's style and parts, which can't be changed.
    public styleAndPartsLocked = signal(false);
    public submitAttempted = signal(false);
    private inProgressFieldVisit: FieldVisitDto | null = null;

    // A signal: it is cleared in an HTTP callback, which zoneless change detection would not pick up from a plain field.
    public isSaving = signal(false);

    constructor(
        private fieldVisitService: FieldVisitService,
        private alertService: AlertService
    ) {}

    // Name-only, case-insensitive, match-anywhere search (NPT-1122 AC 4). bindLabel alone isn't enough:
    // without a searchFn, ng-select matches String(item) (see NPT-1109 in edit-treatment-bmps-modal).
    public searchTreatmentBMPs = (term: string, item: TreatmentBMPMinimalDto): boolean => (item.TreatmentBMPName ?? "").toLowerCase().includes(term.toLowerCase());

    ngOnInit(): void {
        this.alertService.clearAlerts();
        const ctx = this.ref.data;
        this.showBMPPicker = !ctx?.treatmentBMPID;

        // When the user flips to "Start a new visit", reset Date + Type back to fresh defaults so
        // they don't accidentally clone the in-progress visit's metadata. Flip the other way and
        // we restore the in-progress values.
        this.formGroup.controls.ContinueExistingInProgress.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((value) => {
            if (!this.inProgressFieldVisit) return;
            if (value === false) {
                this.resetDateAndType();
                this.unlockStyleAndParts();
            } else if (value === true) {
                this.fillDateAndTypeFrom(this.inProgressFieldVisit);
                this.lockStyleAndPartsTo(this.inProgressFieldVisit);
            }
        });

        if (this.showBMPPicker) {
            this.treatmentBMPs$ = this.treatmentBMPService.listForPickerTreatmentBMP().pipe(shareReplay(1));
            this.treatmentBMPControl.valueChanges
                .pipe(
                    tap((treatmentBMPID) => {
                        this.selectedTreatmentBMPID.set(treatmentBMPID ?? null);
                        this.isCheckingInProgress.set(treatmentBMPID != null);
                        if (this.inProgressCheckFailed()) {
                            this.inProgressCheckFailed.set(false);
                            this.alertService.clearAlerts();
                        }
                    }),
                    switchMap((treatmentBMPID) =>
                        treatmentBMPID == null
                            ? of({ failed: false, inProgress: null as FieldVisitDto | null })
                            : this.fieldVisitService.getInProgressForTreatmentBMPFieldVisit(treatmentBMPID).pipe(
                                  // "No in-progress visit" is a successful null/204, not an error — only a failed
                                  // request lands here. Treating a failure as "none" would send
                                  // ContinueExistingInProgress: null for a BMP that may have one, which trips the
                                  // one-in-progress-per-BMP unique index server-side as a raw 500.
                                  map((inProgress) => ({ failed: false, inProgress: inProgress ?? null })),
                                  catchError(() => of({ failed: true, inProgress: null as FieldVisitDto | null }))
                              )
                    ),
                    takeUntilDestroyed(this.destroyRef)
                )
                .subscribe(({ failed, inProgress }) => {
                    this.isCheckingInProgress.set(false);
                    this.applyInProgressVisit(inProgress);
                    if (failed) {
                        // Block Start until a check succeeds; reselecting the BMP retries.
                        this.inProgressCheckFailed.set(true);
                        this.alertService.pushAlert(new Alert("Couldn't check whether this BMP has an in-progress visit. Please reselect it or try again.", AlertContext.Danger));
                    }
                });
        } else {
            this.applyInProgressVisit(ctx.inProgressFieldVisit ?? null);
        }
    }

    public get showStyleRequired(): boolean {
        return this.submitAttempted() && this.formGroup.controls.FieldVisitStyleID.invalid;
    }

    public get showPartsRequired(): boolean {
        return this.submitAttempted() && this.formGroup.hasError("partsRequired");
    }

    public get canStart(): boolean {
        return !this.isSaving() && !this.isCheckingInProgress() && !this.inProgressCheckFailed() && (!this.showBMPPicker || this.selectedTreatmentBMPID() != null);
    }

    save(): void {
        // Surface the invalid state so required-field errors light up (Kathleen's "click does
        // nothing" report). Per NPT-1029, modals rely on field-level highlights rather than
        // pushing a global danger alert, so just markAllAsTouched and return.
        if (this.formGroup.invalid || (this.showBMPPicker && this.treatmentBMPControl.invalid)) {
            // The style radio and the parts group have no value-change to hang an error on, so they show theirs from this flag.
            this.submitAttempted.set(true);
            this.formGroup.markAllAsTouched();
            this.treatmentBMPControl.markAsTouched();
            return;
        }

        this.alertService.clearAlerts();
        this.isSaving.set(true);

        // Strict boolean: the radio form control should hold true/false, but defend against string
        // coercion from older ng versions or odd ValueAccessor wiring by normalizing here.
        const continueRaw = this.formGroup.controls.ContinueExistingInProgress.value;
        const continueExistingInProgress = this.hasInProgressVisit() ? continueRaw === true || (continueRaw as unknown) === "true" : null;

        // Style and parts are disabled (but still hold the visit's values) when continuing; the API ignores them then.
        const dto = new FieldVisitCreateDto({
            VisitDate: this.formGroup.controls.VisitDate.value,
            FieldVisitTypeID: this.formGroup.controls.FieldVisitTypeID.value,
            ContinueExistingInProgress: continueExistingInProgress,
            FieldVisitStyleID: this.formGroup.controls.FieldVisitStyleID.value,
            IncludesAssessment: this.formGroup.controls.IncludesAssessment.value === true,
            IncludesMaintenance: this.formGroup.controls.IncludesMaintenance.value === true,
            IncludesPostMaintenanceAssessment: this.formGroup.controls.IncludesPostMaintenanceAssessment.value === true,
        });

        const treatmentBMPID = this.ref.data?.treatmentBMPID ?? this.treatmentBMPControl.value;
        // The error handler below shows the API's message in the modal, so the interceptor mustn't also alert it.
        this.fieldVisitService.createFieldVisit(treatmentBMPID, dto, "body", false, { context: new HttpContext().set(HANDLES_ERRORS_INLINE, true) }).subscribe({
            next: (result) => {
                this.isSaving.set(false);
                this.alertService.pushAlert(new Alert("Field Visit started.", AlertContext.Success));
                this.ref.close(result);
            },
            error: (err: HttpErrorResponse) => {
                this.isSaving.set(false);
                // NPT-984: server failures (DB constraint hits, 4xx from the API) were being
                // swallowed as a generic "Failed to start" message — Kathleen's 5/14 retest
                // couldn't see why the "Start new field visit" path was failing. Prefer the
                // structured ProblemDetails / message fields, then string error bodies, then
                // the generic fallback. Alerts render via [innerHTML] so escape any server text.
                const raw =
                    this.validationMessages(err) ??
                    (err?.error?.detail as string | undefined) ??
                    (err?.error?.title as string | undefined) ??
                    (err?.error?.message as string | undefined) ??
                    (typeof err?.error === "string" ? (err.error as string) : null) ??
                    "Failed to start the Field Visit. Please try again.";
                this.alertService.pushAlert(new Alert(escapeHtml(raw), AlertContext.Danger));
            },
        });
    }

    cancel(): void {
        this.ref.close(null);
    }

    private applyInProgressVisit(inProgress: FieldVisitDto | null): void {
        const hadInProgress = this.inProgressFieldVisit != null;
        this.inProgressFieldVisit = inProgress;
        this.hasInProgressVisit.set(!!inProgress);
        if (inProgress) {
            // Default to continuing the existing visit; pre-fill date and type from the in-progress
            // visit so the user can see what they'd be continuing.
            this.formGroup.controls.ContinueExistingInProgress.setValue(true, { emitEvent: false });
            this.fillDateAndTypeFrom(inProgress);
            this.lockStyleAndPartsTo(inProgress);
        } else {
            // Picker mode: switching away from a BMP with an in-progress visit hides the choice and drops the
            // in-progress date/type (AC 12); a date the user picked between two BMPs without one is kept.
            this.formGroup.controls.ContinueExistingInProgress.setValue(null, { emitEvent: false });
            if (hadInProgress) {
                this.resetDateAndType();
                this.unlockStyleAndParts();
            }
        }
    }

    private get styleAndPartsControls() {
        const controls = this.formGroup.controls;
        return [controls.FieldVisitStyleID, controls.IncludesAssessment, controls.IncludesMaintenance, controls.IncludesPostMaintenanceAssessment];
    }

    // NPT-1146: a visit's style and parts are fixed once it is created, so continuing one shows them read-only.
    private lockStyleAndPartsTo(visit: FieldVisitDto): void {
        const controls = this.formGroup.controls;
        controls.FieldVisitStyleID.setValue(visit.FieldVisitStyleID);
        controls.IncludesAssessment.setValue(visit.IncludesAssessment === true);
        controls.IncludesMaintenance.setValue(visit.IncludesMaintenance === true);
        controls.IncludesPostMaintenanceAssessment.setValue(visit.IncludesPostMaintenanceAssessment === true);
        this.styleAndPartsControls.forEach((control) => control.disable());
        this.styleAndPartsLocked.set(true);
    }

    // Starting a new visit is a fresh choice, not a copy of the in-progress visit's.
    private unlockStyleAndParts(): void {
        if (!this.styleAndPartsLocked()) return;
        const controls = this.formGroup.controls;
        this.styleAndPartsControls.forEach((control) => control.enable());
        controls.FieldVisitStyleID.setValue(null);
        controls.IncludesAssessment.setValue(false);
        controls.IncludesMaintenance.setValue(false);
        controls.IncludesPostMaintenanceAssessment.setValue(false);
        this.styleAndPartsLocked.set(false);
        this.submitAttempted.set(false);
    }

    // The API answers a rejected style or parts choice with ModelState errors keyed by field. BadRequest(ModelState)
    // sends them as a bare { field: [messages] } dictionary; automatic model validation wraps the same thing in "errors".
    private validationMessages(err: HttpErrorResponse): string | null {
        if (err?.status !== 400 || !err.error || typeof err.error !== "object") return null;
        const errors = typeof err.error.errors === "object" && err.error.errors ? err.error.errors : err.error;
        const messages = Object.values(errors as Record<string, unknown>)
            .filter((value): value is string[] => Array.isArray(value))
            .flat()
            .filter((message) => typeof message === "string");
        return messages.length > 0 ? messages.join(" ") : null;
    }

    private fillDateAndTypeFrom(visit: FieldVisitDto): void {
        this.formGroup.controls.VisitDate.setValue(this.formatDateInputValue(visit.VisitDate));
        this.formGroup.controls.FieldVisitTypeID.setValue(visit.FieldVisitTypeID);
    }

    private resetDateAndType(): void {
        this.formGroup.controls.VisitDate.setValue(todayLocalDateString());
        this.formGroup.controls.FieldVisitTypeID.setValue(FieldVisitTypeEnum.DryWeather);
    }

    private formatDateInputValue(value: string | Date): string {
        if (!value) return todayLocalDateString();
        const d = typeof value === "string" ? new Date(value) : value;
        if (Number.isNaN(d.getTime())) return todayLocalDateString();
        return d.toISOString().slice(0, 10);
    }
}
