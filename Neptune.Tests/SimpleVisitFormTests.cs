using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Neptune.API.Controllers;
using Neptune.API.Services.Authorization;
using Neptune.EFModels.Entities;
using Neptune.EFModels.Schemoto;
using Neptune.Models.DataTransferObjects;
using Neptune.Tests.Helpers;
using Schemoto.SchemaNamespace;
using Schemoto.SchemaNamespace.DataTypes;
using Schemoto.SchemaNamespace.DataTypes.DerivedTypes;

namespace Neptune.Tests
{
    /// <summary>
    /// NPT-1147 — each jurisdiction's Simple Assessment and Simple Maintenance forms: the draft, the
    /// published versions, the Result answers, the custom fields and the picklists they use.
    /// Integration-style: hits a real DB inside a transaction that rolls back on cleanup.
    /// </summary>
    [TestClass]
    public class SimpleVisitFormTests
    {
        private const int Assessment = (int)SimpleVisitFormTypeEnum.SimpleAssessment;
        private const int Maintenance = (int)SimpleVisitFormTypeEnum.SimpleMaintenance;

        private NeptuneDbContext _dbContext = null!;
        private IDbContextTransaction _transaction = null!;
        private int _personID;
        private int _jurisdictionID;
        private int _otherJurisdictionID;

        private static NeptuneDbContext GetDbContext()
        {
            var optionsBuilder = new DbContextOptionsBuilder<NeptuneDbContext>();
            optionsBuilder.UseSqlServer(
                TestDatabase.ConnectionString,
                x =>
                {
                    x.CommandTimeout((int)TimeSpan.FromMinutes(3).TotalSeconds);
                    x.UseNetTopologySuite();
                });
            return new NeptuneDbContext(optionsBuilder.Options);
        }

        [TestInitialize]
        public void Setup()
        {
            _dbContext = GetDbContext();
            _transaction = _dbContext.Database.BeginTransaction();

            var jurisdictionIDs = _dbContext.StormwaterJurisdictions.AsNoTracking().OrderBy(x => x.StormwaterJurisdictionID).Select(x => x.StormwaterJurisdictionID).Take(2).ToList();
            if (jurisdictionIDs.Count < 2)
            {
                Assert.Inconclusive("These tests need two stormwater jurisdictions.");
            }
            _jurisdictionID = jurisdictionIDs[0];
            _otherJurisdictionID = jurisdictionIDs[1];
            _personID = _dbContext.People.AsNoTracking().OrderBy(x => x.PersonID).Select(x => x.PersonID).First();

            // Forms set up by hand in a local database would change what these tests expect.
            _dbContext.SimpleVisitForms.Where(x => jurisdictionIDs.Contains(x.StormwaterJurisdictionID)).ExecuteDelete();
            _dbContext.SimpleVisitPicklists.Where(x => jurisdictionIDs.Contains(x.StormwaterJurisdictionID)).ExecuteDelete();
        }

        [TestCleanup]
        public void Cleanup()
        {
            _transaction.Rollback();
            _transaction.Dispose();
            _dbContext.Dispose();
        }

        #region Helpers

        private static FieldSchema Field(string label, string canonicalName, BaseDataType dataType)
        {
            return new FieldSchema { Name = label, CanonicalName = canonicalName, DataType = dataType };
        }

        private static DomainReferenceType Picklist(string canonicalName, bool required = true)
        {
            return new DomainReferenceType { Nullable = !required, DomainCanonicalName = canonicalName, Version = 1, MinCount = required ? 1 : null, MaxCount = 1 };
        }

        private static string SchemaJson(params FieldSchema[] fields)
        {
            return SimpleVisitForms.SerializeSchema(SimpleVisitForms.BuildSchema(Assessment, fields));
        }

        private static SimpleVisitFormResultAnswerUpsertDto Answer(string label, SimpleVisitResultEnum? result, string? key = null, bool isActive = true)
        {
            return new SimpleVisitFormResultAnswerUpsertDto { AnswerKey = key, AnswerLabel = label, SimpleVisitResultID = (int?)result, IsActive = isActive };
        }

        private static SimpleVisitFormUpsertDto Upsert(string? schemaJson = null, string? resultQuestionLabel = null, params SimpleVisitFormResultAnswerUpsertDto[] answers)
        {
            return new SimpleVisitFormUpsertDto { CustomFieldSchemaJson = schemaJson, ResultQuestionLabel = resultQuestionLabel, ResultAnswers = answers.ToList() };
        }

        /// <summary>
        /// Saves a draft with the two steps the API runs under its lock (SimpleVisitForms.SaveDraftAsync):
        /// validate, then upsert. Fails the test on a validation error.
        /// </summary>
        private async Task<SimpleVisitFormDto> SaveDraftAsync(int jurisdictionID, int formTypeID, SimpleVisitFormUpsertDto upsertDto)
        {
            var errors = await SimpleVisitForms.ValidateDraftAsync(_dbContext, jurisdictionID, formTypeID, upsertDto);
            Assert.AreEqual(0, errors.Count, string.Join(" | ", errors.Select(x => x.Message)));
            var draft = await SimpleVisitForms.UpsertDraftAsync(_dbContext, jurisdictionID, formTypeID, upsertDto, _personID);
            _dbContext.ChangeTracker.Clear();
            return draft;
        }

        private async Task<SimpleVisitFormDto> PublishAsync(int jurisdictionID, int formTypeID)
        {
            var errors = await SimpleVisitForms.ValidatePublishAsync(_dbContext, jurisdictionID, formTypeID);
            Assert.AreEqual(0, errors.Count, string.Join(" | ", errors.Select(x => x.Message)));
            var published = await SimpleVisitForms.PublishAsync(_dbContext, jurisdictionID, formTypeID, _personID);
            _dbContext.ChangeTracker.Clear();
            return published;
        }

        private async Task<SimpleVisitPicklistDto> CreatePicklistAsync(int jurisdictionID, string name, params string[] itemNames)
        {
            var upsertDto = new SimpleVisitPicklistUpsertDto { PicklistName = name, Items = itemNames.Select(x => new SimpleVisitPicklistItemUpsertDto { ItemName = x }).ToList() };
            var errors = await SimpleVisitPicklists.ValidateUpsertAsync(_dbContext, jurisdictionID, null, upsertDto);
            Assert.AreEqual(0, errors.Count, string.Join(" | ", errors.Select(x => x.Message)));
            var picklist = await SimpleVisitPicklists.CreateAsync(_dbContext, jurisdictionID, upsertDto, _personID);
            _dbContext.ChangeTracker.Clear();
            return picklist;
        }

        private static SimpleVisitPicklistUpsertDto AsUpsert(SimpleVisitPicklistDto picklist)
        {
            return new SimpleVisitPicklistUpsertDto
            {
                PicklistName = picklist.PicklistName,
                Items = picklist.Items.Select(x => new SimpleVisitPicklistItemUpsertDto { SimpleVisitPicklistItemID = x.SimpleVisitPicklistItemID, ItemName = x.ItemName, IsActive = x.IsActive }).ToList(),
            };
        }

        #endregion

        #region Default form

