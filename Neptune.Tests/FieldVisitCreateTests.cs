using System;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Neptune.Common.GeoSpatial;
using Neptune.EFModels.Entities;
using Neptune.Models.DataTransferObjects;
using NetTopologySuite.Geometries;

namespace Neptune.Tests
{
    /// <summary>
    /// NPT-1146 — the visit style and the parts a field visit includes are chosen when the visit is
    /// started and saved with it. Integration-style: hits a real DB inside a transaction that rolls
    /// back on cleanup.
    /// </summary>
    [TestClass]
    public class FieldVisitCreateTests
    {
        private NeptuneDbContext _dbContext = null!;
        private IDbContextTransaction _transaction = null!;
        private int _personID;
        private int _treatmentBMPID;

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

            var jurisdiction = _dbContext.StormwaterJurisdictions.AsNoTracking()
                .OrderBy(x => x.StormwaterJurisdictionID)
                .Select(x => new { x.StormwaterJurisdictionID, x.OrganizationID })
                .First();
            _personID = _dbContext.People.AsNoTracking().OrderBy(x => x.PersonID).Select(x => x.PersonID).First();
            var treatmentBMPTypeID = _dbContext.TreatmentBMPTypes.AsNoTracking().OrderBy(x => x.TreatmentBMPTypeID).Select(x => x.TreatmentBMPTypeID).First();

            var location = new Point(-117.85, 33.65) { SRID = 4326 };
            var treatmentBMP = new TreatmentBMP
            {
                TreatmentBMPName = $"NPT-1146 {Guid.NewGuid():N}",
                TreatmentBMPTypeID = treatmentBMPTypeID,
                StormwaterJurisdictionID = jurisdiction.StormwaterJurisdictionID,
                OwnerOrganizationID = jurisdiction.OrganizationID,
                LocationPoint4326 = location,
                LocationPoint = location.ProjectTo2771(),
                InventoryIsVerified = false,
                TreatmentBMPLifespanTypeID = (int)TreatmentBMPLifespanTypeEnum.Unspecified,
                SizingBasisTypeID = (int)SizingBasisTypeEnum.NotProvided,
                TrashCaptureStatusTypeID = (int)TrashCaptureStatusTypeEnum.None,
            };
            _dbContext.TreatmentBMPs.Add(treatmentBMP);
            _dbContext.SaveChanges();
            _treatmentBMPID = treatmentBMP.TreatmentBMPID;
            // CreateAsync adds a FieldVisit; a tracked TreatmentBMP graph breaks EF's navigation fixup (NPT-984).
            _dbContext.ChangeTracker.Clear();
        }

        [TestCleanup]
        public void Cleanup()
        {
            _transaction.Rollback();
            _transaction.Dispose();
            _dbContext.Dispose();
        }

        private static FieldVisitCreateDto BuildCreateDto(FieldVisitStyleEnum style, bool assessment = false, bool maintenance = false, bool postMaintenance = false, bool? continueExisting = null)
        {
            return new FieldVisitCreateDto
            {
                VisitDate = DateTime.UtcNow,
                FieldVisitTypeID = (int)FieldVisitTypeEnum.DryWeather,
                ContinueExistingInProgress = continueExisting,
                FieldVisitStyleID = (int)style,
                IncludesAssessment = assessment,
                IncludesMaintenance = maintenance,
                IncludesPostMaintenanceAssessment = postMaintenance,
            };
        }

        private FieldVisit ReadFieldVisit(int fieldVisitID)
        {
            return _dbContext.FieldVisits.AsNoTracking().Single(x => x.FieldVisitID == fieldVisitID);
        }

        [TestMethod]
        public async Task Create_TypeSpecificWithOnePart_SavesStyleAndOnlyThatPart()
        {
            var dto = await FieldVisits.CreateAsync(_dbContext, _treatmentBMPID, BuildCreateDto(FieldVisitStyleEnum.BMPTypeSpecific, maintenance: true), _personID);

            // Read the row itself: the unchecked parts must be stored as false, not left to the column default.
            var saved = ReadFieldVisit(dto.FieldVisitID);
            Assert.AreEqual((int)FieldVisitStyleEnum.BMPTypeSpecific, saved.FieldVisitStyleID);
            Assert.IsFalse(saved.IncludesAssessment);
            Assert.IsTrue(saved.IncludesMaintenance);
            Assert.IsFalse(saved.IncludesPostMaintenanceAssessment);

            Assert.AreEqual((int)FieldVisitStyleEnum.BMPTypeSpecific, dto.FieldVisitStyleID);
            Assert.AreEqual("BMP type-specific", dto.FieldVisitStyleDisplayName);
            Assert.IsFalse(dto.IncludesAssessment);
            Assert.IsTrue(dto.IncludesMaintenance);
            Assert.IsFalse(dto.IncludesPostMaintenanceAssessment);
        }

