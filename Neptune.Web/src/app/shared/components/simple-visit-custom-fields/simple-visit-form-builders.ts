import { FormInputOption } from "src/app/shared/components/forms/form-field/form-field.component";
import { SimpleVisitFormTypeEnum } from "src/app/shared/generated/enum/simple-visit-form-type-enum";
import { SimpleVisitFormPublishedFieldDto } from "src/app/shared/generated/model/simple-visit-form-published-field-dto";
import { SimpleVisitFormResultAnswerUpsertDto } from "src/app/shared/generated/model/simple-visit-form-result-answer-upsert-dto";
import { SimpleVisitPicklistDto } from "src/app/shared/generated/model/simple-visit-picklist-dto";

// NPT-1147: pure helpers between the Simple Visit Form editor and the API. A form's custom fields
// travel as a Schemoto schema in a JSON string (SimpleVisitFormDto.CustomFieldSchemaJson); these
// turn that string into the rows the editor shows and back. The server (SimpleVisitForms.cs)
// validates everything again, so the checks here only exist to give a message before the round trip.

export const SimpleAssessmentFormTypeID = SimpleVisitFormTypeEnum.SimpleAssessment;
export const SimpleMaintenanceFormTypeID = SimpleVisitFormTypeEnum.SimpleMaintenance;

/** One custom field as the editor shows it. */
export interface CustomFieldValues {
    Name: string;
    /** The name answers are stored under. Empty for a field that has not been given one yet. */
    CanonicalName: string;
    DataTypeName: string;
    IsRequired: boolean;
    PicklistCanonicalName?: string | null;
}

/** One Result answer as the editor shows it. AnswerKey is null for an answer added in the editor. */
export interface ResultAnswerValues {
    AnswerKey?: string | null;
    AnswerLabel: string;
    SimpleVisitResultID?: number | null;
    IsActive: boolean;
}

export const PicklistDataTypeName = "DomainReference";

/** The field types a Simple Visit Form may use (SimpleVisitForms.AllowedFieldTypes), in the words an Admin sees. */
export const customFieldTypeOptions: FormInputOption[] = [
    { Value: "String", Label: "Text", disabled: false },
    { Value: "Integer", Label: "Whole number", disabled: false },
    { Value: "Decimal", Label: "Decimal number", disabled: false },
    { Value: "Date", Label: "Date", disabled: false },
    { Value: "Boolean", Label: "Yes / No", disabled: false },
    { Value: PicklistDataTypeName, Label: "Picklist", disabled: false },
];

export function customFieldTypeLabel(dataTypeName: string): string {
    return customFieldTypeOptions.find((x) => x.Value === dataTypeName)?.Label ?? dataTypeName;
}

// The server allows a stored name 100 characters; 90 leaves room for a "-NN" suffix.
const canonicalNameStemMaxLength = 90;