        [TestMethod]
        public async Task Published_WithNothingPublished_IsTheDefaultAssessmentForm()
        {
            var form = await SimpleVisitForms.GetPublishedAsync(_dbContext, _jurisdictionID, Assessment);

            Assert.IsTrue(form.IsDefault);
            Assert.IsNull(form.SimpleVisitFormID);
            Assert.AreEqual(0, form.VersionNumber);
            Assert.AreEqual("Result", form.ResultQuestionLabel);
            CollectionAssert.AreEqual(new[] { "Result", "Notes", "Photos" }, form.BuiltInQuestions.Select(x => x.QuestionKey).ToList());
            Assert.AreEqual(0, form.ResultAnswers.Count);
            CollectionAssert.AreEqual(new[] { "Pass", "Fail", "Not Assessable" }, form.InspectorResultAnswers.Select(x => x.AnswerLabel).ToList());
            CollectionAssert.AreEqual(new[] { "pass", "fail", "not-assessable" }, form.InspectorResultAnswers.Select(x => x.AnswerKey).ToList());
            Assert.AreEqual(0, SimpleVisitForms.FieldsOf(SimpleVisitForms.DeserializeSchema(form.CustomFieldSchemaJson)).Count);
        }

        [TestMethod]
        public async Task Published_WithNothingPublished_IsTheDefaultMaintenanceForm()
        {
            var form = await SimpleVisitForms.GetPublishedAsync(_dbContext, _jurisdictionID, Maintenance);

            Assert.IsTrue(form.IsDefault);
            Assert.IsNull(form.ResultQuestionLabel);
            CollectionAssert.AreEqual(new[] { "MaintenanceType", "AdditionalNotes" }, form.BuiltInQuestions.Select(x => x.QuestionKey).ToList());
            Assert.AreEqual(0, form.InspectorResultAnswers.Count);
        }

        [TestMethod]
        public async Task Draft_WithNoneSaved_IsNull()
        {
            Assert.IsNull(await SimpleVisitForms.GetDraftAsync(_dbContext, _jurisdictionID, Assessment));
        }

        #endregion

        #region Draft

        [TestMethod]
        public async Task SaveDraft_CreatesVersionOne_AndDoesNotChangeWhatIsPublished()
        {
            var draft = await SaveDraftAsync(_jurisdictionID, Assessment, Upsert(SchemaJson(Field("Inspector Initials", "inspector-initials", new StringType { Nullable = true })), "Condition",
                Answer("Good", SimpleVisitResultEnum.Pass), Answer("Needs Work", null)));

            Assert.IsTrue(draft.IsDraft);
            Assert.AreEqual(1, draft.VersionNumber);
            Assert.AreEqual("Condition", draft.ResultQuestionLabel);
            Assert.AreEqual("Condition", draft.BuiltInQuestions.Single(x => x.QuestionKey == "Result").Label);
            CollectionAssert.AreEqual(new[] { "good", "needs-work" }, draft.ResultAnswers.Select(x => x.AnswerKey).ToList());
            Assert.IsNull(draft.ResultAnswers[1].SimpleVisitResultID, "A draft may hold an answer that isn't mapped yet.");

            var published = await SimpleVisitForms.GetPublishedAsync(_dbContext, _jurisdictionID, Assessment);
            Assert.IsTrue(published.IsDefault, "Saving a draft must not change the form visits use.");
        }

        [TestMethod]
        public async Task SaveDraft_Twice_OverwritesTheOneDraft_AndKeepsAnswerKeysWhenRenamed()
        {
            await SaveDraftAsync(_jurisdictionID, Assessment, Upsert(null, null, Answer("Good", SimpleVisitResultEnum.Pass), Answer("Bad", SimpleVisitResultEnum.Fail)));
            var draft = await SaveDraftAsync(_jurisdictionID, Assessment, Upsert(null, null,
                Answer("Poor", SimpleVisitResultEnum.Fail, key: "bad"), Answer("Good", SimpleVisitResultEnum.Pass, key: "good"), Answer("Could Not Reach", SimpleVisitResultEnum.NotAssessable)));

            Assert.AreEqual(1, draft.VersionNumber);
            Assert.AreEqual(1, _dbContext.SimpleVisitForms.Count(x => x.StormwaterJurisdictionID == _jurisdictionID && x.SimpleVisitFormTypeID == Assessment));
            CollectionAssert.AreEqual(new[] { "bad", "good", "could-not-reach" }, draft.ResultAnswers.Select(x => x.AnswerKey).ToList(), "Order follows the list sent; a renamed answer keeps its key.");
            Assert.AreEqual("Poor", draft.ResultAnswers[0].AnswerLabel);
        }

        [TestMethod]
        public async Task SaveDraft_StoresInactiveAnswersAsInactive()
        {
            // Read the rows themselves: false must be stored as false, not replaced by a column default.
            var draft = await SaveDraftAsync(_jurisdictionID, Assessment, Upsert(null, null, Answer("Good", SimpleVisitResultEnum.Pass), Answer("Retired", SimpleVisitResultEnum.Fail, isActive: false)));

            var rows = _dbContext.SimpleVisitFormResultAnswers.AsNoTracking().Where(x => x.SimpleVisitFormID == draft.SimpleVisitFormID).OrderBy(x => x.SortOrder).ToList();
            Assert.IsTrue(rows[0].IsActive);
            Assert.IsFalse(rows[1].IsActive);
            CollectionAssert.AreEqual(new[] { "Good" }, draft.InspectorResultAnswers.Select(x => x.AnswerLabel).ToList(), "Inspectors are offered active answers only.");
        }

        [TestMethod]
        public async Task SaveDraft_NormalizesTheSchemaToItsStoredShape()
        {
            // Whatever names the client sends, the stored schema carries the fixed ones answers will be stored under.
            var sent = new Schema
            {
                Name = "Anything",
                CanonicalName = "anything",
                RecordSetSchemata = [new RecordSetSchema { Name = "Whatever", CanonicalName = "whatever", MinCount = 0, MaxCount = null, FieldSchemata = [Field("  Depth  ", "depth", new IntegerType { Nullable = false })] }],
            };
            var draft = await SaveDraftAsync(_jurisdictionID, Maintenance, Upsert(SimpleVisitForms.SerializeSchema(sent)));

            var stored = SimpleVisitForms.DeserializeSchema(draft.CustomFieldSchemaJson)!;
            Assert.AreEqual(SimpleVisitForms.SimpleMaintenanceSchemaCanonicalName, stored.CanonicalName);
            var recordSet = stored.RecordSetSchemata.Single();
            Assert.AreEqual(SimpleVisitForms.CustomFieldRecordSetCanonicalName, recordSet.CanonicalName);
            Assert.AreEqual(1, recordSet.MinCount);
            Assert.AreEqual(1, recordSet.MaxCount);
            Assert.AreEqual("Depth", recordSet.FieldSchemata.Single().Name);
        }

        [TestMethod]
        public async Task SaveDraft_AcceptsEveryAllowedFieldType()
        {
            var picklist = await CreatePicklistAsync(_jurisdictionID, "Activities", "Sweep", "Vacuum", "Replace Media");
            var draft = await SaveDraftAsync(_jurisdictionID, Maintenance, Upsert(SchemaJson(
                Field("Crew", "crew", new StringType { Nullable = true }),
                Field("Bags Removed", "bags-removed", new IntegerType { Nullable = true }),
                Field("Cubic Yards", "cubic-yards", new DecimalType { Nullable = true, Precision = 10, Scale = 2 }),
                Field("Next Service", "next-service", new DateType { Nullable = true }),
                Field("Access Blocked", "access-blocked", new BooleanType { Nullable = false }),
                Field("Activity", "activity", Picklist(picklist.CanonicalName)))));

            var fields = SimpleVisitForms.FieldsOf(SimpleVisitForms.DeserializeSchema(draft.CustomFieldSchemaJson));
            CollectionAssert.AreEqual(SimpleVisitForms.AllowedFieldTypes.ToList(), fields.Select(x => x.DataType.Type).ToList());
            Assert.AreEqual("Activities", draft.Picklists.Single().PicklistName, "The form carries the picklists its fields use.");
        }

