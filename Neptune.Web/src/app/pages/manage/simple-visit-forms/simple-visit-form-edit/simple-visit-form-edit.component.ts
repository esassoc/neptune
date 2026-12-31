import { afterNextRender, Component, computed, DestroyRef, ElementRef, inject, Injector, Input, OnInit, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { HttpContext } from "@angular/common/http";
import { Router, RouterLink } from "@angular/router";
import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDropList, moveItemInArray } from "@angular/cdk/drag-drop";
import { DialogService } from "@ngneat/dialog";
import { forkJoin } from "rxjs";
import { PageHeaderComponent } from "src/app/shared/components/page-header/page-header.component";
import { AlertDisplayComponent } from "src/app/shared/components/alert-display/alert-display.component";
import { AlertService } from "src/app/shared/services/alert.service";
import { Alert } from "src/app/shared/models/alert";
import { AlertContext } from "src/app/shared/models/enums/alert-context.enum";
import { IDeactivateComponent } from "src/app/shared/guards/unsaved-changes.guard";
import { HANDLES_ERRORS_INLINE } from "src/app/shared/interceptors/httpErrorInterceptor";
import { SimpleVisitResultsAsSelectDropdownOptions } from "src/app/shared/generated/enum/simple-visit-result-enum";
import { StormwaterJurisdictionService } from "src/app/shared/generated/api/stormwater-jurisdiction.service";
import { SimpleVisitFormService } from "src/app/shared/generated/api/simple-visit-form.service";
import { SimpleVisitPicklistService } from "src/app/shared/generated/api/simple-visit-picklist.service";
import { SimpleVisitFormBuiltInQuestionDto } from "src/app/shared/generated/model/simple-visit-form-built-in-question-dto";
import { SimpleVisitFormDto } from "src/app/shared/generated/model/simple-visit-form-dto";
import { SimpleVisitFormPublishedFieldDto } from "src/app/shared/generated/model/simple-visit-form-published-field-dto";
import { SimpleVisitFormUpsertDto } from "src/app/shared/generated/model/simple-visit-form-upsert-dto";
import { SimpleVisitPicklistDto } from "src/app/shared/generated/model/simple-visit-picklist-dto";
import {
    apiErrorMessages,
    buildCustomFieldSchemaJson,
    customFieldProblems,
    customFieldTypeOptions,
    CustomFieldValues,
    parseCustomFields,
    PicklistDataTypeName,
    publishedFieldFor,
    resolveCanonicalNames,
    ResultAnswerValues,
    resultAnswerProblems,
    SimpleAssessmentFormTypeID,
    toResultAnswerUpserts,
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

// rowID is stable while the page is open, so a row keeps its inputs (and focus) when it is typed in or dragged.
interface AnswerRow extends ResultAnswerValues {
    rowID: number;
}

interface FieldRow extends CustomFieldValues {
    rowID: number;
    /** Part of a published version, the newest or an older one: its type and picklist can't change, because answers may already be recorded against it. */
    isPublished: boolean;
}

const defaultResultAnswerLabels = ["Pass", "Fail", "Not Assessable"];

/**
 * NPT-1147: edits the draft of one jurisdiction's Simple Assessment or Simple Maintenance form.
 * With no draft yet, it starts from the published form (or the default one) and the first save
 * creates the draft. Publishing is done from the Simple Visit Forms page.
 *
 * The rows use plain inputs bound to signals, not form-field: each row is a table row of unlabelled
 * controls that are added, removed and dragged, which the form-field component isn't built for.
 */
@Component({
    selector: "simple-visit-form-edit",
    standalone: true,
    imports: [RouterLink, PageHeaderComponent, AlertDisplayComponent, CdkDropList, CdkDrag, CdkDragHandle],
    templateUrl: "./simple-visit-form-edit.component.html",
    styleUrl: "./simple-visit-form-edit.component.scss",
})
export class SimpleVisitFormEditComponent implements OnInit, IDeactivateComponent {
    // Route params arrive as strings through withComponentInputBinding.
    @Input() jurisdictionID!: number | string;
    @Input() simpleVisitFormTypeID!: number | string;

    private router = inject(Router);
    private destroyRef = inject(DestroyRef);
    private injector = inject(Injector);
    private host: ElementRef<HTMLElement> = inject(ElementRef);
    private dialogService = inject(DialogService);
    private alertService = inject(AlertService);
    private stormwaterJurisdictionService = inject(StormwaterJurisdictionService);
    private simpleVisitFormService = inject(SimpleVisitFormService);
    private simpleVisitPicklistService = inject(SimpleVisitPicklistService);

    public fieldTypeOptions = customFieldTypeOptions;
    public resultOptions = SimpleVisitResultsAsSelectDropdownOptions;
    public PicklistDataTypeName = PicklistDataTypeName;

    private nextRowID = 1;
    /** Every field any published version has had; the server refuses a change of type or picklist for these names. */
    private publishedFields: SimpleVisitFormPublishedFieldDto[] = [];
    private builtInQuestions = signal<SimpleVisitFormBuiltInQuestionDto[]>([]);
    /** The draft this page's edits were made from; null when it started from the published form. Sent with every save. */
    private expectedDraftID: number | null = null;

    public isLoading = signal(true);
    public loadFailed = signal(false);
    public isSaving = signal(false);
    public isDirty = signal(false);
    public errors = signal<string[]>([]);

    public jurisdictionName = signal("");
    public isAssessment = signal(false);
    public hasDraft = signal(false);
    public versionNumber = signal<number | null>(null);
    public resultQuestionLabel = signal("");
    public answers = signal<AnswerRow[]>([]);
    public fields = signal<FieldRow[]>([]);
    public picklists = signal<SimpleVisitPicklistDto[]>([]);

    public formTypeName = computed(() => (this.isAssessment() ? "Simple Assessment" : "Simple Maintenance"));
    public unmappedCount = computed(() => unmappedAnswerLabels(this.answers()).length);
    /** The built-in questions as the draft has them: the Result question carries the label being typed. */
    public questions = computed(() => this.builtInQuestions().map((x) => (x.QuestionKey === "Result" ? { ...x, Label: this.resultQuestionLabel().trim() || "Result" } : x)));

    ngOnInit(): void {
        this.alertService.clearAlerts();
        const jurisdictionID = Number(this.jurisdictionID);
        const simpleVisitFormTypeID = Number(this.simpleVisitFormTypeID);
        this.jurisdictionID = jurisdictionID;
        this.simpleVisitFormTypeID = simpleVisitFormTypeID;
        this.isAssessment.set(simpleVisitFormTypeID === SimpleAssessmentFormTypeID);

        forkJoin({
            jurisdictions: this.stormwaterJurisdictionService.listViewableStormwaterJurisdiction(),
            published: this.simpleVisitFormService.getPublishedSimpleVisitForm(jurisdictionID, simpleVisitFormTypeID),
            draft: this.simpleVisitFormService.getDraftSimpleVisitForm(jurisdictionID, simpleVisitFormTypeID),
            picklists: this.simpleVisitPicklistService.listSimpleVisitPicklist(jurisdictionID),
        })
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: ({ jurisdictions, published, draft, picklists }) => {
                    this.jurisdictionName.set(jurisdictions.find((x) => x.StormwaterJurisdictionID === jurisdictionID)?.StormwaterJurisdictionName ?? "");
                    this.picklists.set(picklists);
                    this.publishedFields = published.PublishedFields ?? [];
                    this.apply(draft ?? published, draft != null);
                    this.isLoading.set(false);
                },
                error: () => {
                    this.isLoading.set(false);
                    this.loadFailed.set(true);
                },
            });
    }

    private apply(form: SimpleVisitFormDto, isDraft: boolean): void {
        this.hasDraft.set(isDraft);
        this.expectedDraftID = isDraft ? (form.SimpleVisitFormID ?? null) : null;
        this.versionNumber.set(isDraft ? (form.VersionNumber ?? null) : (form.VersionNumber ?? 0) + 1);
        this.builtInQuestions.set(form.BuiltInQuestions ?? []);
        this.resultQuestionLabel.set(form.ResultQuestionLabel ?? "Result");
        this.answers.set(
            [...(form.ResultAnswers ?? [])]
                .sort((a, b) => (a.SortOrder ?? 0) - (b.SortOrder ?? 0))
                .map((x) => ({
                    rowID: this.nextRowID++,
                    AnswerKey: x.AnswerKey ?? null,
                    AnswerLabel: x.AnswerLabel ?? "",
                    SimpleVisitResultID: x.SimpleVisitResultID ?? null,
                    IsActive: x.IsActive !== false,
                }))
        );
        this.fields.set(
            parseCustomFields(form.CustomFieldSchemaJson).map((x) => ({ ...x, rowID: this.nextRowID++, isPublished: publishedFieldFor(x, this.publishedFields) != null }))
        );
        this.isDirty.set(false);
    }

    canExit(): boolean {
        return !this.isDirty();
    }

    public backQueryParams(): { jurisdictionID: number } {
        return { jurisdictionID: Number(this.jurisdictionID) };
    }

    // Result question

    public setResultQuestionLabel(label: string): void {
        this.resultQuestionLabel.set(label);
        this.isDirty.set(true);
    }

    public addAnswer(): void {
        this.answers.update((answers) => [...answers, { rowID: this.nextRowID++, AnswerKey: null, AnswerLabel: "", SimpleVisitResultID: null, IsActive: true }]);
        this.isDirty.set(true);
    }

    public updateAnswer(rowID: number, change: Partial<ResultAnswerValues>): void {
        this.answers.update((answers) => answers.map((x) => (x.rowID === rowID ? { ...x, ...change } : x)));
        this.isDirty.set(true);
    }

    public setAnswerResult(rowID: number, value: string): void {
        this.updateAnswer(rowID, { SimpleVisitResultID: value === "" ? null : Number(value) });
    }

    public removeAnswer(rowID: number): void {
        this.answers.update((answers) => answers.filter((x) => x.rowID !== rowID));
        this.isDirty.set(true);
    }

    public dropAnswer(event: CdkDragDrop<AnswerRow[]>): void {
        this.answers.update((answers) => this.moved(answers, event));
        this.isDirty.set(true);
    }

    // Custom fields

    public addField(): void {
        this.fields.update((fields) => [
            ...fields,
            { rowID: this.nextRowID++, Name: "", CanonicalName: "", DataTypeName: "String", IsRequired: false, PicklistCanonicalName: null, isPublished: false },
        ]);
        this.isDirty.set(true);
    }

    public updateField(rowID: number, change: Partial<CustomFieldValues>): void {
        this.fields.update((fields) => fields.map((x) => (x.rowID === rowID ? { ...x, ...change } : x)));
        this.isDirty.set(true);
    }

    public setFieldType(rowID: number, dataTypeName: string): void {
        this.updateField(rowID, { DataTypeName: dataTypeName, PicklistCanonicalName: null });
    }

    public removeField(rowID: number): void {
        this.fields.update((fields) => fields.filter((x) => x.rowID !== rowID));
        this.isDirty.set(true);
    }

    public dropField(event: CdkDragDrop<FieldRow[]>): void {
        this.fields.update((fields) => this.moved(fields, event));
        this.isDirty.set(true);
    }

    /** Reordering from the keyboard: the up and down arrow keys on a row's handle move that row. */
    public moveWithKey(event: KeyboardEvent, list: "answers" | "fields", rowID: number): void {
        const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
        if (step === 0 || this.isSaving()) {
            return;
        }
        event.preventDefault();
        const rows: { rowID: number }[] = list === "answers" ? this.answers() : this.fields();
        const from = rows.findIndex((x) => x.rowID === rowID);
        const to = from + step;
        if (from < 0 || to < 0 || to >= rows.length) {
            return;
        }
        const reordered = [...rows];
        moveItemInArray(reordered, from, to);
        if (list === "answers") {
            this.answers.set(reordered as AnswerRow[]);
        } else {
            this.fields.set(reordered as FieldRow[]);
        }
        this.isDirty.set(true);
        // Moving the row in the page drops focus from its handle; put it back so the next key press moves it again.
        afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(`[data-handle="${list}-${rowID}"]`)?.focus(), { injector: this.injector });
    }

    private moved<T>(rows: T[], event: CdkDragDrop<T[]>): T[] {
        const reordered = [...rows];
        moveItemInArray(reordered, event.previousIndex, event.currentIndex);
        return reordered;
    }

    /** Adds a picklist without leaving the editor; a field row can ask for the new list to be chosen for it. */
    public addPicklist(forFieldRowID: number | null = null): void {
        const data: SimpleVisitPicklistModalData = { jurisdictionID: Number(this.jurisdictionID), picklist: null };
        this.dialogService
            .open(SimpleVisitPicklistModalComponent, { data, size: "sm", enableClose: false })
            .afterClosed$.pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((saved) => {
                if (!saved) {
                    return;
                }
                this.picklists.update((picklists) => [...picklists, saved].sort((a, b) => (a.PicklistName ?? "").localeCompare(b.PicklistName ?? "")));
                if (forFieldRowID != null) {
                    this.updateField(forFieldRowID, { PicklistCanonicalName: saved.CanonicalName });
                }
            });
    }

    // Preview and save

    public preview(): void {
        const activeAnswerLabels = this.answers()
            .filter((x) => x.IsActive && x.AnswerLabel.trim())
            .map((x) => x.AnswerLabel.trim());
        const data: SimpleVisitFormPreviewData = {
            title: `${this.formTypeName()}, draft`,
            jurisdictionName: this.jurisdictionName(),
            builtInQuestions: this.questions(),
            // A form with no answers of its own offers the standard three.
            resultAnswerLabels: !this.isAssessment() ? [] : activeAnswerLabels.length > 0 ? activeAnswerLabels : defaultResultAnswerLabels,
            customFields: this.fields().filter((x) => x.Name.trim()),
            picklists: this.picklists(),
        };
        this.dialogService.open(SimpleVisitFormPreviewModalComponent, { data, size: "sm" });
    }

    public save(): void {
        this.alertService.clearAlerts();
        const answers = this.isAssessment() ? this.answers() : [];
        const problems = [...resultAnswerProblems(answers), ...customFieldProblems(this.fields(), this.picklists())];
        this.errors.set(problems);
        if (problems.length > 0) {
            window.scrollTo({ top: 0, behavior: "smooth" });
            return;
        }

        const fields = resolveCanonicalNames(
            this.fields(),
            this.publishedFields.map((x) => x.CanonicalName ?? "")
        );
        const label = this.resultQuestionLabel().trim();
        const dto = new SimpleVisitFormUpsertDto({
            ExpectedDraftID: this.expectedDraftID,
            ResultQuestionLabel: this.isAssessment() && label ? label : null,
            ResultAnswers: toResultAnswerUpserts(answers),
            CustomFieldSchemaJson: buildCustomFieldSchemaJson(Number(this.simpleVisitFormTypeID), fields),
        });

        this.isSaving.set(true);
        this.simpleVisitFormService
            .upsertDraftSimpleVisitForm(Number(this.jurisdictionID), Number(this.simpleVisitFormTypeID), dto, "body", false, {
                context: new HttpContext().set(HANDLES_ERRORS_INLINE, true),
            })
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: (draft) => {
                    this.isSaving.set(false);
                    this.publishedFields = draft.PublishedFields ?? this.publishedFields;
                    this.apply(draft, true);
                    this.alertService.pushAlert(new Alert("The draft was saved. Publish it from the Simple Visit Forms page when it is ready.", AlertContext.Success));
                    window.scrollTo({ top: 0, behavior: "smooth" });
                },
                error: (error) => {
                    this.isSaving.set(false);
                    this.errors.set(apiErrorMessages(error, "The draft could not be saved."));
                    window.scrollTo({ top: 0, behavior: "smooth" });
                    this.catchUpAfterRefusedSave();
                },
            });
    }

    /**
     * After a refused save, catches the page up with the server: which draft there is now, and
     * which fields are published. The draft being edited may have been published or discarded
     * from another tab, or by someone else, since this page loaded; the API refuses a save made
     * from a draft that is no longer the draft. Without this, every further save would be refused
     * too and the only way out would be a reload that loses the edits.
     *
     * The rows keep what was typed, with two exceptions: a field that is now published goes back
     * to its published type and picklist (both locked from here on), and a Result answer whose key
     * went with a discarded draft becomes a new answer.
     */
    private catchUpAfterRefusedSave(): void {
        const jurisdictionID = Number(this.jurisdictionID);
        const simpleVisitFormTypeID = Number(this.simpleVisitFormTypeID);
        forkJoin({
            published: this.simpleVisitFormService.getPublishedSimpleVisitForm(jurisdictionID, simpleVisitFormTypeID),
            draft: this.simpleVisitFormService.getDraftSimpleVisitForm(jurisdictionID, simpleVisitFormTypeID),
        })
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: ({ published, draft }) => {
                    const draftID = draft?.SimpleVisitFormID ?? null;
                    const draftChanged = draftID !== this.expectedDraftID;
                    this.expectedDraftID = draftID;
                    this.hasDraft.set(draft != null);
                    this.versionNumber.set(draft ? (draft.VersionNumber ?? null) : (published.VersionNumber ?? 0) + 1);

                    this.publishedFields = published.PublishedFields ?? [];
                    let newlyLocked = false;
                    this.fields.update((fields) =>
                        fields.map((x) => {
                            const publishedField = publishedFieldFor(x, this.publishedFields);
                            if (publishedField == null) {
                                return { ...x, isPublished: false };
                            }
                            newlyLocked = newlyLocked || !x.isPublished;
                            return {
                                ...x,
                                isPublished: true,
                                DataTypeName: publishedField.DataTypeName ?? x.DataTypeName,
                                PicklistCanonicalName: publishedField.PicklistCanonicalName ?? null,
                            };
                        })
                    );

                    // A key the server no longer knows would be refused on every save.
                    const knownAnswerKeys = new Set([...(published.ResultAnswers ?? []), ...(draft?.ResultAnswers ?? [])].map((x) => x.AnswerKey));
                    this.answers.update((answers) => answers.map((x) => (x.AnswerKey && !knownAnswerKeys.has(x.AnswerKey) ? { ...x, AnswerKey: null } : x)));

                    const notes: string[] = [];
                    if (draftChanged) {
                        notes.push(
                            draft
                                ? `Your edits are still on this page. There is now another draft of version ${draft.VersionNumber}; saving again replaces it with what is here.`
                                : `Your edits are still on this page. Check them, then save again to start a draft of version ${this.versionNumber()}.`
                        );
                    }
                    if (newlyLocked) {
                        notes.push("Fields that are now published are back to their published type and picklist, which can't change.");
                    }
                    if (notes.length > 0) {
                        this.errors.update((errors) => [...errors, ...notes]);
                    }
                },
                // The message from the refused save is already on the page.
                error: () => {},
            });
    }

    public cancel(): void {
        this.router.navigate(["/manage/simple-visit-forms"], { queryParams: this.backQueryParams() });
    }
}
