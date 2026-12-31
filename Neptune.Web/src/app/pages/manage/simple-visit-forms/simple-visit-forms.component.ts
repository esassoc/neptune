import { Component, DestroyRef, inject, OnInit, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { HttpContext } from "@angular/common/http";
import { DatePipe } from "@angular/common";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute, Router } from "@angular/router";
import { DialogService } from "@ngneat/dialog";
import { forkJoin, Observable } from "rxjs";
import { map } from "rxjs/operators";
import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { FormFieldComponent, FormFieldType, FormInputOption } from "src/app/shared/components/forms/form-field/form-field.component";
import { AlertService } from "src/app/shared/services/alert.service";
import { ConfirmService } from "src/app/shared/services/confirm/confirm.service";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";
import { escapeHtml } from "src/app/shared/helpers/html-escape";
import { HANDLES_ERRORS_INLINE } from "src/app/shared/interceptors/httpErrorInterceptor";
import { NeptunePageTypeEnum } from "src/app/shared/generated/enum/neptune-page-type-enum";
import { StormwaterJurisdictionService } from "src/app/shared/generated/api/stormwater-jurisdiction.service";
import { SimpleVisitFormService } from "src/app/shared/generated/api/simple-visit-form.service";
import { SimpleVisitPicklistService } from "src/app/shared/generated/api/simple-visit-picklist.service";
import { SimpleVisitFormDto } from "src/app/shared/generated/model/simple-visit-form-dto";
import { SimpleVisitFormSimpleDto } from "src/app/shared/generated/model/simple-visit-form-simple-dto";
import { SimpleVisitPicklistDto } from "src/app/shared/generated/model/simple-visit-picklist-dto";
import {
    apiErrorMessages,
    parseCustomFields,
    SimpleAssessmentFormTypeID,
    SimpleMaintenanceFormTypeID,
    unmappedAnswerLabels,
} from "src/app/shared/components/simple-visit-custom-fields/simple-visit-form-builders";
import {
    SimpleVisitFormPreviewData,
    SimpleVisitFormPreviewModalComponent,
} from "src/app/pages/manage/simple-visit-forms/simple-visit-form-preview-modal/simple-visit-form-preview-modal.component";
import {
    SimpleVisitPicklistModalComponent,
    SimpleVisitPicklistModalData,
} from "src/app/pages/manage/simple-visit-forms/simple-visit-picklist-modal/simple-visit-picklist-modal.component";

interface FormTypeState {
    simpleVisitFormTypeID: number;
    name: string;
    /** The form inspectors get today: the latest published version, or the default form. */
    published: SimpleVisitFormDto;
    draft: SimpleVisitFormDto | null;
    /** A draft that has been saved once has no update date yet, so this falls back to when it was created. */
    draftSavedDate: string | null;
    /** Published versions, newest first. */
    versions: SimpleVisitFormSimpleDto[];
}

const formTypes = [
    { simpleVisitFormTypeID: SimpleAssessmentFormTypeID, name: "Simple Assessment" },
    { simpleVisitFormTypeID: SimpleMaintenanceFormTypeID, name: "Simple Maintenance" },
];

/**
 * NPT-1147: Manage > Simple Visit Forms. An Admin picks a jurisdiction and sees its Simple
 * Assessment and Simple Maintenance forms (what is published, whether there is a draft) and its
 * picklists. Drafts are edited on their own page (simple-visit-form-edit).
 */
@Component({
    selector: "simple-visit-forms",
    standalone: true,
    imports: [ReactiveFormsModule, DatePipe, PageHeaderComponent, AlertDisplayComponent, FormFieldComponent],
    templateUrl: "./simple-visit-forms.component.html",
    styleUrl: "./simple-visit-forms.component.scss",
})
export class SimpleVisitFormsComponent implements OnInit {
    private destroyRef = inject(DestroyRef);
    private route = inject(ActivatedRoute);
    private router = inject(Router);
    private dialogService = inject(DialogService);
    private alertService = inject(AlertService);
    private confirmService = inject(ConfirmService);
    private stormwaterJurisdictionService = inject(StormwaterJurisdictionService);
    private simpleVisitFormService = inject(SimpleVisitFormService);
    private simpleVisitPicklistService = inject(SimpleVisitPicklistService);