        [TestMethod]
        public async Task DeleteDraft_RemovesTheDraftAndItsAnswers_AndLeavesPublishedVersions()
        {
            await SaveDraftAsync(_jurisdictionID, Assessment, Upsert(null, null, Answer("Good", SimpleVisitResultEnum.Pass)));
            await PublishAsync(_jurisdictionID, Assessment);
            await SaveDraftAsync(_jurisdictionID, Assessment, Upsert(null, null, Answer("Good", SimpleVisitResultEnum.Pass, key: "good"), Answer("Bad", SimpleVisitResultEnum.Fail)));

            Assert.IsTrue(await SimpleVisitForms.DeleteDraftAsync(_dbContext, _jurisdictionID, Assessment));
            Assert.IsFalse(await SimpleVisitForms.DeleteDraftAsync(_dbContext, _jurisdictionID, Assessment), "There is no second draft to discard.");

            Assert.IsNull(await SimpleVisitForms.GetDraftAsync(_dbContext, _jurisdictionID, Assessment));
            var published = await SimpleVisitForms.GetPublishedAsync(_dbContext, _jurisdictionID, Assessment);
            Assert.AreEqual(1, published.VersionNumber);
            Assert.AreEqual(1, published.ResultAnswers.Count);
        }

        #endregion

        #region Draft validation

        [TestMethod]
        public async Task ValidateDraft_RefusesDuplicateAndBlankAnswerLabels()
        {
            var duplicate = await SimpleVisitForms.ValidateDraftAsync(_dbContext, _jurisdictionID, Assessment, Upsert(null, null, Answer("Good", SimpleVisitResultEnum.Pass), Answer(" good ", SimpleVisitResultEnum.Fail)));
            Assert.IsTrue(duplicate.Any(x => x.Type == "ResultAnswers" && x.Message.Contains("can't both be labelled")));

            var blank = await SimpleVisitForms.ValidateDraftAsync(_dbContext, _jurisdictionID, Assessment, Upsert(null, null, Answer("  ", SimpleVisitResultEnum.Pass)));
            Assert.IsTrue(blank.Any(x => x.Type == "ResultAnswers"));
        }

        [TestMethod]
        public async Task ValidateDraft_RefusesAnAnswerKeyThisFormHasNeverUsed()
        {
            // A key is what a visit stores, so a caller can't invent one or borrow another jurisdiction's.
            await SaveDraftAsync(_otherJurisdictionID, Assessment, Upsert(null, null, Answer("Good", SimpleVisitResultEnum.Pass)));

            var errors = await SimpleVisitForms.ValidateDraftAsync(_dbContext, _jurisdictionID, Assessment, Upsert(null, null, Answer("Good", SimpleVisitResultEnum.Pass, key: "good")));

            Assert.IsTrue(errors.Any(x => x.Type == "ResultAnswers"));
        }

        [TestMethod]
        public async Task ValidateDraft_RefusesAMappingThatIsNotACountywideResult()
        {
            var upsertDto = Upsert(null, null, Answer("Good", SimpleVisitResultEnum.Pass));
            upsertDto.ResultAnswers[0].SimpleVisitResultID = 99;

            var errors = await SimpleVisitForms.ValidateDraftAsync(_dbContext, _jurisdictionID, Assessment, upsertDto);

            Assert.IsTrue(errors.Any(x => x.Type == "ResultAnswers"));
        }

        [TestMethod]
        public async Task ValidateDraft_RefusesResultAnswersOnAMaintenanceForm()
        {
            var errors = await SimpleVisitForms.ValidateDraftAsync(_dbContext, _jurisdictionID, Maintenance, Upsert(null, null, Answer("Good", SimpleVisitResultEnum.Pass)));

            Assert.IsTrue(errors.Any(x => x.Type == "ResultAnswers"));
        }

        [TestMethod]
        public async Task ValidateDraft_RefusesBadCustomFields()
        {
            async Task AssertRefusedAsync(string? schemaJson, string because)
            {
                var errors = await SimpleVisitForms.ValidateDraftAsync(_dbContext, _jurisdictionID, Maintenance, Upsert(schemaJson));
                Assert.IsTrue(errors.Any(x => x.Type == "CustomFields"), because);
            }

            await AssertRefusedAsync("{ not json", "unreadable JSON");
            await AssertRefusedAsync(SchemaJson(Field("Crew", "crew", new StringType { Nullable = true }), Field("crew", "crew-2", new StringType { Nullable = true })), "two fields with the same label");
            await AssertRefusedAsync(SchemaJson(Field("Crew", "crew", new StringType { Nullable = true }), Field("Team", "crew", new StringType { Nullable = true })), "two fields with the same stored name");
            await AssertRefusedAsync(SchemaJson(Field("Crew", "Crew Name", new StringType { Nullable = true })), "a stored name that isn't a slug");
            await AssertRefusedAsync(SchemaJson(Field("When", "when", new DateTimeType { Nullable = true })), "a field type Simple Visit Forms don't offer");
            await AssertRefusedAsync(SchemaJson(Field("Activity", "activity", Picklist("no-such-list"))), "a picklist that doesn't exist");

            var otherJurisdictionPicklist = await CreatePicklistAsync(_otherJurisdictionID, "Activities", "Sweep");
            await AssertRefusedAsync(SchemaJson(Field("Activity", "activity", Picklist(otherJurisdictionPicklist.CanonicalName))), "another jurisdiction's picklist");

            var picklist = await CreatePicklistAsync(_jurisdictionID, "Activities", "Sweep", "Vacuum");
            var multiSelect = Picklist(picklist.CanonicalName);
            multiSelect.MaxCount = null;
            await AssertRefusedAsync(SchemaJson(Field("Activity", "activity", multiSelect)), "a picklist field that allows several choices");
        }

        [TestMethod]
        public async Task ValidateDraft_RefusesChangingThePublishedTypeOfAField()
        {
            await SaveDraftAsync(_jurisdictionID, Maintenance, Upsert(SchemaJson(Field("Bags Removed", "bags-removed", new IntegerType { Nullable = true }))));
            await PublishAsync(_jurisdictionID, Maintenance);

            var errors = await SimpleVisitForms.ValidateDraftAsync(_dbContext, _jurisdictionID, Maintenance, Upsert(SchemaJson(Field("Bags Removed", "bags-removed", new StringType { Nullable = true }))));
            Assert.IsTrue(errors.Any(x => x.Type == "CustomFields" && x.Message.Contains("can't change")));

            var relabelled = await SimpleVisitForms.ValidateDraftAsync(_dbContext, _jurisdictionID, Maintenance, Upsert(SchemaJson(Field("Bags Taken Away", "bags-removed", new IntegerType { Nullable = false }))));
            Assert.AreEqual(0, relabelled.Count, "A new label, or required in place of optional, is fine.");
        }

        #endregion

        #region Publish

        [TestMethod]
        public async Task Publish_RecordsWhoAndWhen_AndBecomesTheFormVisitsUse()
        {
            await SaveDraftAsync(_jurisdictionID, Assessment, Upsert(null, "Condition", Answer("Good", SimpleVisitResultEnum.Pass), Answer("Bad", SimpleVisitResultEnum.Fail)));
            var before = DateTime.UtcNow.AddSeconds(-5);

            var published = await PublishAsync(_jurisdictionID, Assessment);

            Assert.IsFalse(published.IsDraft);
            Assert.AreEqual(1, published.VersionNumber);
            Assert.IsNotNull(published.PublishedDate);
            Assert.IsTrue(published.PublishedDate >= before);
            var row = _dbContext.SimpleVisitForms.AsNoTracking().Single(x => x.SimpleVisitFormID == published.SimpleVisitFormID);
            Assert.AreEqual(_personID, row.PublishedPersonID);
            Assert.IsFalse(string.IsNullOrWhiteSpace(published.PublishedPersonName));

            Assert.IsNull(await SimpleVisitForms.GetDraftAsync(_dbContext, _jurisdictionID, Assessment), "The draft became the published version.");
            var inUse = await SimpleVisitForms.GetPublishedAsync(_dbContext, _jurisdictionID, Assessment);
            Assert.AreEqual(published.SimpleVisitFormID, inUse.SimpleVisitFormID);
            CollectionAssert.AreEqual(new[] { "Good", "Bad" }, inUse.InspectorResultAnswers.Select(x => x.AnswerLabel).ToList());
        }