        [TestMethod]
        public async Task Create_TypeSpecificWithNoParts_IsAnInventoryOnlyVisit()
        {
            var createDto = BuildCreateDto(FieldVisitStyleEnum.BMPTypeSpecific);
            Assert.AreEqual(0, (await FieldVisits.ValidateCreateAsync(_dbContext, _treatmentBMPID, createDto)).Count);

            var dto = await FieldVisits.CreateAsync(_dbContext, _treatmentBMPID, createDto, _personID);

            var saved = ReadFieldVisit(dto.FieldVisitID);
            Assert.AreEqual((int)FieldVisitStyleEnum.BMPTypeSpecific, saved.FieldVisitStyleID);
            Assert.IsFalse(saved.IncludesAssessment);
            Assert.IsFalse(saved.IncludesMaintenance);
            Assert.IsFalse(saved.IncludesPostMaintenanceAssessment);
        }

        [TestMethod]
        public async Task Create_SimpleWithOnePart_SavesSimpleStyle()
        {
            var createDto = BuildCreateDto(FieldVisitStyleEnum.Simple, assessment: true);
            Assert.AreEqual(0, (await FieldVisits.ValidateCreateAsync(_dbContext, _treatmentBMPID, createDto)).Count);

            var dto = await FieldVisits.CreateAsync(_dbContext, _treatmentBMPID, createDto, _personID);

            var saved = ReadFieldVisit(dto.FieldVisitID);
            Assert.AreEqual((int)FieldVisitStyleEnum.Simple, saved.FieldVisitStyleID);
            Assert.IsTrue(saved.IncludesAssessment);
            Assert.IsFalse(saved.IncludesMaintenance);
            Assert.IsFalse(saved.IncludesPostMaintenanceAssessment);
            Assert.AreEqual("Simple", dto.FieldVisitStyleDisplayName);
        }

        [TestMethod]
        public async Task ValidateCreate_SimpleWithNoParts_IsRejected()
        {
            var errors = await FieldVisits.ValidateCreateAsync(_dbContext, _treatmentBMPID, BuildCreateDto(FieldVisitStyleEnum.Simple));

            Assert.AreEqual(1, errors.Count);
            Assert.AreEqual("Parts", errors[0].Type);
        }

        [TestMethod]
        public async Task ValidateCreate_UnknownOrMissingStyle_IsRejected()
        {
            foreach (var styleID in new[] { 0, 99 })
            {
                var createDto = BuildCreateDto(FieldVisitStyleEnum.BMPTypeSpecific, assessment: true);
                createDto.FieldVisitStyleID = styleID;

                var errors = await FieldVisits.ValidateCreateAsync(_dbContext, _treatmentBMPID, createDto);

                Assert.AreEqual(1, errors.Count, $"style {styleID}");
                Assert.AreEqual("FieldVisitStyleID", errors[0].Type);
            }
        }

        [TestMethod]
        public async Task ValidateCreate_ContinuingAnInProgressVisit_SkipsStyleAndParts()
        {
            await FieldVisits.CreateAsync(_dbContext, _treatmentBMPID, BuildCreateDto(FieldVisitStyleEnum.BMPTypeSpecific, maintenance: true), _personID);
            _dbContext.ChangeTracker.Clear();
            var createDto = BuildCreateDto(FieldVisitStyleEnum.Simple, continueExisting: true);
            createDto.FieldVisitStyleID = 0;

            Assert.AreEqual(0, (await FieldVisits.ValidateCreateAsync(_dbContext, _treatmentBMPID, createDto)).Count);
        }

