import { Component, inject } from "@angular/core";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { DialogRef } from "@ngneat/dialog";
import { FormFieldComponent, FormFieldType, FormInputOption } from "src/app/shared/components/forms/form-field/form-field.component";
import { buildCustomFieldFormGroup, SimpleVisitCustomFieldsComponent } from "src/app/shared/components/simple-visit-custom-fields/simple-visit-custom-fields.component";
import { CustomFieldValues } from "src/app/shared/components/simple-visit-custom-fields/simple-visit-form-builders";
import { MaintenanceRecordTypesAsSelectDropdownOptions } from "src/app/shared/generated/enum/maintenance-record-type-enum";
import { SimpleVisitFormBuiltInQuestionDto } from "src/app/shared/generated/model/simple-visit-form-built-in-question-dto";
import { SimpleVisitPicklistDto } from "src/app/shared/generated/model/simple-visit-picklist-dto";

export interface SimpleVisitFormPreviewData {
    /** What is being previewed, e.g. "Simple Assessment, draft". */
    title: string;
    jurisdictionName: string;
    builtInQuestions: SimpleVisitFormBuiltInQuestionDto[];
    /** The Result answers an inspector is offered, in order. Pass / Fail / Not Assessable are never shown. */
    resultAnswerLabels: string[];
    customFields: CustomFieldValues[];
    picklists: SimpleVisitPicklistDto[];
}

interface PreviewQuestion {
    question: SimpleVisitFormBuiltInQuestionDto;
    control: FormControl<any>;
    options: FormInputOption[];
}

/**
 * NPT-1147: a form as an inspector will see it: the built-in questions with the jurisdiction's
 * own Result answers, then its custom fields. Nothing typed here is saved.
 */
@Component({
    selector: "simple-visit-form-preview-modal",
    standalone: true,
    imports: [ReactiveFormsModule, FormFieldComponent, SimpleVisitCustomFieldsComponent],
    templateUrl: "./simple-visit-form-preview-modal.component.html",
    styleUrl: "./simple-visit-form-preview-modal.component.scss",
})
export class SimpleVisitFormPreviewModalComponent {
    public ref: DialogRef<SimpleVisitFormPreviewData, void> = inject(DialogRef);
    public FormFieldType = FormFieldType;

    public data = this.ref.data;
    public questions: PreviewQuestion[] = (this.data.builtInQuestions ?? []).map((question) => {
        const control = new FormControl<any>(null);
        return { question, control, options: this.optionsFor(question) };
    });
    public customFieldFormGroup = buildCustomFieldFormGroup(this.data.customFields);

    private optionsFor(question: SimpleVisitFormBuiltInQuestionDto): FormInputOption[] {
        if (question.QuestionKey === "Result") {
            return this.data.resultAnswerLabels.map((label, index) => ({ Value: index, Label: label, disabled: false }));
        }
        if (question.QuestionKey === "MaintenanceType") {
            return MaintenanceRecordTypesAsSelectDropdownOptions.map((x) => ({ Value: x.Value, Label: x.Label, disabled: false }));
        }
        return [];
    }

    close(): void {
        this.ref.close();
    }
}