        [TestMethod]
        public async Task Publish_ASecondTime_MakesVersionTwo_AndLeavesVersionOneUnchanged()
        {
            await SaveDraftAsync(_jurisdictionID, Assessment, Upsert(SchemaJson(Field("Crew", "crew", new StringType { Nullable = true })), null, Answer("Good", SimpleVisitResultEnum.Pass)));
            var versionOne = await PublishAsync(_jurisdictionID, Assessment);

            // Editing the next draft must not reach the published version.
            await SaveDraftAsync(_jurisdictionID, Assessment, Upsert(SchemaJson(Field("Crew Lead", "crew", new StringType { Nullable = true }), Field("Depth", "depth", new IntegerType { Nullable = true })), "Condition",
                Answer("Fine", SimpleVisitResultEnum.Pass, key: "good"), Answer("Bad", SimpleVisitResultEnum.Fail)));
            var stillVersionOne = await SimpleVisitForms.GetPublishedAsync(_dbContext, _jurisdictionID, Assessment);
            Assert.AreEqual(versionOne.SimpleVisitFormID, stillVersionOne.SimpleVisitFormID);
            Assert.AreEqual(versionOne.CustomFieldSchemaJson, stillVersionOne.CustomFieldSchemaJson);
            Assert.AreEqual("Good", stillVersionOne.ResultAnswers.Single().AnswerLabel);

            var versionTwo = await PublishAsync(_jurisdictionID, Assessment);
            Assert.AreEqual(2, versionTwo.VersionNumber);

            var versionOneAgain = await SimpleVisitForms.GetByIDAsync(_dbContext, _jurisdictionID, Assessment, versionOne.SimpleVisitFormID!.Value);
            Assert.AreEqual(versionOne.CustomFieldSchemaJson, versionOneAgain!.CustomFieldSchemaJson);
            Assert.AreEqual("Result", versionOneAgain.ResultQuestionLabel);
            Assert.AreEqual("Good", versionOneAgain.ResultAnswers.Single().AnswerLabel);

            var versions = await SimpleVisitForms.ListVersionsAsync(_dbContext, _jurisdictionID, Assessment);
            CollectionAssert.AreEqual(new[] { 2, 1 }, versions.Select(x => x.VersionNumber).ToList());
            Assert.IsTrue(versions.All(x => !x.IsDraft && x.PublishedPersonName != null));
        }

        [TestMethod]
        public async Task ValidatePublish_RefusesAnUnmappedAnswer_ANoDraft_AndAnUnchangedDraft()
        {
            var noDraft = await SimpleVisitForms.ValidatePublishAsync(_dbContext, _jurisdictionID, Assessment);
            Assert.IsTrue(noDraft.Any(x => x.Type == "Draft"));

            await SaveDraftAsync(_jurisdictionID, Assessment, Upsert(null, null, Answer("Good", SimpleVisitResultEnum.Pass), Answer("Needs Work", null)));
            var unmapped = await SimpleVisitForms.ValidatePublishAsync(_dbContext, _jurisdictionID, Assessment);
            Assert.IsTrue(unmapped.Any(x => x.Type == "ResultAnswers" && x.Message.Contains("Needs Work")));

            await SaveDraftAsync(_jurisdictionID, Assessment, Upsert(null, null, Answer("Good", SimpleVisitResultEnum.Pass, key: "good"), Answer("Needs Work", SimpleVisitResultEnum.Fail, key: "needs-work")));
            await PublishAsync(_jurisdictionID, Assessment);

            await SaveDraftAsync(_jurisdictionID, Assessment, Upsert(null, null, Answer("Good", SimpleVisitResultEnum.Pass, key: "good"), Answer("Needs Work", SimpleVisitResultEnum.Fail, key: "needs-work")));
            var unchanged = await SimpleVisitForms.ValidatePublishAsync(_dbContext, _jurisdictionID, Assessment);
            Assert.IsTrue(unchanged.Any(x => x.Type == "Draft" && x.Message.Contains("nothing to publish")));
        }

        [TestMethod]
        public async Task Publish_WithNoAnswersSetUp_OffersPassFailNotAssessable()
        {
            await SaveDraftAsync(_jurisdictionID, Assessment, Upsert(SchemaJson(Field("Crew", "crew", new StringType { Nullable = true }))));
            var published = await PublishAsync(_jurisdictionID, Assessment);

            Assert.AreEqual(0, published.ResultAnswers.Count);
            CollectionAssert.AreEqual(new[] { "Pass", "Fail", "Not Assessable" }, published.InspectorResultAnswers.Select(x => x.AnswerLabel).ToList());
        }

        [TestMethod]
        public async Task FormsOfOneJurisdictionOrType_DoNotShowForAnother()
        {
            await SaveDraftAsync(_jurisdictionID, Assessment, Upsert(null, "Condition", Answer("Visible / No Apparent Problems", SimpleVisitResultEnum.Pass), Answer("BMP Failure", SimpleVisitResultEnum.Fail)));
            var published = await PublishAsync(_jurisdictionID, Assessment);

            Assert.IsTrue((await SimpleVisitForms.GetPublishedAsync(_dbContext, _otherJurisdictionID, Assessment)).IsDefault);
            Assert.IsTrue((await SimpleVisitForms.GetPublishedAsync(_dbContext, _jurisdictionID, Maintenance)).IsDefault);
            Assert.IsNull(await SimpleVisitForms.GetByIDAsync(_dbContext, _otherJurisdictionID, Assessment, published.SimpleVisitFormID!.Value), "A version can't be read through another jurisdiction's route.");
            Assert.IsNull(await SimpleVisitForms.GetByIDAsync(_dbContext, _jurisdictionID, Maintenance, published.SimpleVisitFormID!.Value));
            Assert.AreEqual(0, (await SimpleVisitForms.ListVersionsAsync(_dbContext, _otherJurisdictionID, Assessment)).Count);
        }

        #endregion

        #region Picklists

        [TestMethod]
        public async Task Picklist_Create_GivesTheListAndItsChoicesStoredNames()
        {
            var picklist = await CreatePicklistAsync(_jurisdictionID, "Maintenance Activities", "Sweep", "Vacuum / Jet", "Replace Media");

            Assert.AreEqual("maintenance-activities", picklist.CanonicalName);
            CollectionAssert.AreEqual(new[] { "sweep", "vacuum-jet", "replace-media" }, picklist.Items.Select(x => x.CanonicalName).ToList());
            Assert.IsTrue(picklist.Items.All(x => x.IsActive));
            Assert.IsFalse(picklist.IsInUse);

            Assert.AreEqual(1, (await SimpleVisitPicklists.ListAsync(_dbContext, _jurisdictionID)).Count);
            Assert.AreEqual(0, (await SimpleVisitPicklists.ListAsync(_dbContext, _otherJurisdictionID)).Count, "A picklist belongs to one jurisdiction.");
            Assert.IsNull(await SimpleVisitPicklists.GetAsync(_dbContext, _otherJurisdictionID, picklist.SimpleVisitPicklistID));
            Assert.IsFalse(await SimpleVisitPicklists.IsInJurisdictionAsync(_dbContext, _otherJurisdictionID, picklist.SimpleVisitPicklistID));
        }

