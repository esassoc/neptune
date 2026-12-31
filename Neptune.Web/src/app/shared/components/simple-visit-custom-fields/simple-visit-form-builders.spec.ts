import { describe, expect, it } from "vitest";
import {
    apiErrorMessages,
    publishedFieldFor,
    buildCustomFieldSchemaJson,
    customFieldProblems,
    CustomFieldValues,
    parseCustomFields,
    picklistOptions,
    resolveCanonicalNames,
    resultAnswerProblems,
    SimpleAssessmentFormTypeID,
    SimpleMaintenanceFormTypeID,
    toCanonicalName,
    toResultAnswerUpserts,
    unmappedAnswerLabels,
} from "src/app/shared/components/simple-visit-custom-fields/simple-visit-form-builders";
import { SimpleVisitPicklistDto } from "src/app/shared/generated/model/simple-visit-picklist-dto";

function field(name: string, dataTypeName: string, overrides: Partial<CustomFieldValues> = {}): CustomFieldValues {
    return { Name: name, CanonicalName: toCanonicalName(name), DataTypeName: dataTypeName, IsRequired: false, PicklistCanonicalName: null, ...overrides };
}

const activities = new SimpleVisitPicklistDto({
    SimpleVisitPicklistID: 1,
    CanonicalName: "activities",
    PicklistName: "Activities",
    Items: [
        { CanonicalName: "vacuum", ItemName: "Vacuum", SortOrder: 2, IsActive: true },
        { CanonicalName: "sweep", ItemName: "Sweep", SortOrder: 1, IsActive: true },
        { CanonicalName: "hose", ItemName: "Hose", SortOrder: 3, IsActive: false },
    ],
});

describe("toCanonicalName", () => {
    it("makes a lower-case slug", () => {
        expect(toCanonicalName("  Bags Removed (count) ")).toBe("bags-removed-count");
        expect(toCanonicalName("¿?")).toBe("");
        expect(toCanonicalName(null)).toBe("");
    });
});

describe("toCanonicalName length", () => {
    it("cuts a long label to the server's 90 characters, without a trailing hyphen", () => {
        const name = toCanonicalName("a".repeat(89) + " " + "b".repeat(40));
        expect(name).toBe("a".repeat(89));
        expect(toCanonicalName("x".repeat(250)).length).toBe(90);
    });

    it("keeps numbered names of a long label inside the server's 100 characters", () => {
        const label = "y".repeat(150);
        const resolved = resolveCanonicalNames(
            [
                { Name: label, CanonicalName: "", DataTypeName: "String", IsRequired: false },
                { Name: label + "!", CanonicalName: "", DataTypeName: "String", IsRequired: false },
            ],
            []
        );
        expect(resolved[1].CanonicalName).toBe("y".repeat(90) + "-2");
    });
});

