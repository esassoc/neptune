using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Neptune.EFModels.Schemoto;
using Neptune.Models.DataTransferObjects;
using Schemoto.Helpers;
using Schemoto.SchemaNamespace;
using Schemoto.SchemaNamespace.DataTypes.DerivedTypes;

namespace Neptune.EFModels.Entities;

/// <summary>
/// Each jurisdiction's Simple Assessment and Simple Maintenance forms (NPT-1147; cut down from
/// Qanat's ProjectTypeSchemas). A form has at most one draft, which is the only version that can be
/// edited. Publishing turns the draft into the next numbered version, and a published version is
/// never changed again, so a visit can keep the version it was completed with (NPT-1150).
/// <para>
/// A form is its built-in questions (fixed, in code), then, on an assessment form, the Result
/// question's answers, then the jurisdiction's own fields. The fields are stored as a Schemoto
/// schema with one record set holding exactly one record.
/// </para>
/// </summary>
public static partial class SimpleVisitForms
{
    /// <summary>
    /// The canonical names stored in every form's schema. Answers will be stored under them
    /// (NPT-1150), so they must not change once a form has been published.
    /// </summary>
    public const string SimpleAssessmentSchemaCanonicalName = "simple-assessment";
    public const string SimpleMaintenanceSchemaCanonicalName = "simple-maintenance";
    public const string CustomFieldRecordSetCanonicalName = "custom-fields";

    public const string DefaultResultQuestionLabel = "Result";

    /// <summary>The Schemoto data types a custom field may have: text, whole number, decimal number, date, yes/no, picklist.</summary>
    public static readonly IReadOnlyList<string> AllowedFieldTypes = ["String", "Integer", "Decimal", "Date", "Boolean", "DomainReference"];

    public static bool IsFormType(int simpleVisitFormTypeID)
    {
        return SimpleVisitFormType.AllLookupDictionary.ContainsKey(simpleVisitFormTypeID);
    }

    #region Schema helpers

    public static Schema? DeserializeSchema(string? schemaJson)
    {
        // Neptune's own data types must be in Schemoto's registry before a schema is read.
        NeptuneSchemotoTypes.EnsureRegistered();
        return string.IsNullOrWhiteSpace(schemaJson) ? null : JsonSerializer.Deserialize<Schema>(schemaJson, SchemotoJsonOptions.Default);
    }

    public static string SerializeSchema(Schema schema)
    {
        NeptuneSchemotoTypes.EnsureRegistered();
        return JsonSerializer.Serialize(schema, SchemotoJsonOptions.Default);
    }

    /// <summary>The custom fields of a form's schema, in order. Empty for a missing schema.</summary>
    public static List<FieldSchema> FieldsOf(Schema? schema)
    {
        return schema?.RecordSetSchemata?.FirstOrDefault()?.FieldSchemata ?? [];
    }

    /// <summary>A form's schema in its one stored shape: fixed names, one record set, one record.</summary>
    public static Schema BuildSchema(int simpleVisitFormTypeID, IEnumerable<FieldSchema> fields)
    {
        var isAssessment = simpleVisitFormTypeID == (int)SimpleVisitFormTypeEnum.SimpleAssessment;
        return new Schema
        {
            Name = isAssessment ? "Simple Assessment" : "Simple Maintenance",
            CanonicalName = isAssessment ? SimpleAssessmentSchemaCanonicalName : SimpleMaintenanceSchemaCanonicalName,
            AdditionalProperties = new JsonObject(),
            RecordSetSchemata =
            [
                new RecordSetSchema
                {
                    Name = "Custom Fields",
                    CanonicalName = CustomFieldRecordSetCanonicalName,
                    AdditionalProperties = new JsonObject(),
                    MinCount = 1,
                    MaxCount = 1,
                    FieldSchemata = fields.ToList(),
                },
            ],
        };
    }

    #endregion

    #region Built-in questions and the default form