        [TestMethod]
        public async Task Picklist_Update_RenamesReordersAndDeactivates_WithoutChangingStoredNames()
        {
            var picklist = await CreatePicklistAsync(_jurisdictionID, "Activities", "Sweep", "Vacuum");
            var upsertDto = AsUpsert(picklist);
            upsertDto.PicklistName = "Maintenance Activities";
            upsertDto.Items[0].ItemName = "Hand Sweep";
            upsertDto.Items[1].IsActive = false;
            upsertDto.Items.Reverse();
            upsertDto.Items.Add(new SimpleVisitPicklistItemUpsertDto { ItemName = "Sweep" });

            var errors = await SimpleVisitPicklists.ValidateUpsertAsync(_dbContext, _jurisdictionID, picklist.SimpleVisitPicklistID, upsertDto);
            Assert.AreEqual(0, errors.Count, string.Join(" | ", errors.Select(x => x.Message)));
            var updated = await SimpleVisitPicklists.UpdateAsync(_dbContext, _jurisdictionID, picklist.SimpleVisitPicklistID, upsertDto, _personID);

            Assert.AreEqual("activities", updated.CanonicalName, "Renaming a list doesn't change the name forms refer to it by.");
            CollectionAssert.AreEqual(new[] { "Vacuum", "Hand Sweep", "Sweep" }, updated.Items.Select(x => x.ItemName).ToList());
            CollectionAssert.AreEqual(new[] { "vacuum", "sweep", "sweep-2" }, updated.Items.Select(x => x.CanonicalName).ToList(), "A new choice never takes an existing choice's stored name.");
            Assert.IsFalse(updated.Items[0].IsActive);
        }

        [TestMethod]
        public async Task Picklist_Validate_RefusesDuplicatesAndAListWithNoActiveChoice()
        {
            await CreatePicklistAsync(_jurisdictionID, "Activities", "Sweep");

            var sameName = await SimpleVisitPicklists.ValidateUpsertAsync(_dbContext, _jurisdictionID, null,
                new SimpleVisitPicklistUpsertDto { PicklistName = " activities ", Items = [new SimpleVisitPicklistItemUpsertDto { ItemName = "A" }] });
            Assert.IsTrue(sameName.Any(x => x.Type == "PicklistName"));

            var otherJurisdiction = await SimpleVisitPicklists.ValidateUpsertAsync(_dbContext, _otherJurisdictionID, null,
                new SimpleVisitPicklistUpsertDto { PicklistName = "Activities", Items = [new SimpleVisitPicklistItemUpsertDto { ItemName = "A" }] });
            Assert.AreEqual(0, otherJurisdiction.Count, "Two jurisdictions can each have a list with the same name.");

            var duplicateChoice = await SimpleVisitPicklists.ValidateUpsertAsync(_dbContext, _jurisdictionID, null,
                new SimpleVisitPicklistUpsertDto { PicklistName = "Other", Items = [new SimpleVisitPicklistItemUpsertDto { ItemName = "A" }, new SimpleVisitPicklistItemUpsertDto { ItemName = "a" }] });
            Assert.IsTrue(duplicateChoice.Any(x => x.Type == "Items"));

            var noneActive = await SimpleVisitPicklists.ValidateUpsertAsync(_dbContext, _jurisdictionID, null,
                new SimpleVisitPicklistUpsertDto { PicklistName = "Other", Items = [new SimpleVisitPicklistItemUpsertDto { ItemName = "A", IsActive = false }] });
            Assert.IsTrue(noneActive.Any(x => x.Type == "Items"));
        }

        [TestMethod]
        public async Task Picklist_UsedByAPublishedForm_CanNotLoseAChoiceOrBeDeleted()
        {
            var picklist = await CreatePicklistAsync(_jurisdictionID, "Activities", "Sweep", "Vacuum");
            await SaveDraftAsync(_jurisdictionID, Maintenance, Upsert(SchemaJson(Field("Activity", "activity", Picklist(picklist.CanonicalName)))));

            var whileDraft = await SimpleVisitPicklists.GetAsync(_dbContext, _jurisdictionID, picklist.SimpleVisitPicklistID);
            Assert.IsTrue(whileDraft!.IsInUse);
            Assert.IsFalse(whileDraft.IsUsedByPublishedForm);
            Assert.IsTrue((await SimpleVisitPicklists.ValidateDeleteAsync(_dbContext, _jurisdictionID, picklist.SimpleVisitPicklistID)).Count > 0, "A draft's field still points at the list.");

            await PublishAsync(_jurisdictionID, Maintenance);

            var removeOne = AsUpsert(picklist);
            removeOne.Items.RemoveAt(1);
            var removeErrors = await SimpleVisitPicklists.ValidateUpsertAsync(_dbContext, _jurisdictionID, picklist.SimpleVisitPicklistID, removeOne);
            Assert.IsTrue(removeErrors.Any(x => x.Type == "Items" && x.Message.Contains("inactive")));

            var deactivateOne = AsUpsert(picklist);
            deactivateOne.Items[1].IsActive = false;
            Assert.AreEqual(0, (await SimpleVisitPicklists.ValidateUpsertAsync(_dbContext, _jurisdictionID, picklist.SimpleVisitPicklistID, deactivateOne)).Count, "Making a choice inactive is always allowed.");

            var deleteErrors = await SimpleVisitPicklists.ValidateDeleteAsync(_dbContext, _jurisdictionID, picklist.SimpleVisitPicklistID);
            Assert.IsTrue(deleteErrors.Any(x => x.Message.Contains("published form")));
        }

        [TestMethod]
        public async Task Picklist_NotUsed_CanBeDeleted()
        {
            var picklist = await CreatePicklistAsync(_jurisdictionID, "Activities", "Sweep");

            Assert.AreEqual(0, (await SimpleVisitPicklists.ValidateDeleteAsync(_dbContext, _jurisdictionID, picklist.SimpleVisitPicklistID)).Count);
            await SimpleVisitPicklists.DeleteAsync(_dbContext, _jurisdictionID, picklist.SimpleVisitPicklistID);

            Assert.IsNull(await SimpleVisitPicklists.GetAsync(_dbContext, _jurisdictionID, picklist.SimpleVisitPicklistID));
            Assert.AreEqual(0, _dbContext.SimpleVisitPicklistItems.Count(x => x.SimpleVisitPicklistID == picklist.SimpleVisitPicklistID));
        }

        [TestMethod]
        public async Task ValidatePublish_RefusesAFieldWhosePicklistHasNoActiveChoiceLeft()
        {
            // The draft was valid when it was saved; the list changed afterwards.
            var picklist = await CreatePicklistAsync(_jurisdictionID, "Activities", "Sweep");
            await SaveDraftAsync(_jurisdictionID, Maintenance, Upsert(SchemaJson(Field("Activity", "activity", Picklist(picklist.CanonicalName)))));
            await _dbContext.SimpleVisitPicklistItems.Where(x => x.SimpleVisitPicklistID == picklist.SimpleVisitPicklistID).ExecuteUpdateAsync(x => x.SetProperty(y => y.IsActive, false));

            var errors = await SimpleVisitForms.ValidatePublishAsync(_dbContext, _jurisdictionID, Maintenance);

            Assert.IsTrue(errors.Any(x => x.Type == "CustomFields"));
        }

        #endregion