describe("custom field schema", () => {
    it("round-trips every field type", () => {
        const fields = [
            field("Crew", "String"),
            field("Bags Removed", "Integer", { IsRequired: true }),
            field("Cubic Yards", "Decimal"),
            field("Next Service", "Date"),
            field("Access Blocked", "Boolean", { IsRequired: true }),
            field("Activity", "DomainReference", { IsRequired: true, PicklistCanonicalName: "activities" }),
        ];

        expect(parseCustomFields(buildCustomFieldSchemaJson(SimpleMaintenanceFormTypeID, fields))).toEqual(fields);
    });

    it("writes the schema the server expects", () => {
        const schema = JSON.parse(
            buildCustomFieldSchemaJson(SimpleAssessmentFormTypeID, [
                field(" Depth ", "Decimal", { CanonicalName: "depth" }),
                field("Activity", "DomainReference", { IsRequired: true, PicklistCanonicalName: "activities" }),
                field("Other Activity", "DomainReference", { PicklistCanonicalName: "activities" }),
            ])
        );

        expect(schema.CanonicalName).toBe("simple-assessment");
        expect(schema.RecordSetSchemata).toHaveLength(1);
        const recordSet = schema.RecordSetSchemata[0];
        expect(recordSet.CanonicalName).toBe("custom-fields");
        expect([recordSet.MinCount, recordSet.MaxCount]).toEqual([1, 1]);
        expect(recordSet.FieldSchemata[0]).toEqual({ Name: "Depth", CanonicalName: "depth", DataType: { Type: "Decimal", Nullable: true, Precision: 10, Scale: 2 } });
        expect(recordSet.FieldSchemata[1].DataType).toEqual({ Type: "DomainReference", Nullable: false, DomainCanonicalName: "activities", Version: 1, MinCount: 1, MaxCount: 1 });
        expect(recordSet.FieldSchemata[2].DataType.MinCount).toBeNull();
        expect(JSON.parse(buildCustomFieldSchemaJson(SimpleMaintenanceFormTypeID, [])).CanonicalName).toBe("simple-maintenance");
    });

    it("reads no fields from an empty or unreadable schema", () => {
        expect(parseCustomFields(null)).toEqual([]);
        expect(parseCustomFields("")).toEqual([]);
        expect(parseCustomFields("{not json")).toEqual([]);
        expect(parseCustomFields(JSON.stringify({ RecordSetSchemata: [] }))).toEqual([]);
    });
});

describe("resolveCanonicalNames", () => {
    it("names a new field after its label and numbers a taken name", () => {
        const resolved = resolveCanonicalNames(
            [field("Depth", "Decimal", { CanonicalName: "" }), field("Depth!", "String", { CanonicalName: "" }), field("??", "String", { CanonicalName: "" })],
            []
        );

        expect(resolved.map((x) => x.CanonicalName)).toEqual(["depth", "depth-2", "field"]);
    });

    it("keeps a published field's name when its label changes", () => {
        const resolved = resolveCanonicalNames([field("Sediment Depth", "Decimal", { CanonicalName: "depth" })], ["depth"]);

        expect(resolved[0].CanonicalName).toBe("depth");
    });

    it("renames an unpublished field with its label", () => {
        const resolved = resolveCanonicalNames([field("Sediment Depth", "Decimal", { CanonicalName: "depth" })], []);

        expect(resolved[0].CanonicalName).toBe("sediment-depth");
    });

    it("does not give a new field the name of a published field the draft removed", () => {
        const resolved = resolveCanonicalNames([field("Depth", "String", { CanonicalName: "" })], ["depth"]);

        expect(resolved[0].CanonicalName).toBe("depth-2");
    });
});

describe("names of older published versions", () => {
    it("does not give a re-added field the name a superseded version used", () => {
        // "crew" was in version 1 and removed in version 2; the draft adds a field labelled Crew again.
        const resolved = resolveCanonicalNames([{ Name: "Crew", CanonicalName: "", DataTypeName: "Integer", IsRequired: false }], ["crew", "bags-removed"]);
        expect(resolved[0].CanonicalName).toBe("crew-2");
    });

    it("finds the published field a draft field continues", () => {
        const published = [{ CanonicalName: "activity", Name: "Activity", DataTypeName: "DomainReference", PicklistCanonicalName: "activities" }];
        expect(publishedFieldFor({ Name: "Work Done", CanonicalName: "activity", DataTypeName: "DomainReference", IsRequired: true }, published)?.PicklistCanonicalName).toBe(
            "activities"
        );
        expect(publishedFieldFor({ Name: "Activity", CanonicalName: "", DataTypeName: "String", IsRequired: false }, published)).toBeNull();
        expect(publishedFieldFor({ Name: "Activity", CanonicalName: "activity-2", DataTypeName: "String", IsRequired: false }, published)).toBeNull();
    });
});

