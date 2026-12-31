using System;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Neptune.EFModels.Entities;
using Neptune.Models.DataTransferObjects;
using Neptune.Tests.Helpers;

namespace Neptune.Tests
{
    /// <summary>
    /// NPT-1147 — the per-jurisdiction lock Simple Visit Forms writes run under, as the API uses it:
    /// with no surrounding transaction, so <see cref="SimpleVisitForms.RunLockedAsync{T}"/> opens,
    /// commits and rolls back its own. (SimpleVisitFormTests wraps every test in a transaction, which
    /// only reaches the "join the caller's transaction" branch.) These tests commit, so each works
    /// in a jurisdiction that has no forms and removes what it wrote.
    /// </summary>
    [TestClass]
    public class SimpleVisitFormLockTests
    {
        private const int Maintenance = (int)SimpleVisitFormTypeEnum.SimpleMaintenance;

        private int _personID;
        private int _jurisdictionID;

        private static NeptuneDbContext GetDbContext()
        {
            var optionsBuilder = new DbContextOptionsBuilder<NeptuneDbContext>();
            optionsBuilder.UseSqlServer(TestDatabase.ConnectionString, x => x.UseNetTopologySuite());
            return new NeptuneDbContext(optionsBuilder.Options);
        }

        [TestInitialize]
        public void Setup()
        {
            using var dbContext = GetDbContext();
            // The last such jurisdiction: SimpleVisitFormTests works in the first two.
            var jurisdictionID = dbContext.StormwaterJurisdictions.AsNoTracking()
                .Where(x => !dbContext.SimpleVisitForms.Any(y => y.StormwaterJurisdictionID == x.StormwaterJurisdictionID))
                .OrderByDescending(x => x.StormwaterJurisdictionID).Select(x => (int?)x.StormwaterJurisdictionID).FirstOrDefault();
            if (jurisdictionID == null)
            {
                Assert.Inconclusive("These tests need a stormwater jurisdiction with no Simple Visit Forms.");
            }
            _jurisdictionID = jurisdictionID!.Value;
            _personID = dbContext.People.AsNoTracking().OrderBy(x => x.PersonID).Select(x => x.PersonID).First();
        }

        [TestCleanup]
        public void Cleanup()
        {
            using var dbContext = GetDbContext();
            dbContext.SimpleVisitForms.Where(x => x.StormwaterJurisdictionID == _jurisdictionID).ExecuteDelete();
        }

        [TestMethod]
        public async Task SaveDraft_WithNoSurroundingTransaction_CommitsAndLeavesNoneOpen()
        {
            await using var dbContext = GetDbContext();

            var saved = await SimpleVisitForms.SaveDraftAsync(dbContext, _jurisdictionID, Maintenance, new SimpleVisitFormUpsertDto(), _personID);

            Assert.AreEqual(0, saved.Errors.Count);
            Assert.IsNull(dbContext.Database.CurrentTransaction);
            await using var otherConnection = GetDbContext();
            Assert.IsNotNull(await SimpleVisitForms.GetDraftAsync(otherConnection, _jurisdictionID, Maintenance), "Another connection sees the draft, so it was committed.");

            Assert.IsTrue(await SimpleVisitForms.DiscardDraftAsync(dbContext, _jurisdictionID, Maintenance));
            Assert.IsNull(await SimpleVisitForms.GetDraftAsync(otherConnection, _jurisdictionID, Maintenance));
            Assert.IsFalse(await SimpleVisitForms.DiscardDraftAsync(dbContext, _jurisdictionID, Maintenance), "Discarding again finds nothing; it doesn't fail.");
        }

        [TestMethod]
        public async Task RunLocked_WhenTheWorkFails_WritesNothingAndReleasesTheLock()
        {
            await using var dbContext = GetDbContext();

            await Assert.ThrowsExactlyAsync<InvalidOperationException>(() => SimpleVisitForms.RunLockedAsync<bool>(dbContext, _jurisdictionID, async () =>
            {
                await SimpleVisitForms.UpsertDraftAsync(dbContext, _jurisdictionID, Maintenance, new SimpleVisitFormUpsertDto(), _personID);
                throw new InvalidOperationException("after the write");
            }));

            Assert.IsNull(dbContext.Database.CurrentTransaction);
            await using var otherConnection = GetDbContext();
            Assert.IsNull(await SimpleVisitForms.GetDraftAsync(otherConnection, _jurisdictionID, Maintenance), "The write was rolled back.");
            // Would wait 30 seconds and throw if the failed call still held the lock.
            Assert.IsTrue(await SimpleVisitForms.RunLockedAsync(otherConnection, _jurisdictionID, () => Task.FromResult(true)));
        }

        [TestMethod]
        public async Task RunLocked_WhenTheLockIsNotGrantedInTime_SaysBusyAndWritesNothing()
        {
            await using var first = GetDbContext();
            await using var second = GetDbContext();
            var firstHasTheLock = new TaskCompletionSource();
            var letTheFirstFinish = new TaskCompletionSource();
            var firstWork = SimpleVisitForms.RunLockedAsync(first, _jurisdictionID, async () =>
            {
                firstHasTheLock.SetResult();
                await letTheFirstFinish.Task;
                return true;
            });
            await firstHasTheLock.Task;

            try
            {
                var ranTheWork = false;
                await Assert.ThrowsExactlyAsync<SimpleVisitFormsBusyException>(() => SimpleVisitForms.RunLockedAsync(second, _jurisdictionID, () =>
                {
                    ranTheWork = true;
                    return Task.FromResult(true);
                }, lockTimeoutMilliseconds: 200));
                Assert.IsFalse(ranTheWork);
                Assert.IsNull(second.Database.CurrentTransaction);
            }
            finally
            {
                letTheFirstFinish.SetResult();
                await firstWork;
            }
        }

        [TestMethod]
        public async Task RunLocked_MakesASecondWriterWaitForTheFirst()
        {
            await using var first = GetDbContext();
            await using var second = GetDbContext();
            var firstHasTheLock = new TaskCompletionSource();
            var letTheFirstFinish = new TaskCompletionSource();

            var firstWork = SimpleVisitForms.RunLockedAsync(first, _jurisdictionID, async () =>
            {
                firstHasTheLock.SetResult();
                await letTheFirstFinish.Task;
                return true;
            });
            await firstHasTheLock.Task;

            var secondWork = Task.Run(() => SimpleVisitForms.SaveDraftAsync(second, _jurisdictionID, Maintenance, new SimpleVisitFormUpsertDto(), _personID));
            var finishedEarly = await Task.WhenAny(secondWork, Task.Delay(TimeSpan.FromSeconds(1))) == secondWork;
            Assert.IsFalse(finishedEarly, "The second writer must wait while the first holds the lock.");

            letTheFirstFinish.SetResult();
            await firstWork;
            var saved = await secondWork;
            Assert.AreEqual(0, saved.Errors.Count, "Once the first is done, the second goes ahead.");
        }
    }
}
