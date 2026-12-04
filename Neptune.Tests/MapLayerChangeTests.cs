using System;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Neptune.EFModels.Entities;
using Neptune.MapLayers.Kit;
using Neptune.MapLayers.Layers;

namespace Neptune.Tests;

/// <summary>
/// How the map learns that a layer's data changed: saves through the database context raise the layer's
/// version by themselves, and the version rolls back with the save. Writes are made inside a transaction
/// that is rolled back.
/// </summary>
[TestClass]
public class MapLayerChangeTests
{
    private static NeptuneDbContext Context(bool withInterceptor)
    {
        var builder = new DbContextOptionsBuilder<NeptuneDbContext>();
        builder.UseSqlServer(TestDatabase.ConnectionString, x => x.UseNetTopologySuite());
        if (withInterceptor)
        {
            builder.AddInterceptors(new MapLayerChangeInterceptor());
        }

        return new NeptuneDbContext(builder.Options);
    }

    private static Task<long> VersionAsync(NeptuneDbContext dbContext) =>
        MapLayerVersions.ReadCurrentAsync(dbContext.Database.GetDbConnection(), MapLayerKey.Delineations, dbContext.Database.CurrentTransaction?.GetDbTransaction());

    [TestMethod]
    public void LayerKeysUsedByTheDataLayerMatchTheMapLayerKeys()
    {
        // Neptune.EFModels can't reference the map-layer library, so it names the layer by string.
        Assert.AreEqual(nameof(MapLayerKey.Delineations), MapLayerVersionBumps.Delineations);
        Assert.AreEqual(nameof(MapLayerKey.WaterQualityManagementPlans), MapLayerVersionBumps.WaterQualityManagementPlans);
    }

    [TestMethod]
    public async Task ChangingAWqmpCountsOnlyWhenItTouchesWhatTheLayerReads()
    {
        await using var dbContext = Context(withInterceptor: false);
        var plan = await dbContext.WaterQualityManagementPlans.FirstOrDefaultAsync();
        var boundary = await dbContext.WaterQualityManagementPlanBoundaries.FirstOrDefaultAsync();
        if (plan == null || boundary == null)
        {
            Assert.Inconclusive("This database has no WQMPs with boundaries.");
        }

        plan!.WaterQualityManagementPlanName += " (renamed)";
        Assert.AreEqual(0, MapLayerChangeInterceptor.LayersChangedBy(dbContext).Count, "The plan's name isn't in the map tiles.");

        plan.StormwaterJurisdictionID += 1;
        CollectionAssert.Contains(MapLayerChangeInterceptor.LayersChangedBy(dbContext).ToList(), MapLayerVersionBumps.WaterQualityManagementPlans);

        await using var other = Context(withInterceptor: false);
        var tracked = await other.WaterQualityManagementPlanBoundaries.FirstAsync();
        other.Entry(tracked).State = EntityState.Modified;
        CollectionAssert.Contains(MapLayerChangeInterceptor.LayersChangedBy(other).ToList(), MapLayerVersionBumps.WaterQualityManagementPlans,
            "Any change to a boundary is a change to the layer.");
    }

    [TestMethod]
    public async Task ChangingADelineationIsAChangeToTheDelineationsLayer()
    {
        await using var dbContext = Context(withInterceptor: false);
        var delineation = await dbContext.Delineations.FirstOrDefaultAsync();
        if (delineation == null)
        {
            Assert.Inconclusive("This database has no delineations.");
        }

        Assert.AreEqual(0, MapLayerChangeInterceptor.LayersChangedBy(dbContext).Count, "Nothing is changed yet.");

        delineation!.IsVerified = !delineation.IsVerified;

        CollectionAssert.Contains(MapLayerChangeInterceptor.LayersChangedBy(dbContext).ToList(), MapLayerVersionBumps.Delineations);
    }

    [TestMethod]
    public async Task ChangingABmpCountsOnlyWhenItTouchesWhatTheLayerReads()
    {
        await using var dbContext = Context(withInterceptor: false);
        var treatmentBMP = await dbContext.TreatmentBMPs.FirstOrDefaultAsync();
        if (treatmentBMP == null)
        {
            Assert.Inconclusive("This database has no treatment BMPs.");
        }

        treatmentBMP!.TreatmentBMPName += " (renamed)";
        Assert.AreEqual(0, MapLayerChangeInterceptor.LayersChangedBy(dbContext).Count, "The BMP's name isn't in the delineation tiles.");

        treatmentBMP.StormwaterJurisdictionID += 1;
        CollectionAssert.Contains(MapLayerChangeInterceptor.LayersChangedBy(dbContext).ToList(), MapLayerVersionBumps.Delineations,
            "The delineation tiles carry the BMP's jurisdiction.");
    }

    [TestMethod]
    public async Task SavingADelineationRaisesTheLayersVersionAndRollsBackWithTheSave()
    {
        await using var dbContext = Context(withInterceptor: true);
        long before;
        await using (var transaction = await dbContext.Database.BeginTransactionAsync())
        {
            var delineation = await dbContext.Delineations.FirstOrDefaultAsync();
            if (delineation == null)
            {
                Assert.Inconclusive("This database has no delineations.");
            }

            before = await VersionAsync(dbContext);
            var announced = 0;
            void OnBumped(string key) => announced += key == MapLayerVersionBumps.Delineations ? 1 : 0;
            MapLayerVersionBumps.Bumped += OnBumped;
            try
            {
                delineation!.DateLastModified = DateTime.UtcNow;
                await dbContext.SaveChangesAsync();

                Assert.AreEqual(before + 1, await VersionAsync(dbContext));
                Assert.AreEqual(1, announced, "The host is told, so it can drop its cached version.");

                // A save that changes nothing the layer reads leaves the version alone.
                var treatmentBMP = await dbContext.TreatmentBMPs.FirstAsync();
                treatmentBMP.TreatmentBMPName += " ";
                await dbContext.SaveChangesAsync();
                Assert.AreEqual(before + 1, await VersionAsync(dbContext));

                // A write that goes round the change tracker has to say so itself.
                await MapLayerVersionBumps.BumpAsync(dbContext, MapLayerVersionBumps.Delineations);
                Assert.AreEqual(before + 2, await VersionAsync(dbContext));
            }
            finally
            {
                MapLayerVersionBumps.Bumped -= OnBumped;
                await transaction.RollbackAsync();
            }
        }

        Assert.AreEqual(before, await VersionAsync(dbContext), "The version went back with the rolled-back save.");
    }
}