describe("customFieldProblems", () => {
    it("finds nothing wrong with good fields", () => {
        expect(customFieldProblems([field("Crew", "String"), field("Activity", "DomainReference", { PicklistCanonicalName: "activities" })], [activities])).toEqual([]);
    });

    it("reports blank and repeated labels", () => {
        const problems = customFieldProblems([field(" ", "String"), field("Crew", "String"), field("crew ", "Integer")], []);

        expect(problems).toEqual(["Every custom field needs a label.", 'More than one custom field is labelled "crew".']);
    });

    it("reports a picklist field with no list, or a list with no active choice", () => {
        const empty = new SimpleVisitPicklistDto({ CanonicalName: "empty", PicklistName: "Empty", Items: [{ CanonicalName: "a", ItemName: "A", IsActive: false }] });
        const problems = customFieldProblems(
            [
                field("Activity", "DomainReference"),
                field("Other", "DomainReference", { PicklistCanonicalName: "gone" }),
                field("Third", "DomainReference", { PicklistCanonicalName: "empty" }),
            ],
            [activities, empty]
        );

        expect(problems).toHaveLength(3);
        expect(problems[2]).toContain('"Empty" has no active choices');
    });
});

describe("Result answers", () => {
    const answers = [
        { AnswerKey: "good", AnswerLabel: " Good ", SimpleVisitResultID: 1, IsActive: true },
        { AnswerKey: null, AnswerLabel: "Needs Work", SimpleVisitResultID: null, IsActive: true },
    ];

    it("reports blank and repeated labels", () => {
        expect(resultAnswerProblems(answers)).toEqual([]);
        expect(resultAnswerProblems([...answers, { AnswerLabel: "good", IsActive: true }, { AnswerLabel: "", IsActive: true }])).toEqual([
            "Every Result answer needs a label.",
            'More than one Result answer is labelled "good".',
        ]);
    });

    it("lists the answers still to be mapped", () => {
        expect(unmappedAnswerLabels(answers)).toEqual(["Needs Work"]);
    });

    it("sends answers in order with trimmed labels and no key for a new answer", () => {
        const upserts = toResultAnswerUpserts(answers);

        expect(upserts.map((x) => [x.AnswerKey, x.AnswerLabel, x.SimpleVisitResultID])).toEqual([
            ["good", "Good", 1],
            [null, "Needs Work", null],
        ]);
    });
});

describe("picklistOptions", () => {
    it("offers the active items in order", () => {
        expect(picklistOptions([activities], "activities").map((x) => x.Label)).toEqual(["Sweep", "Vacuum"]);
        expect(picklistOptions([activities], "missing")).toEqual([]);
    });
});

describe("apiErrorMessages", () => {
    it("reads model state, problem details and plain text", () => {
        expect(apiErrorMessages({ error: { Items: ["A list needs a choice."], PicklistName: ["Name taken."] } }, "x")).toEqual(["A list needs a choice.", "Name taken."]);
        expect(apiErrorMessages({ error: { title: "One or more validation errors occurred.", errors: { PicklistName: ["Required."] } } }, "x")).toEqual(["Required."]);
        expect(apiErrorMessages({ error: "Nope." }, "x")).toEqual(["Nope."]);
    });

    it("does not show a server error's problem details as messages", () => {
        const body = { type: "https://tools.ietf.org/html/rfc9110#section-15.6.1", title: "An error occurred while processing your request.", status: 500, traceId: "00-abc" };
        expect(apiErrorMessages({ status: 500, error: body }, "Could not save.")).toEqual(["Could not save."]);
        expect(apiErrorMessages({ status: 409, error: body }, "Could not save.")).toEqual(["Could not save."]);
    });

    it("reads a busy answer, and names a refusal for lack of permission", () => {
        expect(apiErrorMessages({ status: 409, error: { Busy: ["Someone else is changing this. Try again in a moment."] } }, "x")).toEqual([
            "Someone else is changing this. Try again in a moment.",
        ]);
        expect(apiErrorMessages({ status: 403, error: null }, "Could not save.")).toEqual(["You are not authorized to do this."]);
    });

    it("falls back when the body has no message", () => {
        expect(apiErrorMessages({ error: null }, "Could not save.")).toEqual(["Could not save."]);
        expect(apiErrorMessages({ error: { status: 500 } }, "Could not save.")).toEqual(["Could not save."]);
    });
});