        #region Schemoto contract

        [TestMethod]
        public void DateType_SurvivesARoundTripThroughJson()
        {
            // Fails if the type stops being registered, or a package bump changes the discriminator.
            var json = SchemaJson(Field("Next Service", "next-service", new DateType { Nullable = true, MinValue = new DateOnly(2026, 1, 1) }));

            var field = SimpleVisitForms.FieldsOf(SimpleVisitForms.DeserializeSchema(json)).Single();

            Assert.IsInstanceOfType<DateType>(field.DataType);
            Assert.AreEqual(new DateOnly(2026, 1, 1), ((DateType)field.DataType).MinValue);
            StringAssert.Contains(json, "\"Type\":\"Date\"");
        }

        [TestMethod]
        public void AllowedFieldTypes_MatchSchemotoTypeNames()
        {
            // AllowedFieldTypes is a list of strings; this ties each to the Schemoto type it stands for.
            var typeNames = new BaseDataType[] { new StringType(), new IntegerType(), new DecimalType(), new DateType(), new BooleanType(), new DomainReferenceType() }.Select(x => x.Type).ToList();

            CollectionAssert.AreEqual(SimpleVisitForms.AllowedFieldTypes.ToList(), typeNames);
        }

        #endregion

        #region Review fixes: one step under the lock, and the rules that protect stored answers

        [TestMethod]
        public async Task SaveDraftAndPublishDraft_CheckAndWriteInOneStep()
        {
            var refused = await SimpleVisitForms.SaveDraftAsync(_dbContext, _jurisdictionID, Assessment, Upsert(null, null, Answer("Good", SimpleVisitResultEnum.Pass), Answer("good", SimpleVisitResultEnum.Fail)), _personID);
            Assert.IsNull(refused.Form);
            Assert.IsTrue(refused.Errors.Count > 0);
            Assert.IsNull(await SimpleVisitForms.GetDraftAsync(_dbContext, _jurisdictionID, Assessment), "A refused save writes nothing.");

            var saved = await SimpleVisitForms.SaveDraftAsync(_dbContext, _jurisdictionID, Assessment, Upsert(null, null, Answer("Good", SimpleVisitResultEnum.Pass), Answer("Needs Work", null)), _personID);
            _dbContext.ChangeTracker.Clear();
            Assert.AreEqual(0, saved.Errors.Count);
            Assert.IsTrue(saved.Form!.IsDraft);

            var notPublished = await SimpleVisitForms.PublishDraftAsync(_dbContext, _jurisdictionID, Assessment, _personID);
            Assert.IsNull(notPublished.Form, "An unmapped answer blocks publishing.");
            Assert.IsTrue((await SimpleVisitForms.GetPublishedAsync(_dbContext, _jurisdictionID, Assessment)).IsDefault);

            var answers = saved.Form.ResultAnswers.Select(x => Answer(x.AnswerLabel, SimpleVisitResultEnum.Fail, x.AnswerKey)).ToArray();
            var mapped = Upsert(null, null, answers);
            mapped.ExpectedDraftID = saved.Form.SimpleVisitFormID;
            Assert.AreEqual(0, (await SimpleVisitForms.SaveDraftAsync(_dbContext, _jurisdictionID, Assessment, mapped, _personID)).Errors.Count);
            _dbContext.ChangeTracker.Clear();
            var published = await SimpleVisitForms.PublishDraftAsync(_dbContext, _jurisdictionID, Assessment, _personID);
            _dbContext.ChangeTracker.Clear();
            Assert.AreEqual(0, published.Errors.Count);
            Assert.IsFalse(published.Form!.IsDraft);

            var nothingLeft = await SimpleVisitForms.PublishDraftAsync(_dbContext, _jurisdictionID, Assessment, _personID);
            Assert.IsNull(nothingLeft.Form, "A second publish, as from a double click, finds no draft and is refused instead of failing.");
        }

        [TestMethod]
        public async Task ValidateDraft_RefusesPointingAPublishedPicklistFieldAtAnotherPicklist()
        {
            var activities = await CreatePicklistAsync(_jurisdictionID, "Activities", "Sweep", "Vacuum");
            var crews = await CreatePicklistAsync(_jurisdictionID, "Crews", "North", "South");
            await SaveDraftAsync(_jurisdictionID, Maintenance, Upsert(SchemaJson(Field("Activity", "activity", Picklist(activities.CanonicalName)))));
            await PublishAsync(_jurisdictionID, Maintenance);

            var errors = await SimpleVisitForms.ValidateDraftAsync(_dbContext, _jurisdictionID, Maintenance, Upsert(SchemaJson(Field("Activity", "activity", Picklist(crews.CanonicalName)))));
            Assert.IsTrue(errors.Any(x => x.Type == "CustomFields" && x.Message.Contains("picklist of")));

            var optional = await SimpleVisitForms.ValidateDraftAsync(_dbContext, _jurisdictionID, Maintenance, Upsert(SchemaJson(Field("Activity Done", "activity", Picklist(activities.CanonicalName, required: false)))));
            Assert.AreEqual(0, optional.Count, "The same picklist, relabelled or made optional, is fine.");
        }

        [TestMethod]
        public async Task PublishedFields_ListEveryStoredNameAnyPublishedVersionHasUsed()
        {
            await SaveDraftAsync(_jurisdictionID, Maintenance, Upsert(SchemaJson(Field("Crew", "crew", new StringType { Nullable = true }), Field("Bags Removed", "bags-removed", new IntegerType { Nullable = true }))));
            await PublishAsync(_jurisdictionID, Maintenance);
            await SaveDraftAsync(_jurisdictionID, Maintenance, Upsert(SchemaJson(Field("Bags", "bags-removed", new IntegerType { Nullable = true }))));
            await PublishAsync(_jurisdictionID, Maintenance);

            // Version 2 dropped "crew", but version 1 still has it, so the name stays spoken for.
            var draft = await SaveDraftAsync(_jurisdictionID, Maintenance, Upsert(SchemaJson(Field("Bags", "bags-removed", new IntegerType { Nullable = true }), Field("Notes", "notes", new StringType { Nullable = true }))));
            CollectionAssert.AreEqual(new[] { "bags-removed", "crew" }, draft.PublishedFields.Select(x => x.CanonicalName).ToList());
            Assert.AreEqual("Bags", draft.PublishedFields.Single(x => x.CanonicalName == "bags-removed").Name, "The label is the newest published one.");
            Assert.AreEqual("String", draft.PublishedFields.Single(x => x.CanonicalName == "crew").DataTypeName);

            var errors = await SimpleVisitForms.ValidateDraftAsync(_dbContext, _jurisdictionID, Maintenance, Upsert(SchemaJson(Field("Crew", "crew", new IntegerType { Nullable = true }))));
            Assert.IsTrue(errors.Any(x => x.Message.Contains("can't change")), "A name an older version used can't come back as another type.");
            Assert.AreEqual(0, (await SimpleVisitForms.GetPublishedAsync(_dbContext, _otherJurisdictionID, Maintenance)).PublishedFields.Count);
        }

