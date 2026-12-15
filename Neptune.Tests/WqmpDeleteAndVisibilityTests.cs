using System;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Neptune.EFModels.Entities;
using Neptune.Models.DataTransferObjects;

namespace Neptune.Tests
{
    /// <summary>
    /// NPT-1170 — integration tests (real local DB, rolled back). The WQMP detail page follows the
    /// WQMP list's visibility rule, and a WQMP delete removes the rows and hands back the files it
    /// freed. Status and public-visibility cases are set up inside the transaction, so they don't
    /// depend on what the local data happens to hold.
    /// </summary>
    [TestClass]
    public class WqmpDeleteAndVisibilityTests
    {
        private NeptuneDbContext _dbContext = null!;
        private IDbContextTransaction _transaction = null!;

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
        }

        [TestCleanup]
        public void Cleanup()
        {
            _transaction.Rollback();
            _transaction.Dispose();
            _dbContext.Dispose();
        }

        private (int WaterQualityManagementPlanID, int StormwaterJurisdictionID)? AnyWqmp()
        {
            var row = _dbContext.WaterQualityManagementPlans.AsNoTracking()
                .Select(x => new { x.WaterQualityManagementPlanID, x.StormwaterJurisdictionID })
                .FirstOrDefault();
            return row == null ? null : (row.WaterQualityManagementPlanID, row.StormwaterJurisdictionID);
        }

        private async Task SetStatusAsync(int waterQualityManagementPlanID, WaterQualityManagementPlanStatusEnum status) =>
            await _dbContext.WaterQualityManagementPlans
                .Where(x => x.WaterQualityManagementPlanID == waterQualityManagementPlanID)
                .ExecuteUpdateAsync(x => x.SetProperty(p => p.WaterQualityManagementPlanStatusID, (int)status));

        private async Task SetPublicVisibilityAsync(int stormwaterJurisdictionID, StormwaterJurisdictionPublicWQMPVisibilityTypeEnum visibility) =>
            await _dbContext.StormwaterJurisdictions
                .Where(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID)
                .ExecuteUpdateAsync(x => x.SetProperty(p => p.StormwaterJurisdictionPublicWQMPVisibilityTypeID, (int)visibility));

        private Task<bool> IsViewableAsync(PersonDto? person, int waterQualityManagementPlanID) =>
            vWaterQualityManagementPlanDetaileds.IsViewableByPersonAsync(_dbContext, person, waterQualityManagementPlanID);

        [TestMethod]
        public async Task SignedOut_SeesWhatTheListShows()
        {
            var wqmp = AnyWqmp();
            if (wqmp == null)
            {
                Assert.Inconclusive("No WaterQualityManagementPlans in local DB.");
                return;
            }
            var (id, jurisdictionID) = wqmp.Value;
            var unassigned = new PersonDto { PersonID = -1, RoleID = (int)RoleEnum.Unassigned };

            await SetPublicVisibilityAsync(jurisdictionID, StormwaterJurisdictionPublicWQMPVisibilityTypeEnum.ActiveOnly);
            await SetStatusAsync(id, WaterQualityManagementPlanStatusEnum.Active);
            Assert.IsTrue(await IsViewableAsync(null, id), "A signed-out visitor sees an Active WQMP.");
            Assert.IsTrue(await IsViewableAsync(unassigned, id), "An Unassigned user sees an Active WQMP.");

            await SetStatusAsync(id, WaterQualityManagementPlanStatusEnum.Draft);
            Assert.IsFalse(await IsViewableAsync(null, id), "A signed-out visitor must not see a Draft WQMP.");
            Assert.IsFalse(await IsViewableAsync(unassigned, id), "An Unassigned user must not see a Draft WQMP.");

            await SetStatusAsync(id, WaterQualityManagementPlanStatusEnum.Inactive);
            Assert.IsFalse(await IsViewableAsync(null, id), "With Active Only visibility, a signed-out visitor must not see an Inactive WQMP.");
            await SetPublicVisibilityAsync(jurisdictionID, StormwaterJurisdictionPublicWQMPVisibilityTypeEnum.ActiveAndInactive);
            Assert.IsTrue(await IsViewableAsync(null, id), "With Active and Inactive visibility, a signed-out visitor sees an Inactive WQMP.");

            await SetStatusAsync(id, WaterQualityManagementPlanStatusEnum.Active);
            await SetPublicVisibilityAsync(jurisdictionID, StormwaterJurisdictionPublicWQMPVisibilityTypeEnum.None);
            Assert.IsFalse(await IsViewableAsync(null, id), "A signed-out visitor sees nothing from a jurisdiction with visibility None.");
        }