    public NeptunePageTypeEnum = NeptunePageTypeEnum;
    public FormFieldType = FormFieldType;

    public jurisdictionControl = new FormControl<number | null>(null);
    public jurisdictionOptions = signal<FormInputOption[]>([]);
    public jurisdictionID = signal<number | null>(null);
    public isLoading = signal(false);
    public loadFailed = signal(false);
    public isWorking = signal(false);
    /** Why the API refused a publish, discard or delete. Shown as text, since the reasons quote labels an Admin typed. */
    public errors = signal<string[]>([]);
    public forms = signal<FormTypeState[]>([]);
    public picklists = signal<SimpleVisitPicklistDto[]>([]);

    ngOnInit(): void {
        // Tied to the page's lifetime: a response that arrives after the Admin has left must not navigate back here.
        this.stormwaterJurisdictionService
            .listViewableStormwaterJurisdiction()
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((jurisdictions) => {
                this.jurisdictionOptions.set(jurisdictions.map((x) => ({ Label: x.StormwaterJurisdictionName, Value: x.StormwaterJurisdictionID, disabled: false })));

                // The editor links back with ?jurisdictionID=, so the Admin returns to the jurisdiction they were working on.
                const requested = Number(this.route.snapshot.queryParamMap.get("jurisdictionID"));
                if (jurisdictions.some((x) => x.StormwaterJurisdictionID === requested)) {
                    this.jurisdictionControl.setValue(requested);
                }
            });

        // form-field's (change) output isn't wired for selects, so listen to the control.
        this.jurisdictionControl.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((jurisdictionID) => {
            this.jurisdictionID.set(jurisdictionID ?? null);
            this.errors.set([]);
            this.forms.set([]);
            this.picklists.set([]);
            this.router.navigate([], { relativeTo: this.route, queryParams: { jurisdictionID: jurisdictionID ?? null }, queryParamsHandling: "merge", replaceUrl: true });
            if (jurisdictionID != null) {
                this.load();
            }
        });
    }

    public jurisdictionName(): string {
        return this.jurisdictionOptions().find((x) => x.Value === this.jurisdictionID())?.Label ?? "";
    }

    /** Loads the chosen jurisdiction again, e.g. after a failed load. */
    public retry(): void {
        if (this.jurisdictionID() != null) {
            this.load();
        }
    }