        [TestMethod]
        public async Task SaveDraft_KeepsOnlyThePropertiesSimpleVisitFormsUse()
        {
            var picklist = await CreatePicklistAsync(_jurisdictionID, "Activities", "Sweep", "Vacuum");
            var wideOpenPicklist = Picklist(picklist.CanonicalName);
            wideOpenPicklist.Version = 7;
            wideOpenPicklist.MinCount = 1;
            var draft = await SaveDraftAsync(_jurisdictionID, Maintenance, Upsert(SchemaJson(
                Field("Next Service", "next-service", new DateType { Nullable = false, MinValue = new DateOnly(2026, 1, 1) }),
                Field("Activity", "activity", wideOpenPicklist))));

            var fields = SimpleVisitForms.FieldsOf(SimpleVisitForms.DeserializeSchema(draft.CustomFieldSchemaJson));
            var date = (DateType)fields[0].DataType;
            Assert.IsNull(date.MinValue, "A limit the editor can't show isn't stored.");
            Assert.IsFalse(date.Nullable, "Required is kept.");
            var stored = (DomainReferenceType)fields[1].DataType;
            Assert.AreEqual(SimpleVisitPicklists.PicklistVersion, stored.Version);
            Assert.AreEqual(1, stored.MinCount);
            Assert.AreEqual(1, stored.MaxCount);
            Assert.IsFalse(draft.CustomFieldSchemaJson.Contains("2026-01-01"));
        }

        [TestMethod]
        public async Task ValidateDraft_RefusesTooManyFieldsAndAnOverlongLabel()
        {
            var tooMany = Enumerable.Range(1, SimpleVisitForms.MaxCustomFieldCount + 1).Select(x => Field($"Field {x}", $"field-{x}", new StringType { Nullable = true })).ToArray();
            Assert.IsTrue((await SimpleVisitForms.ValidateDraftAsync(_dbContext, _jurisdictionID, Maintenance, Upsert(SchemaJson(tooMany)))).Any(x => x.Message.Contains("at most")));

            var longLabel = new string('a', SimpleVisitForms.MaxCustomFieldLabelLength + 1);
            Assert.IsTrue((await SimpleVisitForms.ValidateDraftAsync(_dbContext, _jurisdictionID, Maintenance, Upsert(SchemaJson(Field(longLabel, "long", new StringType { Nullable = true }))))).Any(x => x.Message.Contains("at most")));
        }

        [TestMethod]
        public async Task ValidatePublish_RefusesAFormWhoseAnswersAreAllInactive()
        {
            await SaveDraftAsync(_jurisdictionID, Assessment, Upsert(null, null, Answer("Good", SimpleVisitResultEnum.Pass, isActive: false), Answer("Bad", SimpleVisitResultEnum.Fail, isActive: false)));

            var errors = await SimpleVisitForms.ValidatePublishAsync(_dbContext, _jurisdictionID, Assessment);

            Assert.IsTrue(errors.Any(x => x.Type == "ResultAnswers" && x.Message.Contains("at least one Result answer active")));
        }

        [TestMethod]
        public async Task SaveDraft_KeepsNewAnswersClearOfTheDefaultAnswersKeys()
        {
            var defaultKeys = SimpleVisitForms.DefaultResultAnswers().Select(x => x.AnswerKey).ToList();

            var draft = await SaveDraftAsync(_jurisdictionID, Assessment, Upsert(null, null, Answer("Pass", SimpleVisitResultEnum.Fail), Answer("Not Assessable", SimpleVisitResultEnum.NotAssessable)));

            Assert.IsFalse(draft.ResultAnswers.Any(x => defaultKeys.Contains(x.AnswerKey)), "A visit that stored the default Pass must never read as this form's own answer.");
            Assert.AreEqual(2, draft.ResultAnswers.Select(x => x.AnswerKey).Distinct().Count());
        }

        [TestMethod]
        public async Task ValidateDraft_RefusesAnAnswerKeySpelledInAnotherCase()
        {
            var draft = await SaveDraftAsync(_jurisdictionID, Assessment, Upsert(null, null, Answer("Good", SimpleVisitResultEnum.Pass)));
            var key = draft.ResultAnswers.Single().AnswerKey;

            var errors = await SimpleVisitForms.ValidateDraftAsync(_dbContext, _jurisdictionID, Assessment, Upsert(null, null, Answer("Good", SimpleVisitResultEnum.Pass, key.ToUpperInvariant())));

            Assert.IsTrue(errors.Any(x => x.Type == "ResultAnswers"));
        }

        [TestMethod]
        public async Task Form_SaysWhichOfItsPicklistsAPublishedFormUses()
        {
            var picklist = await CreatePicklistAsync(_jurisdictionID, "Activities", "Sweep", "Vacuum");
            var draft = await SaveDraftAsync(_jurisdictionID, Maintenance, Upsert(SchemaJson(Field("Activity", "activity", Picklist(picklist.CanonicalName)))));
            Assert.IsTrue(draft.Picklists.Single().IsInUse);
            Assert.IsFalse(draft.Picklists.Single().IsUsedByPublishedForm);

            var published = await PublishAsync(_jurisdictionID, Maintenance);
            Assert.IsTrue(published.Picklists.Single().IsUsedByPublishedForm);
        }

        [TestMethod]
        public async Task Picklist_SaveAndDelete_CheckAndWriteInOneStep()
        {
            var created = await SimpleVisitPicklists.SaveAsync(_dbContext, _jurisdictionID, null, new SimpleVisitPicklistUpsertDto { PicklistName = "Activities", Items = [new SimpleVisitPicklistItemUpsertDto { ItemName = "Sweep" }] }, _personID);
            _dbContext.ChangeTracker.Clear();
            Assert.IsTrue(created.Found);
            Assert.AreEqual(0, created.Errors.Count);
            var picklistID = created.Picklist!.SimpleVisitPicklistID;

            var sameName = await SimpleVisitPicklists.SaveAsync(_dbContext, _jurisdictionID, null, new SimpleVisitPicklistUpsertDto { PicklistName = "activities", Items = [new SimpleVisitPicklistItemUpsertDto { ItemName = "Sweep" }] }, _personID);
            Assert.IsNull(sameName.Picklist);
            Assert.IsTrue(sameName.Errors.Count > 0);

            var otherJurisdiction = await SimpleVisitPicklists.SaveAsync(_dbContext, _otherJurisdictionID, picklistID, AsUpsert(created.Picklist), _personID);
            Assert.IsFalse(otherJurisdiction.Found, "Another jurisdiction's list is not found, not changed.");
            Assert.IsFalse((await SimpleVisitPicklists.DeleteIfUnusedAsync(_dbContext, _otherJurisdictionID, picklistID)).Found);

            await SaveDraftAsync(_jurisdictionID, Maintenance, Upsert(SchemaJson(Field("Activity", "activity", Picklist(created.Picklist.CanonicalName)))));
            var inUse = await SimpleVisitPicklists.DeleteIfUnusedAsync(_dbContext, _jurisdictionID, picklistID);
            Assert.IsTrue(inUse.Found);
            Assert.IsTrue(inUse.Errors.Count > 0);
            Assert.IsNotNull(await SimpleVisitPicklists.GetAsync(_dbContext, _jurisdictionID, picklistID));

            await SimpleVisitForms.DeleteDraftAsync(_dbContext, _jurisdictionID, Maintenance);
            var deleted = await SimpleVisitPicklists.DeleteIfUnusedAsync(_dbContext, _jurisdictionID, picklistID);
            Assert.AreEqual(0, deleted.Errors.Count);
            Assert.IsNull(await SimpleVisitPicklists.GetAsync(_dbContext, _jurisdictionID, picklistID));
            Assert.IsFalse((await SimpleVisitPicklists.DeleteIfUnusedAsync(_dbContext, _jurisdictionID, picklistID)).Found, "Deleting it again is not found, not a failure.");
        }