    /// <summary>
    /// The questions every form of a type has. They are part of Neptune: a jurisdiction can't
    /// remove them, make them optional or put its own fields above them. Only the Result question's
    /// label and answers are the jurisdiction's.
    /// </summary>
    public static List<SimpleVisitFormBuiltInQuestionDto> BuiltInQuestions(int simpleVisitFormTypeID, string? resultQuestionLabel = null)
    {
        if (simpleVisitFormTypeID == (int)SimpleVisitFormTypeEnum.SimpleAssessment)
        {
            return
            [
                new SimpleVisitFormBuiltInQuestionDto { QuestionKey = "Result", Label = string.IsNullOrWhiteSpace(resultQuestionLabel) ? DefaultResultQuestionLabel : resultQuestionLabel, QuestionType = "Choice", IsRequired = true },
                new SimpleVisitFormBuiltInQuestionDto { QuestionKey = "Notes", Label = "Notes", QuestionType = "Text", IsRequired = false },
                new SimpleVisitFormBuiltInQuestionDto { QuestionKey = "Photos", Label = "Photos", QuestionType = "Photos", IsRequired = false },
            ];
        }

        return
        [
            new SimpleVisitFormBuiltInQuestionDto { QuestionKey = "MaintenanceType", Label = "Maintenance Type", QuestionType = "Choice", IsRequired = true },
            new SimpleVisitFormBuiltInQuestionDto { QuestionKey = "AdditionalNotes", Label = "Additional Notes", QuestionType = "Text", IsRequired = false },
        ];
    }

    /// <summary>Pass / Fail / Not Assessable: the Result answers of a jurisdiction that has set up none of its own.</summary>
    public static List<SimpleVisitFormResultAnswerDto> DefaultResultAnswers()
    {
        return SimpleVisitResult.All.OrderBy(x => x.SimpleVisitResultID).Select((x, index) => new SimpleVisitFormResultAnswerDto
        {
            AnswerKey = SimpleVisitPicklists.ToCanonicalName(x.SimpleVisitResultDisplayName, "answer"),
            AnswerLabel = x.SimpleVisitResultDisplayName,
            SimpleVisitResultID = x.SimpleVisitResultID,
            SortOrder = SortOrderFor(index),
            IsActive = true,
        }).ToList();
    }

    /// <summary>The form a jurisdiction has until it publishes one: the built-in questions and nothing else.</summary>
    public static SimpleVisitFormDto DefaultForm(int stormwaterJurisdictionID, int simpleVisitFormTypeID)
    {
        var isAssessment = simpleVisitFormTypeID == (int)SimpleVisitFormTypeEnum.SimpleAssessment;
        return new SimpleVisitFormDto
        {
            SimpleVisitFormID = null,
            StormwaterJurisdictionID = stormwaterJurisdictionID,
            SimpleVisitFormTypeID = simpleVisitFormTypeID,
            VersionNumber = 0,
            IsDraft = false,
            IsDefault = true,
            ResultQuestionLabel = isAssessment ? DefaultResultQuestionLabel : null,
            BuiltInQuestions = BuiltInQuestions(simpleVisitFormTypeID),
            ResultAnswers = [],
            InspectorResultAnswers = isAssessment ? DefaultResultAnswers() : [],
            CustomFieldSchemaJson = SerializeSchema(BuildSchema(simpleVisitFormTypeID, [])),
            Picklists = [],
        };
    }

    #endregion

    #region Reads