/** Same slug rule as the server's SimpleVisitPicklists.ToCanonicalName, including its length limit. */
export function toCanonicalName(name: string): string {
    return (name ?? "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, canonicalNameStemMaxLength)
        .replace(/-+$/g, "");
}

function parseSchema(customFieldSchemaJson: string | null | undefined): any {
    if (!customFieldSchemaJson) {
        return null;
    }
    try {
        return JSON.parse(customFieldSchemaJson);
    } catch {
        return null;
    }
}

/** The custom fields of a form, in order. An empty or unreadable schema has none. */
export function parseCustomFields(customFieldSchemaJson: string | null | undefined): CustomFieldValues[] {
    const fieldSchemata: any[] = parseSchema(customFieldSchemaJson)?.RecordSetSchemata?.[0]?.FieldSchemata ?? [];
    return fieldSchemata.map((field) => {
        const dataType = field?.DataType ?? {};
        const dataTypeName: string = dataType.Type ?? "String";
        return {
            Name: field?.Name ?? "",
            CanonicalName: field?.CanonicalName ?? "",
            DataTypeName: dataTypeName,
            IsRequired: dataType.Nullable === false,
            PicklistCanonicalName: dataTypeName === PicklistDataTypeName ? (dataType.DomainCanonicalName ?? null) : null,
        };
    });
}

function buildDataType(field: CustomFieldValues): any {
    const nullable = !field.IsRequired;
    switch (field.DataTypeName) {
        case "Integer":
            return { Type: "Integer", Nullable: nullable };
        case "Decimal":
            return { Type: "Decimal", Nullable: nullable, Precision: 10, Scale: 2 };
        case "Date":
            return { Type: "Date", Nullable: nullable };
        case "Boolean":
            return { Type: "Boolean", Nullable: nullable };
        case PicklistDataTypeName:
            return {
                Type: PicklistDataTypeName,
                Nullable: nullable,
                DomainCanonicalName: field.PicklistCanonicalName ?? null,
                Version: 1,
                MinCount: field.IsRequired ? 1 : null,
                MaxCount: 1,
            };
        default:
            return { Type: "String", Nullable: nullable };
    }
}

/**
 * Gives every field the name its answers are stored under. A field of a published version keeps
 * its name whatever its label becomes, so answers recorded against it still belong to it. Any
 * other field is named after its label, with a number added when the name is taken.
 *
 * publishedCanonicalNames must hold the names of every published version, not only the newest
 * (SimpleVisitFormDto.PublishedFields): a field removed two versions ago still owns its name.
 */
export function resolveCanonicalNames(fields: CustomFieldValues[], publishedCanonicalNames: string[]): CustomFieldValues[] {
    const locked = new Set(publishedCanonicalNames ?? []);
    const taken = new Set((fields ?? []).filter((x) => x.CanonicalName && locked.has(x.CanonicalName)).map((x) => x.CanonicalName));
    // A new field must not pick up the name of a published field that this draft removed: its
    // answers would be read as that field's.
    locked.forEach((x) => taken.add(x));

    return (fields ?? []).map((field) => {
        if (field.CanonicalName && locked.has(field.CanonicalName)) {
            return { ...field };
        }
        const base = toCanonicalName(field.Name) || "field";
        let next = base;
        let suffix = 2;
        while (taken.has(next)) {
            next = `${base}-${suffix++}`;
        }
        taken.add(next);
        return { ...field, CanonicalName: next };
    });
}

/** The Schemoto schema the API stores for these fields (same shape as SimpleVisitForms.BuildSchema). */
export function buildCustomFieldSchemaJson(simpleVisitFormTypeID: number, fields: CustomFieldValues[]): string {
    const isAssessment = simpleVisitFormTypeID === SimpleAssessmentFormTypeID;
    return JSON.stringify({
        Name: isAssessment ? "Simple Assessment" : "Simple Maintenance",
        CanonicalName: isAssessment ? "simple-assessment" : "simple-maintenance",
        AdditionalProperties: {},
        RecordSetSchemata: [
            {
                Name: "Custom Fields",
                CanonicalName: "custom-fields",
                AdditionalProperties: {},
                MinCount: 1,
                MaxCount: 1,
                FieldSchemata: (fields ?? []).map((field) => ({
                    Name: field.Name.trim(),
                    CanonicalName: field.CanonicalName,
                    DataType: buildDataType(field),
                })),
            },
        ],
    });
}

function duplicates(values: string[]): string[] {
    const seen = new Set<string>();
    const repeated = new Set<string>();
    for (const value of values) {
        const key = value.trim().toLowerCase();
        if (!key) {
            continue;
        }
        if (seen.has(key)) {
            repeated.add(value.trim());
        }
        seen.add(key);
    }
    return [...repeated];
}

/** What is wrong with the custom fields, in sentences for the Admin. Empty when nothing is. */
export function customFieldProblems(fields: CustomFieldValues[], picklists: SimpleVisitPicklistDto[]): string[] {
    const problems: string[] = [];
    if ((fields ?? []).some((x) => !x.Name?.trim())) {
        problems.push("Every custom field needs a label.");
    }
    for (const label of duplicates((fields ?? []).map((x) => x.Name ?? ""))) {
        problems.push(`More than one custom field is labelled "${label}".`);
    }
    for (const field of fields ?? []) {
        if (field.DataTypeName !== PicklistDataTypeName || !field.Name?.trim()) {
            continue;
        }
        const picklist = (picklists ?? []).find((x) => x.CanonicalName === field.PicklistCanonicalName);
        if (!picklist) {
            problems.push(`Choose a picklist for the field "${field.Name.trim()}".`);
        } else if (!(picklist.Items ?? []).some((x) => x.IsActive)) {
            problems.push(`The picklist "${picklist.PicklistName}" has no active choices, so the field "${field.Name.trim()}" can't use it.`);
        }
    }
    return problems;
}

/** What is wrong with the Result answers before saving a draft. Mappings may still be missing in a draft. */
export function resultAnswerProblems(answers: ResultAnswerValues[]): string[] {
    const problems: string[] = [];
    if ((answers ?? []).some((x) => !x.AnswerLabel?.trim())) {
        problems.push("Every Result answer needs a label.");
    }
    for (const label of duplicates((answers ?? []).map((x) => x.AnswerLabel ?? ""))) {
        problems.push(`More than one Result answer is labelled "${label}".`);
    }
    return problems;
}

/** The answers still to be mapped to Pass, Fail or Not Assessable. Publishing needs this to be empty. */
export function unmappedAnswerLabels(answers: ResultAnswerValues[]): string[] {
    return (answers ?? []).filter((x) => x.SimpleVisitResultID == null).map((x) => x.AnswerLabel?.trim() ?? "");
}

export function toResultAnswerUpserts(answers: ResultAnswerValues[]): SimpleVisitFormResultAnswerUpsertDto[] {
    return (answers ?? []).map(
        (x) =>
            new SimpleVisitFormResultAnswerUpsertDto({
                AnswerKey: x.AnswerKey || null,
                AnswerLabel: x.AnswerLabel.trim(),
                SimpleVisitResultID: x.SimpleVisitResultID ?? null,
                IsActive: x.IsActive,
            })
    );
}

/** The choices an inspector is offered for a picklist field: the list's active items, in order. */
export function picklistOptions(picklists: SimpleVisitPicklistDto[], picklistCanonicalName: string | null | undefined): FormInputOption[] {
    const picklist = (picklists ?? []).find((x) => x.CanonicalName === picklistCanonicalName);
    return (picklist?.Items ?? [])
        .filter((x) => x.IsActive)
        .sort((a, b) => (a.SortOrder ?? 0) - (b.SortOrder ?? 0))
        .map((x) => ({ Value: x.CanonicalName, Label: x.ItemName ?? "", disabled: false }));
}

/**
 * The messages in a 400 from the API, whose body is either the model state itself
 * ({ Items: ["..."] }), a problem-details object with an errors member, or a plain string.
 * Anything else, such as a 500, gets the fallback: a server error's body is a problem-details
 * object too, and its type URL, title and trace id are not messages for the Admin.
 */
export function apiErrorMessages(error: any, fallback: string): string[] {
    if (error?.status >= 500) {
        return [fallback];
    }
    if (error?.status === 403) {
        return ["You are not authorized to do this."];
    }
    const body = error?.error;
    if (typeof body === "string" && body.trim()) {
        return [body];
    }
    const source = body?.errors ?? body;
    if (source && typeof source === "object") {
        // Model state values are always lists of messages; a bare string is a problem-details member.
        const messages = Object.values(source)
            .filter((value) => Array.isArray(value))
            .flatMap((value) => value as unknown[])
            .filter((value): value is string => typeof value === "string" && value.trim() !== "");
        if (messages.length > 0) {
            return messages;
        }
    }
    return [fallback];
}

/** The published field a draft field continues, if any: same stored name. Its type and picklist are fixed. */
export function publishedFieldFor(field: CustomFieldValues, publishedFields: SimpleVisitFormPublishedFieldDto[]): SimpleVisitFormPublishedFieldDto | null {
    return (field.CanonicalName && (publishedFields ?? []).find((x) => x.CanonicalName === field.CanonicalName)) || null;
}