        [TestMethod]
        public async Task Admins_SeeEveryWqmp()
        {
            var wqmp = AnyWqmp();
            if (wqmp == null)
            {
                Assert.Inconclusive("No WaterQualityManagementPlans in local DB.");
                return;
            }
            var (id, jurisdictionID) = wqmp.Value;
            await SetStatusAsync(id, WaterQualityManagementPlanStatusEnum.Draft);
            await SetPublicVisibilityAsync(jurisdictionID, StormwaterJurisdictionPublicWQMPVisibilityTypeEnum.None);
            // No one assigned to the jurisdiction: the list's Admin branch would miss it.
            await _dbContext.StormwaterJurisdictionPeople.Where(x => x.StormwaterJurisdictionID == jurisdictionID).ExecuteDeleteAsync();

            Assert.IsTrue(await IsViewableAsync(new PersonDto { PersonID = -1, RoleID = (int)RoleEnum.Admin }, id), "Admin sees a Draft WQMP in any jurisdiction.");
            Assert.IsTrue(await IsViewableAsync(new PersonDto { PersonID = -1, RoleID = (int)RoleEnum.SitkaAdmin }, id), "SitkaAdmin sees a Draft WQMP in any jurisdiction.");
            Assert.IsFalse(await IsViewableAsync(new PersonDto { PersonID = -1, RoleID = (int)RoleEnum.Admin }, int.MaxValue), "A nonexistent WQMP is not viewable.");
        }

        [TestMethod]
        public async Task JurisdictionRoles_SeeOnlyTheirJurisdictions()
        {
            var assignment = _dbContext.StormwaterJurisdictionPeople.AsNoTracking()
                .Where(x => x.Person.RoleID == (int)RoleEnum.JurisdictionManager || x.Person.RoleID == (int)RoleEnum.JurisdictionEditor)
                .Select(x => new { x.PersonID, x.Person.RoleID, x.StormwaterJurisdictionID })
                .FirstOrDefault();
            if (assignment == null)
            {
                Assert.Inconclusive("No Jurisdiction Manager or Editor with an assignment in local DB.");
                return;
            }
            var assignedIDs = _dbContext.StormwaterJurisdictionPeople.AsNoTracking()
                .Where(x => x.PersonID == assignment.PersonID).Select(x => x.StormwaterJurisdictionID).ToList();
            var inside = _dbContext.WaterQualityManagementPlans.AsNoTracking()
                .Where(x => x.StormwaterJurisdictionID == assignment.StormwaterJurisdictionID)
                .Select(x => (int?)x.WaterQualityManagementPlanID).FirstOrDefault();
            var outside = _dbContext.WaterQualityManagementPlans.AsNoTracking()
                .Where(x => !assignedIDs.Contains(x.StormwaterJurisdictionID))
                .Select(x => (int?)x.WaterQualityManagementPlanID).FirstOrDefault();
            if (inside == null || outside == null)
            {
                Assert.Inconclusive("Local DB lacks a WQMP inside and one outside the person's jurisdictions.");
                return;
            }
            var person = new PersonDto { PersonID = assignment.PersonID, RoleID = assignment.RoleID };

            await SetStatusAsync(inside.Value, WaterQualityManagementPlanStatusEnum.Draft);
            Assert.IsTrue(await IsViewableAsync(person, inside.Value), "A Manager or Editor sees a Draft WQMP in their jurisdiction.");
            Assert.IsFalse(await IsViewableAsync(person, outside.Value), "A Manager or Editor must not see a WQMP outside their jurisdictions.");
        }

        [TestMethod]
        public async Task DeleteFull_RemovesTheWqmpAndReturnsItsFiles()
        {
            var document = _dbContext.WaterQualityManagementPlanDocuments.AsNoTracking()
                .Select(x => new { x.WaterQualityManagementPlanID, x.FileResourceID, x.FileResource.FileResourceGUID })
                .FirstOrDefault();
            if (document == null)
            {
                Assert.Inconclusive("No WaterQualityManagementPlanDocuments in local DB.");
                return;
            }

            var deletedFiles = await WaterQualityManagementPlans.DeleteAsync(_dbContext, document.WaterQualityManagementPlanID);

            Assert.IsNotNull(deletedFiles);
            CollectionAssert.Contains(deletedFiles.FileResourceGUIDs, document.FileResourceGUID, "The document's blob is handed back for removal.");
            Assert.IsFalse(_dbContext.WaterQualityManagementPlans.Any(x => x.WaterQualityManagementPlanID == document.WaterQualityManagementPlanID), "The WQMP row is gone.");
            Assert.IsFalse(_dbContext.WaterQualityManagementPlanDocuments.Any(x => x.WaterQualityManagementPlanID == document.WaterQualityManagementPlanID), "Its documents are gone.");
            Assert.IsFalse(_dbContext.FileResources.Any(x => x.FileResourceID == document.FileResourceID), "The document's FileResource row is gone.");
            Assert.IsNull(await WaterQualityManagementPlans.DeleteAsync(_dbContext, document.WaterQualityManagementPlanID), "Deleting it again reports no such WQMP.");
        }
    }
}