    /// <summary>Every version, newest first, without the questions.</summary>
    public static async Task<List<SimpleVisitFormSimpleDto>> ListVersionsAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitFormTypeID)
    {
        var versions = await dbContext.SimpleVisitForms.AsNoTracking()
            .Where(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID && x.SimpleVisitFormTypeID == simpleVisitFormTypeID)
            .OrderByDescending(x => x.VersionNumber)
            .Select(x => new
            {
                Dto = new SimpleVisitFormSimpleDto
                {
                    SimpleVisitFormID = x.SimpleVisitFormID,
                    StormwaterJurisdictionID = x.StormwaterJurisdictionID,
                    SimpleVisitFormTypeID = x.SimpleVisitFormTypeID,
                    VersionNumber = x.VersionNumber,
                    IsDraft = x.PublishedDate == null,
                    PublishedDate = x.PublishedDate,
                    CreateDate = x.CreateDate,
                    UpdateDate = x.UpdateDate,
                },
                x.PublishedPerson,
            }).ToListAsync();
        foreach (var version in versions)
        {
            version.Dto.PublishedPersonName = version.PublishedPerson?.GetFullNameFirstLast();
        }
        return versions.Select(x => x.Dto).ToList();
    }

    /// <summary>One version, or null when it isn't a version of this jurisdiction's form of this type.</summary>
    public static async Task<SimpleVisitFormDto?> GetByIDAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitFormTypeID, int simpleVisitFormID)
    {
        var form = await QueryWithDetails(dbContext)
            .SingleOrDefaultAsync(x => x.SimpleVisitFormID == simpleVisitFormID && x.StormwaterJurisdictionID == stormwaterJurisdictionID && x.SimpleVisitFormTypeID == simpleVisitFormTypeID);
        return form == null ? null : await AsDtoAsync(dbContext, form);
    }

    /// <summary>The form Simple visits use: the newest published version, or the default form when nothing is published.</summary>
    public static async Task<SimpleVisitFormDto> GetPublishedAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitFormTypeID)
    {
        var published = await QueryWithDetails(dbContext)
            .Where(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID && x.SimpleVisitFormTypeID == simpleVisitFormTypeID && x.PublishedDate != null)
            .OrderByDescending(x => x.VersionNumber).FirstOrDefaultAsync();
        return published == null ? DefaultForm(stormwaterJurisdictionID, simpleVisitFormTypeID) : await AsDtoAsync(dbContext, published);
    }

    public static async Task<SimpleVisitFormDto?> GetDraftAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitFormTypeID)
    {
        var draft = await QueryWithDetails(dbContext)
            .SingleOrDefaultAsync(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID && x.SimpleVisitFormTypeID == simpleVisitFormTypeID && x.PublishedDate == null);
        return draft == null ? null : await AsDtoAsync(dbContext, draft);
    }

    #endregion

    #region Draft

    public static async Task<List<ErrorMessage>> ValidateDraftAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitFormTypeID, SimpleVisitFormUpsertDto upsertDto)
    {
        var errors = new List<ErrorMessage>();
        var isAssessment = simpleVisitFormTypeID == (int)SimpleVisitFormTypeEnum.SimpleAssessment;
        var answers = upsertDto.ResultAnswers ?? [];

        if (!isAssessment)
        {
            if (answers.Count > 0 || !string.IsNullOrWhiteSpace(upsertDto.ResultQuestionLabel))
            {
                errors.Add(new ErrorMessage("ResultAnswers", "A Simple Maintenance form has no Result question."));
            }
        }
        else
        {
            if (answers.Any(x => x == null || string.IsNullOrWhiteSpace(x.AnswerLabel)))
            {
                errors.Add(new ErrorMessage("ResultAnswers", "Every Result answer needs a label."));
                return errors;
            }

            foreach (var duplicateLabel in answers.GroupBy(x => x.AnswerLabel.Trim(), StringComparer.OrdinalIgnoreCase).Where(x => x.Count() > 1).Select(x => x.Key))
            {
                errors.Add(new ErrorMessage("ResultAnswers", $"Two Result answers can't both be labelled \"{duplicateLabel}\"."));
            }

            if (answers.Any(x => x.SimpleVisitResultID.HasValue && !SimpleVisitResult.AllLookupDictionary.ContainsKey(x.SimpleVisitResultID.Value)))
            {
                errors.Add(new ErrorMessage("ResultAnswers", "A Result answer can only be mapped to Pass, Fail or Not Assessable."));
            }

            // An answer's key is what a visit will store, so one can't be made up or borrowed: it
            // has to be a key this form has already used.
            var submittedKeys = answers.Where(x => !string.IsNullOrWhiteSpace(x.AnswerKey)).Select(x => x.AnswerKey!).ToList();
            var knownKeys = await ListAnswerKeysAsync(dbContext, stormwaterJurisdictionID, simpleVisitFormTypeID);
            if (submittedKeys.Count != submittedKeys.Distinct(StringComparer.OrdinalIgnoreCase).Count() || submittedKeys.Any(x => !knownKeys.Contains(x)))
            {
                errors.Add(new ErrorMessage("ResultAnswers", "The Result answers sent don't match this form's answers. Reload the form and try again."));
            }
        }

        var publishedFieldTypes = await ListPublishedFieldTypesAsync(dbContext, stormwaterJurisdictionID, simpleVisitFormTypeID);
        errors.AddRange(await ValidateCustomFieldsAsync(dbContext, stormwaterJurisdictionID, upsertDto.CustomFieldSchemaJson, publishedFieldTypes));
        return errors;
    }

    /// <summary>
    /// Creates the draft, or overwrites it. A new draft is numbered one above the newest version.
    /// Call <see cref="ValidateDraftAsync"/> first.
    /// </summary>
    public static async Task<SimpleVisitFormDto> UpsertDraftAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitFormTypeID, SimpleVisitFormUpsertDto upsertDto, int callingPersonID)
    {
        var isAssessment = simpleVisitFormTypeID == (int)SimpleVisitFormTypeEnum.SimpleAssessment;
        var schema = BuildSchema(simpleVisitFormTypeID, FieldsOf(DeserializeSchema(upsertDto.CustomFieldSchemaJson)).Select(Normalize));
        var resultQuestionLabel = upsertDto.ResultQuestionLabel?.Trim();
        if (!isAssessment || string.IsNullOrEmpty(resultQuestionLabel) || resultQuestionLabel == DefaultResultQuestionLabel)
        {
            resultQuestionLabel = null;
        }

        var draft = await dbContext.SimpleVisitForms.Include(x => x.SimpleVisitFormResultAnswers)
            .SingleOrDefaultAsync(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID && x.SimpleVisitFormTypeID == simpleVisitFormTypeID && x.PublishedDate == null);
        if (draft == null)
        {
            var newestVersionNumber = await dbContext.SimpleVisitForms.AsNoTracking()
                .Where(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID && x.SimpleVisitFormTypeID == simpleVisitFormTypeID)
                .Select(x => (int?)x.VersionNumber).MaxAsync();
            draft = new SimpleVisitForm
            {
                StormwaterJurisdictionID = stormwaterJurisdictionID,
                SimpleVisitFormTypeID = simpleVisitFormTypeID,
                VersionNumber = (newestVersionNumber ?? 0) + 1,
                CreatePersonID = callingPersonID,
                CreateDate = DateTime.UtcNow,
            };
            await dbContext.SimpleVisitForms.AddAsync(draft);
        }
        else
        {
            draft.UpdatePersonID = callingPersonID;
            draft.UpdateDate = DateTime.UtcNow;
        }

        draft.ResultQuestionLabel = resultQuestionLabel;
        draft.CustomFieldSchema = SerializeSchema(schema);

        // Answers are matched to the draft's rows by key and changed in place, so a key is never
        // deleted and inserted again in one save.
        var answers = isAssessment ? upsertDto.ResultAnswers ?? [] : [];
        var takenKeys = await ListAnswerKeysAsync(dbContext, stormwaterJurisdictionID, simpleVisitFormTypeID);
        var draftAnswersByKey = draft.SimpleVisitFormResultAnswers.ToDictionary(x => x.AnswerKey, StringComparer.OrdinalIgnoreCase);
        var keptKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        for (var index = 0; index < answers.Count; index++)
        {
            var answerDto = answers[index];
            var answerKey = string.IsNullOrWhiteSpace(answerDto.AnswerKey)
                ? SimpleVisitPicklists.UniqueCanonicalName(SimpleVisitPicklists.ToCanonicalName(answerDto.AnswerLabel, "answer"), takenKeys)
                : answerDto.AnswerKey;
            keptKeys.Add(answerKey);
            if (!draftAnswersByKey.TryGetValue(answerKey, out var answer))
            {
                answer = new SimpleVisitFormResultAnswer { AnswerKey = answerKey };
                draft.SimpleVisitFormResultAnswers.Add(answer);
            }
            answer.AnswerLabel = answerDto.AnswerLabel.Trim();
            answer.SimpleVisitResultID = answerDto.SimpleVisitResultID;
            answer.SortOrder = SortOrderFor(index);
            answer.IsActive = answerDto.IsActive;
        }
        dbContext.SimpleVisitFormResultAnswers.RemoveRange(draft.SimpleVisitFormResultAnswers.Where(x => !keptKeys.Contains(x.AnswerKey)).ToList());

        await dbContext.SaveChangesAsync();
        return (await GetByIDAsync(dbContext, stormwaterJurisdictionID, simpleVisitFormTypeID, draft.SimpleVisitFormID))!;
    }

    /// <summary>Discards the draft. Returns false when there was none. Published versions are untouched.</summary>
    public static async Task<bool> DeleteDraftAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitFormTypeID)
    {
        var deleted = await dbContext.SimpleVisitForms
            .Where(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID && x.SimpleVisitFormTypeID == simpleVisitFormTypeID && x.PublishedDate == null)
            .ExecuteDeleteAsync();
        return deleted > 0;
    }

    #endregion

    #region Publish

    public static async Task<List<ErrorMessage>> ValidatePublishAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitFormTypeID)
    {
        var errors = new List<ErrorMessage>();
        var draft = await dbContext.SimpleVisitForms.AsNoTracking().Include(x => x.SimpleVisitFormResultAnswers)
            .SingleOrDefaultAsync(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID && x.SimpleVisitFormTypeID == simpleVisitFormTypeID && x.PublishedDate == null);
        if (draft == null)
        {
            errors.Add(new ErrorMessage("Draft", "This form has no draft to publish."));
            return errors;
        }

        // Checked again, not only when the draft was saved: a picklist it uses may have changed since.
        var publishedFieldTypes = await ListPublishedFieldTypesAsync(dbContext, stormwaterJurisdictionID, simpleVisitFormTypeID);
        errors.AddRange(await ValidateCustomFieldsAsync(dbContext, stormwaterJurisdictionID, draft.CustomFieldSchema, publishedFieldTypes));

        foreach (var unmappedAnswer in draft.SimpleVisitFormResultAnswers.Where(x => x.SimpleVisitResultID == null).OrderBy(x => x.SortOrder))
        {
            errors.Add(new ErrorMessage("ResultAnswers", $"Map the Result answer \"{unmappedAnswer.AnswerLabel}\" to Pass, Fail or Not Assessable before publishing."));
        }

        var published = await dbContext.SimpleVisitForms.AsNoTracking().Include(x => x.SimpleVisitFormResultAnswers)
            .Where(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID && x.SimpleVisitFormTypeID == simpleVisitFormTypeID && x.PublishedDate != null)
            .OrderByDescending(x => x.VersionNumber).FirstOrDefaultAsync();
        if (published != null && HasSameContent(draft, published))
        {
            errors.Add(new ErrorMessage("Draft", "This draft is the same as the published form, so there is nothing to publish."));
        }

        return errors;
    }

    /// <summary>
    /// Makes the draft the form Simple visits use, and records who published it and when. Call
    /// <see cref="ValidatePublishAsync"/> first. Earlier versions are kept as they are.
    /// </summary>
    public static async Task<SimpleVisitFormDto> PublishAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitFormTypeID, int callingPersonID)
    {
        var draft = await dbContext.SimpleVisitForms
            .SingleAsync(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID && x.SimpleVisitFormTypeID == simpleVisitFormTypeID && x.PublishedDate == null);
        draft.PublishedDate = DateTime.UtcNow;
        draft.PublishedPersonID = callingPersonID;
        await dbContext.SaveChangesAsync();
        return (await GetByIDAsync(dbContext, stormwaterJurisdictionID, simpleVisitFormTypeID, draft.SimpleVisitFormID))!;
    }

    #endregion

    #region Private helpers

    private static IQueryable<SimpleVisitForm> QueryWithDetails(NeptuneDbContext dbContext)
    {
        return dbContext.SimpleVisitForms.AsNoTracking().Include(x => x.SimpleVisitFormResultAnswers).Include(x => x.PublishedPerson);
    }

    private static async Task<SimpleVisitFormDto> AsDtoAsync(NeptuneDbContext dbContext, SimpleVisitForm form)
    {
        var isAssessment = form.SimpleVisitFormTypeID == (int)SimpleVisitFormTypeEnum.SimpleAssessment;
        var resultAnswers = form.SimpleVisitFormResultAnswers.OrderBy(x => x.SortOrder).ThenBy(x => x.AnswerLabel).Select(x => new SimpleVisitFormResultAnswerDto
        {
            AnswerKey = x.AnswerKey,
            AnswerLabel = x.AnswerLabel,
            SimpleVisitResultID = x.SimpleVisitResultID,
            SortOrder = x.SortOrder,
            IsActive = x.IsActive,
        }).ToList();
        var activeAnswers = resultAnswers.Where(x => x.IsActive).ToList();
        var schema = DeserializeSchema(form.CustomFieldSchema);

        return new SimpleVisitFormDto
        {
            SimpleVisitFormID = form.SimpleVisitFormID,
            StormwaterJurisdictionID = form.StormwaterJurisdictionID,
            SimpleVisitFormTypeID = form.SimpleVisitFormTypeID,
            VersionNumber = form.VersionNumber,
            IsDraft = form.PublishedDate == null,
            IsDefault = false,
            PublishedDate = form.PublishedDate,
            PublishedPersonName = form.PublishedPerson?.GetFullNameFirstLast(),
            UpdateDate = form.UpdateDate,
            ResultQuestionLabel = isAssessment ? form.ResultQuestionLabel ?? DefaultResultQuestionLabel : null,
            BuiltInQuestions = BuiltInQuestions(form.SimpleVisitFormTypeID, form.ResultQuestionLabel),
            ResultAnswers = resultAnswers,
            InspectorResultAnswers = !isAssessment ? [] : activeAnswers.Count > 0 ? activeAnswers : DefaultResultAnswers(),
            CustomFieldSchemaJson = form.CustomFieldSchema,
            Picklists = await SimpleVisitPicklists.ResolveAsync(dbContext, form.StormwaterJurisdictionID, SimpleVisitPicklists.CanonicalNamesIn(schema)),
        };
    }

    /// <summary>Every answer key any version of this form has used, so a new answer never takes over an old one's key.</summary>
    private static async Task<HashSet<string>> ListAnswerKeysAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitFormTypeID)
    {
        var keys = await dbContext.SimpleVisitFormResultAnswers.AsNoTracking()
            .Where(x => x.SimpleVisitForm.StormwaterJurisdictionID == stormwaterJurisdictionID && x.SimpleVisitForm.SimpleVisitFormTypeID == simpleVisitFormTypeID)
            .Select(x => x.AnswerKey).Distinct().ToListAsync();
        return keys.ToHashSet(StringComparer.OrdinalIgnoreCase);
    }

    /// <summary>The data type of every field any published version of this form has had, by canonical name.</summary>
    private static async Task<Dictionary<string, string>> ListPublishedFieldTypesAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitFormTypeID)
    {
        var publishedSchemas = await dbContext.SimpleVisitForms.AsNoTracking()
            .Where(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID && x.SimpleVisitFormTypeID == simpleVisitFormTypeID && x.PublishedDate != null)
            .OrderBy(x => x.VersionNumber).Select(x => x.CustomFieldSchema).ToListAsync();
        var fieldTypes = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var field in publishedSchemas.SelectMany(x => FieldsOf(DeserializeSchema(x))))
        {
            fieldTypes[field.CanonicalName] = field.DataType.Type;
        }
        return fieldTypes;
    }

    private static async Task<List<ErrorMessage>> ValidateCustomFieldsAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, string? customFieldSchemaJson, Dictionary<string, string> publishedFieldTypes)
    {
        var errors = new List<ErrorMessage>();
        Schema? schema;
        try
        {
            schema = DeserializeSchema(customFieldSchemaJson);
        }
        catch (Exception)
        {
            // Bad JSON, or a field type Schemoto doesn't know.
            errors.Add(new ErrorMessage("CustomFields", "The custom fields couldn't be read. Reload the form and try again."));
            return errors;
        }

        if (schema == null)
        {
            return errors;
        }

        if ((schema.RecordSetSchemata?.Count ?? 0) > 1 || (schema.RecordSetSchemata?.FirstOrDefault()?.GroupSchemata?.Count ?? 0) > 0)
        {
            errors.Add(new ErrorMessage("CustomFields", "Custom fields can't be put into sections."));
            return errors;
        }

        var fields = FieldsOf(schema);
        if (fields.Count == 0)
        {
            return errors;
        }

        if (fields.Any(x => x == null || x.DataType == null || string.IsNullOrWhiteSpace(x.Name) || string.IsNullOrWhiteSpace(x.CanonicalName)))
        {
            errors.Add(new ErrorMessage("CustomFields", "Every custom field needs a label and a type."));
            return errors;
        }

        foreach (var duplicateLabel in fields.GroupBy(x => x.Name.Trim(), StringComparer.OrdinalIgnoreCase).Where(x => x.Count() > 1).Select(x => x.Key))
        {
            errors.Add(new ErrorMessage("CustomFields", $"Two custom fields can't both be labelled \"{duplicateLabel}\"."));
        }

        var picklists = await SimpleVisitPicklists.ResolveAsync(dbContext, stormwaterJurisdictionID, SimpleVisitPicklists.CanonicalNamesIn(schema));
        foreach (var field in fields)
        {
            var label = field.Name.Trim();
            if (field.CanonicalName.Length > 100 || !CanonicalNamePattern().IsMatch(field.CanonicalName))
            {
                errors.Add(new ErrorMessage("CustomFields", $"The field \"{label}\" has a stored name that isn't lowercase letters, numbers and hyphens."));
            }

            if (!AllowedFieldTypes.Contains(field.DataType.Type))
            {
                errors.Add(new ErrorMessage("CustomFields", $"The field \"{label}\" has a type that Simple Visit Forms don't support."));
                continue;
            }

            if (field.VisibilityRule != null || !string.IsNullOrEmpty(field.GroupCanonicalName))
            {
                errors.Add(new ErrorMessage("CustomFields", $"The field \"{label}\" can't have a show/hide condition or a section."));
            }

            // A field keeps its stored name from one version to the next, and answers are stored
            // under it, so the same name can't come back as another kind of answer.
            if (publishedFieldTypes.TryGetValue(field.CanonicalName, out var publishedType) && publishedType != field.DataType.Type)
            {
                errors.Add(new ErrorMessage("CustomFields", $"The type of \"{label}\" can't change, because a published version of this form has the field. Remove it and add a new field instead."));
            }

            if (field.DataType is DomainReferenceType picklistField)
            {
                var picklist = picklists.SingleOrDefault(x => x.CanonicalName == picklistField.DomainCanonicalName);
                if (picklist == null)
                {
                    errors.Add(new ErrorMessage("CustomFields", $"The field \"{label}\" needs a picklist from this jurisdiction."));
                }
                else if (!picklist.Items.Any(x => x.IsActive))
                {
                    errors.Add(new ErrorMessage("CustomFields", $"The picklist \"{picklist.PicklistName}\", used by \"{label}\", has no active choices."));
                }

                if (picklistField.MaxCount != 1)
                {
                    errors.Add(new ErrorMessage("CustomFields", $"The picklist field \"{label}\" must allow exactly one choice."));
                }
            }
        }

        if (errors.Count > 0)
        {
            return errors;
        }

        // Schemoto's own checks, on the schema in the shape it will be stored in. They cover what
        // isn't repeated above, such as duplicate stored names and a decimal's precision and scale.
        var normalized = BuildSchema((int)SimpleVisitFormTypeEnum.SimpleAssessment, fields.Select(Normalize));
        foreach (var schemaError in normalized.ValidateSchemaErrors(SimpleVisitPicklists.BuildAdditionalProperties(picklists)))
        {
            errors.Add(new ErrorMessage("CustomFields", schemaError));
        }

        return errors;
    }

    /// <summary>A field as it is stored: trimmed label, and none of the parts Simple Visit Forms don't use.</summary>
    private static FieldSchema Normalize(FieldSchema field)
    {
        field.Name = field.Name.Trim();
        field.GroupCanonicalName = null;
        field.VisibilityRule = null;
        if (field.DataType is DomainReferenceType picklistField)
        {
            picklistField.Version = SimpleVisitPicklists.PicklistVersion;
        }
        return field;
    }

    private static bool HasSameContent(SimpleVisitForm draft, SimpleVisitForm published)
    {
        if (draft.ResultQuestionLabel != published.ResultQuestionLabel || draft.CustomFieldSchema != published.CustomFieldSchema)
        {
            return false;
        }

        static IEnumerable<string> AnswerLines(SimpleVisitForm form) => form.SimpleVisitFormResultAnswers.OrderBy(x => x.SortOrder).ThenBy(x => x.AnswerKey)
            .Select(x => $"{x.AnswerKey}|{x.AnswerLabel}|{x.SimpleVisitResultID}|{x.IsActive}");

        return AnswerLines(draft).SequenceEqual(AnswerLines(published));
    }

    private static int SortOrderFor(int index)
    {
        return (index + 1) * 10;
    }

    [GeneratedRegex("^[a-z0-9]+(-[a-z0-9]+)*$")]
    private static partial Regex CanonicalNamePattern();

    #endregion
}
