using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Neptune.EFModels.Schemoto;
using Neptune.Models.DataTransferObjects;
using Schemoto.Helpers;
using Schemoto.SchemaNamespace;
using Schemoto.SchemaNamespace.DataTypes;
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

    /// <summary>The error a save gets when the draft it was made from is no longer the form's draft.</summary>
    public const string DraftChangedErrorType = "DraftChanged";
    public const string DraftChangedMessage = "This form's draft was published, discarded or replaced since you opened it, so your changes were not saved.";

    /// <summary>The Schemoto data types a custom field may have: text, whole number, decimal number, date, yes/no, picklist.</summary>
    public static readonly IReadOnlyList<string> AllowedFieldTypes = ["String", "Integer", "Decimal", "Date", "Boolean", "DomainReference"];

    public const int MaxCustomFieldCount = 100;
    public const int MaxCustomFieldLabelLength = 200;
    public const int MaxResultAnswerCount = 50;

    /// <summary>
    /// Every decimal field is stored with these, whatever a request sends, so a published decimal
    /// field can't come back at another precision or scale.
    /// </summary>
    public const int DecimalFieldPrecision = 10;
    public const int DecimalFieldScale = 2;

    private const int LockNotGrantedErrorNumber = 51000;
    public const int DefaultLockTimeoutMilliseconds = 30000;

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
            PublishedFields = [],
        };
    }

    #endregion

    #region Saving and publishing, one at a time

    /// <summary>
    /// Runs <paramref name="work"/> while holding one jurisdiction's Simple Visit Forms lock, in a
    /// transaction. Every write to a jurisdiction's forms and picklists goes through here, so a
    /// check and the write that relies on it can't be separated by someone else's write: a save
    /// can't land on a version that was published a moment ago, and two saves can't both create
    /// the draft. Joins the caller's transaction when there is one (the tests' rollback).
    /// Throws <see cref="SimpleVisitFormsBusyException"/> when the lock isn't granted.
    /// </summary>
    public static async Task<T> RunLockedAsync<T>(NeptuneDbContext dbContext, int stormwaterJurisdictionID, Func<Task<T>> work, int lockTimeoutMilliseconds = DefaultLockTimeoutMilliseconds)
    {
        var outerTransaction = dbContext.Database.CurrentTransaction;
        await using var ownTransaction = outerTransaction == null ? await dbContext.Database.BeginTransactionAsync() : null;

        // sp_getapplock reports a lock it didn't grant (timed out, cancelled, chosen as a deadlock
        // victim) through its return value, not an error.
        var resource = $"SimpleVisitForms-{stormwaterJurisdictionID}";
        try
        {
            await dbContext.Database.ExecuteSqlInterpolatedAsync($"""
                DECLARE @lockResult int;
                EXEC @lockResult = sp_getapplock @Resource = {resource}, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = {lockTimeoutMilliseconds};
                IF @lockResult < 0 THROW 51000, 'The Simple Visit Forms lock was not granted.', 1;
                """);
        }
        catch (SqlException exception) when (exception.Number == LockNotGrantedErrorNumber)
        {
            throw new SimpleVisitFormsBusyException(exception);
        }

        var result = await work();
        if (ownTransaction != null)
        {
            // Disposing without a commit, when work throws, rolls back and releases the lock.
            await ownTransaction.CommitAsync();
        }
        return result;
    }

    /// <summary>
    /// Checks the draft and saves it, as one step. Nothing is saved when there are errors.
    /// <para>
    /// The save is refused when the form's draft is no longer the one the editor started from
    /// (<see cref="SimpleVisitFormUpsertDto.ExpectedDraftID"/>): it was published or discarded
    /// since, or someone else started one. Otherwise an editor left open across a publish would
    /// save into a brand-new draft with its out-of-date idea of which fields are published, and
    /// could drop a published field and add it back under a new stored name.
    /// </para>
    /// </summary>
    public static async Task<SimpleVisitFormSaveResult> SaveDraftAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitFormTypeID, SimpleVisitFormUpsertDto upsertDto, int callingPersonID)
    {
        return await RunLockedAsync(dbContext, stormwaterJurisdictionID, async () =>
        {
            var draftID = await dbContext.SimpleVisitForms.AsNoTracking()
                .Where(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID && x.SimpleVisitFormTypeID == simpleVisitFormTypeID && x.PublishedDate == null)
                .Select(x => (int?)x.SimpleVisitFormID).SingleOrDefaultAsync();
            if (draftID != upsertDto.ExpectedDraftID)
            {
                return new SimpleVisitFormSaveResult([new ErrorMessage(DraftChangedErrorType, DraftChangedMessage)], null);
            }

            var errors = await ValidateDraftAsync(dbContext, stormwaterJurisdictionID, simpleVisitFormTypeID, upsertDto);
            return errors.Count > 0
                ? new SimpleVisitFormSaveResult(errors, null)
                : new SimpleVisitFormSaveResult(errors, await UpsertDraftAsync(dbContext, stormwaterJurisdictionID, simpleVisitFormTypeID, upsertDto, callingPersonID));
        });
    }

    /// <summary>Checks the draft and publishes it, as one step, so what is published is what was checked.</summary>
    public static async Task<SimpleVisitFormSaveResult> PublishDraftAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitFormTypeID, int callingPersonID)
    {
        return await RunLockedAsync(dbContext, stormwaterJurisdictionID, async () =>
        {
            var errors = await ValidatePublishAsync(dbContext, stormwaterJurisdictionID, simpleVisitFormTypeID);
            return errors.Count > 0
                ? new SimpleVisitFormSaveResult(errors, null)
                : new SimpleVisitFormSaveResult(errors, await PublishAsync(dbContext, stormwaterJurisdictionID, simpleVisitFormTypeID, callingPersonID));
        });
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
            if (answers.Count > MaxResultAnswerCount)
            {
                errors.Add(new ErrorMessage("ResultAnswers", $"The Result question can have at most {MaxResultAnswerCount} answers."));
                return errors;
            }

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
            // has to be a key this form has already used, spelled as it is stored.
            var submittedKeys = answers.Where(x => !string.IsNullOrWhiteSpace(x.AnswerKey)).Select(x => x.AnswerKey!).ToList();
            var knownKeys = await ListAnswerKeysAsync(dbContext, stormwaterJurisdictionID, simpleVisitFormTypeID);
            if (submittedKeys.Count != submittedKeys.Distinct(StringComparer.OrdinalIgnoreCase).Count() || submittedKeys.Any(x => !knownKeys.TryGetValue(x, out var storedKey) || storedKey != x))
            {
                errors.Add(new ErrorMessage("ResultAnswers", "The Result answers sent don't match this form's answers. Reload the form and try again."));
            }
        }

        var publishedFields = await ListPublishedFieldsAsync(dbContext, stormwaterJurisdictionID, simpleVisitFormTypeID);
        errors.AddRange(await ValidateCustomFieldsAsync(dbContext, stormwaterJurisdictionID, upsertDto.CustomFieldSchemaJson, publishedFields));
        return errors;
    }

    /// <summary>
    /// Creates the draft, or overwrites it. A new draft is numbered one above the newest version.
    /// The API calls this through <see cref="SaveDraftAsync"/>, which checks first and holds the lock.
    /// </summary>
    internal static async Task<SimpleVisitFormDto> UpsertDraftAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitFormTypeID, SimpleVisitFormUpsertDto upsertDto, int callingPersonID)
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
        // A new answer also stays clear of Pass / Fail / Not Assessable's keys, which visits store
        // while a form has no active answers of its own.
        var takenKeys = await ListAnswerKeysAsync(dbContext, stormwaterJurisdictionID, simpleVisitFormTypeID);
        takenKeys.UnionWith(DefaultResultAnswers().Select(x => x.AnswerKey));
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

    /// <summary>
    /// Discards the draft under the jurisdiction's lock, so it can't be removed between another
    /// request's check and its write. Returns false when there was none.
    /// </summary>
    public static async Task<bool> DiscardDraftAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitFormTypeID)
    {
        return await RunLockedAsync(dbContext, stormwaterJurisdictionID, () => DeleteDraftAsync(dbContext, stormwaterJurisdictionID, simpleVisitFormTypeID));
    }

    /// <summary>
    /// Discards the draft. Returns false when there was none. Published versions are untouched.
    /// The API calls this through <see cref="DiscardDraftAsync"/>, which holds the lock.
    /// </summary>
    internal static async Task<bool> DeleteDraftAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitFormTypeID)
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
        var publishedFields = await ListPublishedFieldsAsync(dbContext, stormwaterJurisdictionID, simpleVisitFormTypeID);
        errors.AddRange(await ValidateCustomFieldsAsync(dbContext, stormwaterJurisdictionID, draft.CustomFieldSchema, publishedFields));

        foreach (var unmappedAnswer in draft.SimpleVisitFormResultAnswers.Where(x => x.SimpleVisitResultID == null).OrderBy(x => x.SortOrder))
        {
            errors.Add(new ErrorMessage("ResultAnswers", $"Map the Result answer \"{unmappedAnswer.AnswerLabel}\" to Pass, Fail or Not Assessable before publishing."));
        }

        // With answers set up but none active, inspectors would be offered Pass / Fail / Not
        // Assessable without anyone having chosen that.
        if (draft.SimpleVisitFormResultAnswers.Count > 0 && !draft.SimpleVisitFormResultAnswers.Any(x => x.IsActive))
        {
            errors.Add(new ErrorMessage("ResultAnswers", "Make at least one Result answer active before publishing, or remove them all to use Pass, Fail and Not Assessable."));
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
    /// Makes the draft the form Simple visits use, and records who published it and when. Earlier
    /// versions are kept as they are. The API calls this through <see cref="PublishDraftAsync"/>,
    /// which checks first and holds the lock.
    /// </summary>
    internal static async Task<SimpleVisitFormDto> PublishAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitFormTypeID, int callingPersonID)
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
            Picklists = await SimpleVisitPicklists.ResolveAsync(dbContext, form.StormwaterJurisdictionID, SimpleVisitPicklists.CanonicalNamesIn(schema), withUsage: true),
            PublishedFields = (await ListPublishedFieldsAsync(dbContext, form.StormwaterJurisdictionID, form.SimpleVisitFormTypeID)).Values.OrderBy(x => x.CanonicalName, StringComparer.Ordinal).ToList(),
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

    /// <summary>
    /// Every field any published version of this form has had, by stored name, as it was in the
    /// newest version that had it. Superseded versions count: a visit completed on one keeps its answers.
    /// </summary>
    private static async Task<Dictionary<string, SimpleVisitFormPublishedFieldDto>> ListPublishedFieldsAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitFormTypeID)
    {
        var publishedSchemas = await dbContext.SimpleVisitForms.AsNoTracking()
            .Where(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID && x.SimpleVisitFormTypeID == simpleVisitFormTypeID && x.PublishedDate != null)
            .OrderBy(x => x.VersionNumber).Select(x => x.CustomFieldSchema).ToListAsync();
        var publishedFields = new Dictionary<string, SimpleVisitFormPublishedFieldDto>(StringComparer.Ordinal);
        foreach (var field in publishedSchemas.SelectMany(x => FieldsOf(DeserializeSchema(x))))
        {
            publishedFields[field.CanonicalName] = new SimpleVisitFormPublishedFieldDto
            {
                CanonicalName = field.CanonicalName,
                Name = field.Name,
                DataTypeName = field.DataType.Type,
                PicklistCanonicalName = (field.DataType as DomainReferenceType)?.DomainCanonicalName,
            };
        }
        return publishedFields;
    }

    private static async Task<List<ErrorMessage>> ValidateCustomFieldsAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, string? customFieldSchemaJson, Dictionary<string, SimpleVisitFormPublishedFieldDto> publishedFields)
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

        if (fields.Count > MaxCustomFieldCount)
        {
            errors.Add(new ErrorMessage("CustomFields", $"A form can have at most {MaxCustomFieldCount} custom fields."));
            return errors;
        }

        if (fields.Any(x => x == null || x.DataType == null || string.IsNullOrWhiteSpace(x.Name) || string.IsNullOrWhiteSpace(x.CanonicalName)))
        {
            errors.Add(new ErrorMessage("CustomFields", "Every custom field needs a label and a type."));
            return errors;
        }

        if (fields.Any(x => x.Name.Trim().Length > MaxCustomFieldLabelLength))
        {
            errors.Add(new ErrorMessage("CustomFields", $"A custom field's label can be at most {MaxCustomFieldLabelLength} characters."));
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
            if (publishedFields.TryGetValue(field.CanonicalName, out var publishedField))
            {
                if (publishedField.DataTypeName != field.DataType.Type)
                {
                    errors.Add(new ErrorMessage("CustomFields", $"The type of \"{label}\" can't change, because a published version of this form has the field. Remove it and add a new field instead."));
                }
                else if (field.DataType is DomainReferenceType repointed && repointed.DomainCanonicalName != publishedField.PicklistCanonicalName)
                {
                    // Another list's choices under the same stored name would make old answers unreadable.
                    errors.Add(new ErrorMessage("CustomFields", $"The picklist of \"{label}\" can't change, because a published version of this form has the field. Remove it and add a new field instead."));
                }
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

    /// <summary>
    /// A field as it is stored, rebuilt from the few properties Simple Visit Forms use: label,
    /// stored name, type, required, and a picklist field's list. Anything else a request carries
    /// (defaults, limits, dependencies, show/hide rules) is left behind, so a form never holds a
    /// rule the editor can't show.
    /// </summary>
    private static FieldSchema Normalize(FieldSchema field)
    {
        var nullable = field.DataType.Nullable;
        BaseDataType dataType = field.DataType switch
        {
            // Required is Nullable alone; a picklist field's MinCount follows it, so the two can't disagree.
            DomainReferenceType x => new DomainReferenceType { Nullable = nullable, DomainCanonicalName = x.DomainCanonicalName, Version = SimpleVisitPicklists.PicklistVersion, MinCount = nullable ? null : 1, MaxCount = 1 },
            DecimalType => new DecimalType { Nullable = nullable, Precision = DecimalFieldPrecision, Scale = DecimalFieldScale },
            StringType => new StringType { Nullable = nullable },
            IntegerType => new IntegerType { Nullable = nullable },
            DateType => new DateType { Nullable = nullable },
            BooleanType => new BooleanType { Nullable = nullable },
            // Not reached: validation has already refused every other type.
            _ => field.DataType,
        };
        return new FieldSchema { Name = field.Name.Trim(), CanonicalName = field.CanonicalName, DataType = dataType };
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

/// <summary>The outcome of saving or publishing a draft: the form, or the reasons it was refused.</summary>
public record SimpleVisitFormSaveResult(List<ErrorMessage> Errors, SimpleVisitFormDto? Form);

/// <summary>
/// The jurisdiction's Simple Visit Forms lock wasn't granted, because another change held it for too
/// long or the wait was cut short. Nothing was written, and trying again is safe.
/// </summary>
public class SimpleVisitFormsBusyException(Exception innerException)
    : Exception("Someone else is changing this jurisdiction's Simple Visit Forms right now. Nothing was saved. Try again in a moment.", innerException);