    private load(): void {
        const jurisdictionID = this.jurisdictionID()!;
        this.isLoading.set(true);
        this.loadFailed.set(false);
        forkJoin({
            forms: forkJoin(formTypes.map((formType) => this.loadFormType(jurisdictionID, formType))),
            picklists: this.simpleVisitPicklistService.listSimpleVisitPicklist(jurisdictionID),
        })
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: (result) => {
                    // The Admin may have picked another jurisdiction while this one was loading.
                    if (jurisdictionID !== this.jurisdictionID()) {
                        return;
                    }
                    this.forms.set(result.forms);
                    this.picklists.set(result.picklists);
                    this.isLoading.set(false);
                },
                error: () => {
                    if (jurisdictionID !== this.jurisdictionID()) {
                        return;
                    }
                    // Without this the page would show an empty jurisdiction, which looks like "nothing set up".
                    this.forms.set([]);
                    this.picklists.set([]);
                    this.isLoading.set(false);
                    this.loadFailed.set(true);
                },
            });
    }

    private loadFormType(jurisdictionID: number, formType: { simpleVisitFormTypeID: number; name: string }): Observable<FormTypeState> {
        return forkJoin({
            published: this.simpleVisitFormService.getPublishedSimpleVisitForm(jurisdictionID, formType.simpleVisitFormTypeID),
            draft: this.simpleVisitFormService.getDraftSimpleVisitForm(jurisdictionID, formType.simpleVisitFormTypeID),
            versions: this.simpleVisitFormService.listVersionsSimpleVisitForm(jurisdictionID, formType.simpleVisitFormTypeID),
        }).pipe(
            map((x) => ({
                ...formType,
                published: x.published,
                draft: x.draft ?? null,
                draftSavedDate: x.draft?.UpdateDate ?? (x.versions ?? []).find((version) => version.IsDraft)?.CreateDate ?? null,
                versions: (x.versions ?? []).filter((version) => !version.IsDraft),
            }))
        );
    }

    public customFieldCount(form: SimpleVisitFormDto): number {
        return parseCustomFields(form.CustomFieldSchemaJson).length;
    }

    /** Publishing needs every Result answer mapped; say so before the Admin tries. */
    public unmappedAnswerCount(form: FormTypeState): number {
        return unmappedAnswerLabels(
            (form.draft?.ResultAnswers ?? []).map((x) => ({ AnswerLabel: x.AnswerLabel ?? "", SimpleVisitResultID: x.SimpleVisitResultID, IsActive: x.IsActive !== false }))
        ).length;
    }

    public editDraft(form: FormTypeState): void {
        this.router.navigate(["/manage/simple-visit-forms", this.jurisdictionID(), form.simpleVisitFormTypeID, "edit"]);
    }

    public preview(form: FormTypeState, version: SimpleVisitFormDto): void {
        const which = version.IsDraft ? "draft" : version.IsDefault ? "default form" : `version ${version.VersionNumber}`;
        const data: SimpleVisitFormPreviewData = {
            title: `${form.name}, ${which}`,
            jurisdictionName: this.jurisdictionName(),
            builtInQuestions: version.BuiltInQuestions ?? [],
            resultAnswerLabels: (version.InspectorResultAnswers ?? []).map((x) => x.AnswerLabel ?? ""),
            customFields: parseCustomFields(version.CustomFieldSchemaJson),
            picklists: version.Picklists ?? [],
        };
        this.dialogService.open(SimpleVisitFormPreviewModalComponent, { data, size: "sm" });
    }

    public previewVersion(form: FormTypeState, version: SimpleVisitFormSimpleDto): void {
        this.simpleVisitFormService
            .getVersionSimpleVisitForm(this.jurisdictionID()!, form.simpleVisitFormTypeID, version.SimpleVisitFormID!)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((full) => this.preview(form, full));
    }

    public publish(form: FormTypeState): void {
        const name = escapeHtml(`${this.jurisdictionName()} ${form.name}`);
        this.confirmService
            .confirm({
                title: "Publish Form",
                message: `Publish this draft as version ${form.draft!.VersionNumber} of the ${name} form? Once published, a version can't be changed; further changes go into a new draft.`,
                buttonTextYes: "Publish",
                buttonClassYes: "btn-primary",
                buttonTextNo: "Cancel",
            })
            .then((confirmed) => {
                if (!confirmed) {
                    return;
                }
                this.startWork();
                this.simpleVisitFormService
                    .publishDraftSimpleVisitForm(this.jurisdictionID()!, form.simpleVisitFormTypeID, "body", false, { context: new HttpContext().set(HANDLES_ERRORS_INLINE, true) })
                    .pipe(takeUntilDestroyed(this.destroyRef))
                    .subscribe({
                        next: (published) => {
                            this.isWorking.set(false);
                            this.alertService.pushAlert(new Alert(`${name} version ${published.VersionNumber} is published.`, AlertContext.Success));
                            this.load();
                        },
                        // The API's reasons: an unmapped answer, nothing changed, a draft someone else just published.
                        error: (error) => this.workFailed(error, "The draft could not be published."),
                    });
            });
    }

    public discardDraft(form: FormTypeState): void {
        const name = escapeHtml(`${this.jurisdictionName()} ${form.name}`);
        this.confirmService
            .confirm({
                title: "Discard Draft",
                message: `Discard the draft of the ${name} form? Its changes are lost. Published versions are not affected.`,
                buttonTextYes: "Discard",
                buttonClassYes: "btn-danger",
                buttonTextNo: "Cancel",
            })
            .then((confirmed) => {
                if (!confirmed) {
                    return;
                }
                this.startWork();
                this.simpleVisitFormService
                    .deleteDraftSimpleVisitForm(this.jurisdictionID()!, form.simpleVisitFormTypeID, "body", false, { context: new HttpContext().set(HANDLES_ERRORS_INLINE, true) })
                    .pipe(takeUntilDestroyed(this.destroyRef))
                    .subscribe({
                        next: () => {
                            this.isWorking.set(false);
                            this.alertService.pushAlert(new Alert("The draft was discarded.", AlertContext.Success));
                            this.load();
                        },
                        error: (error) => this.workFailed(error, "The draft could not be discarded."),
                    });
            });
    }

    private startWork(): void {
        this.alertService.clearAlerts();
        this.errors.set([]);
        this.isWorking.set(true);
    }

    /** Shows why the API refused, and reloads: a refusal usually means the page was showing something out of date. */
    private workFailed(error: any, fallback: string): void {
        this.isWorking.set(false);
        // A 404 means the draft or picklist is already gone, removed in another tab or by another Admin.
        this.errors.set(error?.status === 404 ? ["That was already removed, so there was nothing to do. The page now shows what is there."] : apiErrorMessages(error, fallback));
        window.scrollTo({ top: 0, behavior: "smooth" });
        this.load();
    }

    public activeChoices(picklist: SimpleVisitPicklistDto): string {
        return (picklist.Items ?? [])
            .filter((x) => x.IsActive)
            .map((x) => x.ItemName)
            .join(", ");
    }

    public inactiveChoiceCount(picklist: SimpleVisitPicklistDto): number {
        return (picklist.Items ?? []).filter((x) => !x.IsActive).length;
    }

    public openPicklistModal(picklist: SimpleVisitPicklistDto | null): void {
        const data: SimpleVisitPicklistModalData = { jurisdictionID: this.jurisdictionID()!, picklist };
        this.dialogService
            // Only Save and Cancel close it: Escape or a click outside would drop the choices typed so far.
            .open(SimpleVisitPicklistModalComponent, { data, size: "sm", enableClose: false })
            .afterClosed$.pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((saved) => {
                if (saved) {
                    this.alertService.clearAlerts();
                    this.errors.set([]);
                    this.alertService.pushAlert(new Alert(`The picklist "${escapeHtml(saved.PicklistName ?? "")}" was saved.`, AlertContext.Success));
                }
                // Also after Cancel: a save that was refused because the list changed or was deleted
                // elsewhere leaves this page showing the old list until it loads again.
                this.load();
            });
    }

    public deletePicklist(picklist: SimpleVisitPicklistDto): void {
        const name = escapeHtml(picklist.PicklistName ?? "");
        this.confirmService
            .confirm({
                title: "Delete Picklist",
                message: `Delete the picklist "${name}" and its choices?`,
                buttonTextYes: "Delete",
                buttonClassYes: "btn-danger",
                buttonTextNo: "Cancel",
            })
            .then((confirmed) => {
                if (!confirmed) {
                    return;
                }
                this.startWork();
                this.simpleVisitPicklistService
                    .deleteSimpleVisitPicklist(this.jurisdictionID()!, picklist.SimpleVisitPicklistID!, "body", false, {
                        context: new HttpContext().set(HANDLES_ERRORS_INLINE, true),
                    })
                    .pipe(takeUntilDestroyed(this.destroyRef))
                    .subscribe({
                        next: () => {
                            this.isWorking.set(false);
                            this.alertService.pushAlert(new Alert(`The picklist "${name}" was deleted.`, AlertContext.Success));
                            this.load();
                        },
                        error: (error) => this.workFailed(error, "The picklist could not be deleted."),
                    });
            });
    }
}