        [TestMethod]
        public async Task SaveDraft_StoresEveryDecimalFieldAtOnePrecision_AndOneMarkerOfRequired()
        {
            var picklist = await CreatePicklistAsync(_jurisdictionID, "Activities", "Sweep", "Vacuum");
            var disagreeing = Picklist(picklist.CanonicalName, required: false);
            disagreeing.MinCount = 1;
            var draft = await SaveDraftAsync(_jurisdictionID, Maintenance, Upsert(SchemaJson(
                Field("Cubic Yards", "cubic-yards", new DecimalType { Nullable = true, Precision = 18, Scale = 6 }),
                Field("Activity", "activity", disagreeing))));

            var fields = SimpleVisitForms.FieldsOf(SimpleVisitForms.DeserializeSchema(draft.CustomFieldSchemaJson));
            var storedDecimal = (DecimalType)fields[0].DataType;
            Assert.AreEqual(SimpleVisitForms.DecimalFieldPrecision, storedDecimal.Precision);
            Assert.AreEqual(SimpleVisitForms.DecimalFieldScale, storedDecimal.Scale);
            var storedPicklist = (DomainReferenceType)fields[1].DataType;
            Assert.IsTrue(storedPicklist.Nullable);
            Assert.IsNull(storedPicklist.MinCount, "Optional means optional in both places.");
        }

        [TestMethod]
        public async Task Validate_RefusesTooManyAnswersOrChoices()
        {
            var tooManyAnswers = Enumerable.Range(1, SimpleVisitForms.MaxResultAnswerCount + 1).Select(x => Answer($"Answer {x}", SimpleVisitResultEnum.Pass)).ToArray();
            Assert.IsTrue((await SimpleVisitForms.ValidateDraftAsync(_dbContext, _jurisdictionID, Assessment, Upsert(null, null, tooManyAnswers))).Any(x => x.Message.Contains("at most")));

            var tooManyChoices = new SimpleVisitPicklistUpsertDto { PicklistName = "Big", Items = Enumerable.Range(1, SimpleVisitPicklists.MaxItemCount + 1).Select(x => new SimpleVisitPicklistItemUpsertDto { ItemName = $"Choice {x}" }).ToList() };
            Assert.IsTrue((await SimpleVisitPicklists.ValidateUpsertAsync(_dbContext, _jurisdictionID, null, tooManyChoices)).Any(x => x.Message.Contains("at most")));
        }

        [TestMethod]
        public async Task SaveDraft_IsRefused_WhenTheDraftItWasMadeFromIsNoLongerTheDraft()
        {
            SimpleVisitFormUpsertDto From(int? draftID, string fieldLabel)
            {
                var upsertDto = Upsert(SchemaJson(Field(fieldLabel, SimpleVisitPicklists.ToCanonicalName(fieldLabel, "field"), new StringType { Nullable = true })));
                upsertDto.ExpectedDraftID = draftID;
                return upsertDto;
            }
            async Task<SimpleVisitFormSaveResult> SaveAsync(SimpleVisitFormUpsertDto upsertDto)
            {
                var result = await SimpleVisitForms.SaveDraftAsync(_dbContext, _jurisdictionID, Maintenance, upsertDto, _personID);
                _dbContext.ChangeTracker.Clear();
                return result;
            }
            static void AssertRefused(SimpleVisitFormSaveResult result, string because)
            {
                Assert.IsNull(result.Form, because);
                Assert.AreEqual(SimpleVisitForms.DraftChangedErrorType, result.Errors.Single().Type, because);
            }

            var first = await SaveAsync(From(null, "Flow"));
            Assert.AreEqual(0, first.Errors.Count, "With no draft, a save made from the published form starts one.");
            var draftID = first.Form!.SimpleVisitFormID;
            AssertRefused(await SaveAsync(From(null, "Flow")), "someone else started a draft since this editor opened");
            Assert.AreEqual(0, (await SaveAsync(From(draftID, "Flow"))).Errors.Count, "A save made from the current draft goes through.");

            // Published from another tab: the open editor still thinks "flow" is unpublished and
            // would rename it. It must be told, not handed a new draft.
            await PublishAsync(_jurisdictionID, Maintenance);
            AssertRefused(await SaveAsync(From(draftID, "Flow Rate")), "the draft was published");
            Assert.IsNull(await SimpleVisitForms.GetDraftAsync(_dbContext, _jurisdictionID, Maintenance), "The refused save started no new draft.");

            var second = await SaveAsync(From(null, "Flow"));
            await SimpleVisitForms.DiscardDraftAsync(_dbContext, _jurisdictionID, Maintenance);
            AssertRefused(await SaveAsync(From(second.Form!.SimpleVisitFormID, "Flow")), "the draft was discarded");
        }

        [TestMethod]
        public void BusyFilter_Answers409WithAMessage_AndLeavesOtherErrorsAlone()
        {
            static Microsoft.AspNetCore.Mvc.Filters.ExceptionContext ContextFor(Exception exception)
            {
                var actionContext = new ActionContext(new Microsoft.AspNetCore.Http.DefaultHttpContext(), new Microsoft.AspNetCore.Routing.RouteData(), new Microsoft.AspNetCore.Mvc.Abstractions.ActionDescriptor());
                return new Microsoft.AspNetCore.Mvc.Filters.ExceptionContext(actionContext, []) { Exception = exception };
            }

            var busy = ContextFor(new SimpleVisitFormsBusyException(new Exception("lock")));
            new Neptune.API.Services.Attributes.SimpleVisitFormsBusyFilterAttribute().OnException(busy);
            Assert.IsTrue(busy.ExceptionHandled);
            var result = (ConflictObjectResult)busy.Result!;
            Assert.AreEqual(409, result.StatusCode);
            var messages = (string[])((SerializableError)result.Value!)["Busy"];
            StringAssert.Contains(messages.Single(), "Try again");

            var other = ContextFor(new InvalidOperationException("something else"));
            new Neptune.API.Services.Attributes.SimpleVisitFormsBusyFilterAttribute().OnException(other);
            Assert.IsFalse(other.ExceptionHandled);
            Assert.IsNull(other.Result);
        }

        #endregion

        #region Authorization

        [TestMethod]
        public void EveryEndpoint_IsAdminOnly_AndChecksTheJurisdictionExists()
        {
            foreach (var controller in new[] { typeof(SimpleVisitFormController), typeof(SimpleVisitPicklistController) })
            {
                var route = controller.GetCustomAttribute<RouteAttribute>()!.Template;
                StringAssert.Contains(route, "{jurisdictionID}");

                var actions = controller.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly).Where(x => x.GetCustomAttributes<Microsoft.AspNetCore.Mvc.Routing.HttpMethodAttribute>().Any()).ToList();
                Assert.IsTrue(actions.Count >= 5, $"{controller.Name} should expose its endpoints.");
                foreach (var action in actions)
                {
                    var label = $"{controller.Name}.{action.Name}";
                    Assert.IsTrue(action.GetCustomAttributes(typeof(AdminFeature), true).Any(), $"{label} must be [AdminFeature].");
                    var grantedRoles = AuthorizationAttributeHelpers.GetGrantedRoles(action.GetCustomAttributes(typeof(AdminFeature), true).Cast<BaseAuthorizationAttribute>().Single());
                    CollectionAssert.AreEquivalent(new[] { RoleEnum.Admin, RoleEnum.SitkaAdmin }, grantedRoles.ToList(), $"{label} is for Admin and SitkaAdmin only.");
                    Assert.IsTrue(action.GetCustomAttributesData().Any(x => x.AttributeType.Name.StartsWith("EntityNotFound") && x.ConstructorArguments.Count == 2
                            && (Type)x.ConstructorArguments[0].Value! == typeof(StormwaterJurisdiction) && (string)x.ConstructorArguments[1].Value! == "jurisdictionID"),
                        $"{label} must return 404 for a jurisdiction that doesn't exist.");
                }
            }
        }

        #endregion
    }
}
