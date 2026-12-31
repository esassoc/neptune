import { Component, computed, input } from "@angular/core";
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from "@angular/forms";
import { FormFieldComponent, FormFieldType, FormInputOption } from "src/app/shared/components/forms/form-field/form-field.component";
import { CustomFieldValues, PicklistDataTypeName, picklistOptions } from "src/app/shared/components/simple-visit-custom-fields/simple-visit-form-builders";
import { SimpleVisitPicklistDto } from "src/app/shared/generated/model/simple-visit-picklist-dto";

/** One control per custom field, keyed by the field's canonical name. Required fields get the required validator. */
export function buildCustomFieldFormGroup(fields: CustomFieldValues[]): FormGroup<Record<string, FormControl<any>>> {
    const controls: Record<string, FormControl<any>> = {};
    (fields ?? []).forEach((field, index) => {
        controls[customFieldControlName(field, index)] = new FormControl<any>(null, field.IsRequired ? [Validators.required] : []);
    });
    return new FormGroup(controls);
}

/**
 * A field the editor has not saved yet has no canonical name, so it falls back to its position.
 * The fallback has a space in it, which no canonical name can, so it never matches a saved field's name.
 */
export function customFieldControlName(field: CustomFieldValues, index: number): string {
    return field.CanonicalName || `unsaved field ${index}`;
}

interface RenderedField {
    control: FormControl<any>;
    controlName: string;
    label: string;
    type: FormFieldType;
    options: FormInputOption[];
}

/**
 * NPT-1147: a Simple Visit Form's custom fields as an inspector fills them in. Used by the Manage
 * page's preview; the fill-in page (NPT-1150) is meant to reuse it with its own form group.
 */
@Component({
    selector: "simple-visit-custom-fields",
    standalone: true,
    imports: [ReactiveFormsModule, FormFieldComponent],
    template: `
        @for (field of renderedFields(); track field.controlName) {
            <form-field
                class="simple-visit-custom-field"
                [formControl]="field.control"
                [fieldLabel]="field.label"
                [type]="field.type"
                [formInputOptions]="field.options"
                [name]="field.controlName"
                [placeholder]="field.type === FormFieldType.Select ? 'Choose one' : ''">
            </form-field>
        }
    `,
    styles: [
        `
            :host {
                display: flex;
                flex-direction: column;
                gap: 1rem;
            }
            .simple-visit-custom-field {
                display: block;
            }
        `,
    ],
})
export class SimpleVisitCustomFieldsComponent {
    public fields = input.required<CustomFieldValues[]>();
    public picklists = input<SimpleVisitPicklistDto[]>([]);
    public formGroup = input.required<FormGroup<Record<string, FormControl<any>>>>();

    public FormFieldType = FormFieldType;

    private static readonly yesNoOptions: FormInputOption[] = [
        { Value: true, Label: "Yes", disabled: false },
        { Value: false, Label: "No", disabled: false },
    ];

    public renderedFields = computed<RenderedField[]>(() => {
        const formGroup = this.formGroup();
        const picklists = this.picklists();
        return this.fields()
            .map((field, index) => {
                const controlName = customFieldControlName(field, index);
                return {
                    control: formGroup.controls[controlName],
                    controlName,
                    label: field.Name,
                    type: SimpleVisitCustomFieldsComponent.fieldType(field.DataTypeName),
                    options:
                        field.DataTypeName === PicklistDataTypeName
                            ? picklistOptions(picklists, field.PicklistCanonicalName)
                            : field.DataTypeName === "Boolean"
                              ? SimpleVisitCustomFieldsComponent.yesNoOptions
                              : [],
                };
            })
            .filter((x) => x.control != null);
    });

    private static fieldType(dataTypeName: string): FormFieldType {
        switch (dataTypeName) {
            case "Integer":
            case "Decimal":
                return FormFieldType.Number;
            case "Date":
                return FormFieldType.Date;
            case "Boolean":
                return FormFieldType.Radio;
            case PicklistDataTypeName:
                return FormFieldType.Select;
            default:
                return FormFieldType.Text;
        }
    }
}