        [TestMethod]
        public async Task ValidateCreate_ContinueWithNoInProgressVisit_IsValidatedAsANewVisit()
        {
            // CreateAsync starts a new visit when there is nothing to continue, so "continue" can't be a way around the checks.
            var simpleWithNoParts = BuildCreateDto(FieldVisitStyleEnum.Simple, continueExisting: true);
            var missingStyle = BuildCreateDto(FieldVisitStyleEnum.BMPTypeSpecific, assessment: true, continueExisting: true);
            missingStyle.FieldVisitStyleID = 0;

            var partsErrors = await FieldVisits.ValidateCreateAsync(_dbContext, _treatmentBMPID, simpleWithNoParts);
            var styleErrors = await FieldVisits.ValidateCreateAsync(_dbContext, _treatmentBMPID, missingStyle);

            Assert.AreEqual(1, partsErrors.Count);
            Assert.AreEqual("Parts", partsErrors[0].Type);
            Assert.AreEqual(1, styleErrors.Count);
            Assert.AreEqual("FieldVisitStyleID", styleErrors[0].Type);
        }

        [TestMethod]
        public async Task Create_ContinuingAnInProgressVisit_KeepsItsStyleAndParts()
        {
            var original = await FieldVisits.CreateAsync(_dbContext, _treatmentBMPID, BuildCreateDto(FieldVisitStyleEnum.BMPTypeSpecific, maintenance: true), _personID);
            _dbContext.ChangeTracker.Clear();

            var continued = await FieldVisits.CreateAsync(_dbContext, _treatmentBMPID,
                BuildCreateDto(FieldVisitStyleEnum.Simple, assessment: true, postMaintenance: true, continueExisting: true), _personID);

            Assert.AreEqual(original.FieldVisitID, continued.FieldVisitID);
            var saved = ReadFieldVisit(original.FieldVisitID);
            Assert.AreEqual((int)FieldVisitStyleEnum.BMPTypeSpecific, saved.FieldVisitStyleID);
            Assert.IsFalse(saved.IncludesAssessment);
            Assert.IsTrue(saved.IncludesMaintenance);
            Assert.IsFalse(saved.IncludesPostMaintenanceAssessment);
        }

        [TestMethod]
        public async Task VisitStoredWithoutStyleOrParts_IsTypeSpecificWithEveryPart()
        {
            // A visit from before NPT-1146: the row is written without the new columns.
            await _dbContext.Database.ExecuteSqlInterpolatedAsync($@"
                insert into dbo.FieldVisit (TreatmentBMPID, FieldVisitStatusID, PerformedByPersonID, VisitDate, InventoryUpdated, FieldVisitTypeID, IsFieldVisitVerified)
                values ({_treatmentBMPID}, {(int)FieldVisitStatusEnum.Complete}, {_personID}, {DateTime.UtcNow.AddYears(-1)}, 0, {(int)FieldVisitTypeEnum.DryWeather}, 1)");
            var fieldVisitID = _dbContext.FieldVisits.AsNoTracking().Where(x => x.TreatmentBMPID == _treatmentBMPID).Select(x => x.FieldVisitID).Single();

            var workflowDto = FieldVisits.GetByIDAsWorkflowDto(_dbContext, fieldVisitID);

            Assert.AreEqual((int)FieldVisitStyleEnum.BMPTypeSpecific, workflowDto.FieldVisitStyleID);
            Assert.IsTrue(workflowDto.IncludesAssessment);
            Assert.IsTrue(workflowDto.IncludesMaintenance);
            Assert.IsTrue(workflowDto.IncludesPostMaintenanceAssessment);
        }

        [TestMethod]
        public async Task IncludesTypeSpecificPart_FollowsThePartsTheVisitWasStartedWith()
        {
            var dto = await FieldVisits.CreateAsync(_dbContext, _treatmentBMPID, BuildCreateDto(FieldVisitStyleEnum.BMPTypeSpecific, maintenance: true), _personID);

            Assert.IsFalse(await FieldVisits.IncludesTypeSpecificPartAsync(_dbContext, dto.FieldVisitID, FieldVisitSectionEnum.Assessment));
            Assert.IsTrue(await FieldVisits.IncludesTypeSpecificPartAsync(_dbContext, dto.FieldVisitID, FieldVisitSectionEnum.Maintenance));
            Assert.IsFalse(await FieldVisits.IncludesTypeSpecificPartAsync(_dbContext, dto.FieldVisitID, FieldVisitSectionEnum.PostMaintenanceAssessment));
        }

        [TestMethod]
        public async Task IncludesTypeSpecificPart_IsFalseForASimpleVisit()
        {
            // The Simple steps are their own (follow-on) workflow; a Simple visit never gets the type-specific records.
            var dto = await FieldVisits.CreateAsync(_dbContext, _treatmentBMPID,
                BuildCreateDto(FieldVisitStyleEnum.Simple, assessment: true, maintenance: true, postMaintenance: true), _personID);

            Assert.IsFalse(await FieldVisits.IncludesTypeSpecificPartAsync(_dbContext, dto.FieldVisitID, FieldVisitSectionEnum.Assessment));
            Assert.IsFalse(await FieldVisits.IncludesTypeSpecificPartAsync(_dbContext, dto.FieldVisitID, FieldVisitSectionEnum.Maintenance));
            Assert.IsFalse(await FieldVisits.IncludesTypeSpecificPartAsync(_dbContext, dto.FieldVisitID, FieldVisitSectionEnum.PostMaintenanceAssessment));
        }

        [TestMethod]
        public async Task IncludesTypeSpecificPartOrHasItsRecord_LetsAnExistingRecordThroughOnAMaintenanceOnlyVisit()
        {
            var dto = await FieldVisits.CreateAsync(_dbContext, _treatmentBMPID, BuildCreateDto(FieldVisitStyleEnum.BMPTypeSpecific, maintenance: true), _personID);
            _dbContext.ChangeTracker.Clear();

            Assert.IsFalse(await FieldVisits.IncludesTypeSpecificPartOrHasItsRecordAsync(_dbContext, dto.FieldVisitID, FieldVisitSectionEnum.Assessment));
            Assert.IsTrue(await FieldVisits.IncludesTypeSpecificPartOrHasItsRecordAsync(_dbContext, dto.FieldVisitID, FieldVisitSectionEnum.Maintenance));

            // The Trash Screen upload adds records without looking at the visit's parts; this stands in for it.
            await TreatmentBMPAssessments.CreateForFieldVisitAsync(_dbContext, dto.FieldVisitID, TreatmentBMPAssessmentTypeEnum.Initial);
            _dbContext.ChangeTracker.Clear();

            Assert.IsTrue(await FieldVisits.IncludesTypeSpecificPartOrHasItsRecordAsync(_dbContext, dto.FieldVisitID, FieldVisitSectionEnum.Assessment));
            // An Initial assessment doesn't open the Post-Maintenance one.
            Assert.IsFalse(await FieldVisits.IncludesTypeSpecificPartOrHasItsRecordAsync(_dbContext, dto.FieldVisitID, FieldVisitSectionEnum.PostMaintenanceAssessment));
        }

        [TestMethod]
        public async Task IncludesTypeSpecificPartOrHasItsRecord_LetsAnExistingRecordThroughOnASimpleVisit()
        {
            var dto = await FieldVisits.CreateAsync(_dbContext, _treatmentBMPID, BuildCreateDto(FieldVisitStyleEnum.Simple, maintenance: true), _personID);
            _dbContext.ChangeTracker.Clear();

            Assert.IsFalse(await FieldVisits.IncludesTypeSpecificPartOrHasItsRecordAsync(_dbContext, dto.FieldVisitID, FieldVisitSectionEnum.Maintenance));
            Assert.IsFalse(await FieldVisits.IncludesTypeSpecificPartOrHasItsRecordAsync(_dbContext, dto.FieldVisitID, FieldVisitSectionEnum.PostMaintenanceAssessment));

            await MaintenanceRecords.CreateForFieldVisitAsync(_dbContext, dto.FieldVisitID, _personID);
            _dbContext.ChangeTracker.Clear();
            await TreatmentBMPAssessments.CreateForFieldVisitAsync(_dbContext, dto.FieldVisitID, TreatmentBMPAssessmentTypeEnum.PostMaintenance);
            _dbContext.ChangeTracker.Clear();

            Assert.IsTrue(await FieldVisits.IncludesTypeSpecificPartOrHasItsRecordAsync(_dbContext, dto.FieldVisitID, FieldVisitSectionEnum.Maintenance));
            Assert.IsTrue(await FieldVisits.IncludesTypeSpecificPartOrHasItsRecordAsync(_dbContext, dto.FieldVisitID, FieldVisitSectionEnum.PostMaintenanceAssessment));
            Assert.IsFalse(await FieldVisits.IncludesTypeSpecificPartOrHasItsRecordAsync(_dbContext, dto.FieldVisitID, FieldVisitSectionEnum.Assessment));
        }
    }
}
