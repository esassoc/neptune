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
        Assert.AreEqual(nameof(MapLayerKey.LoadGeneratingUnits), MapLayerVersionBumps.LoadGeneratingUnits);
        Assert.AreEqual(nameof(MapLayerKey.LandUseBlocks), MapLayerVersionBumps.LandUseBlocks);
        Assert.AreEqual(nameof(MapLayerKey.OnlandVisualTrashAssessmentAreas), MapLayerVersionBumps.OnlandVisualTrashAssessmentAreas);
        Assert.AreEqual(nameof(MapLayerKey.TrashGeneratingUnits), MapLayerVersionBumps.TrashGeneratingUnits);
        Assert.AreEqual(nameof(MapLayerKey.ParcelsWithWaterQualityManagementPlans), MapLayerVersionBumps.ParcelsWithWaterQualityManagementPlans);
    }

    [TestMethod]
    public async Task WhatColoursATrashGeneratingUnitIsAChangeToItsLayerWhereverItIsSaved()
    {
        // A unit's colour on the trash map is read through a view over these tables, so a save to any of
        // them has to raise the TrashGeneratingUnits version, or the map keeps drawing the old colour.
        async Task<bool> Changes(Func<NeptuneDbContext, Task<bool>> change)
        {
            await using var dbContext = Context(withInterceptor: false);
            if (!await change(dbContext))
            {
                Assert.Inconclusive("This database lacks a row this test needs.");
            }

            return MapLayerChangeInterceptor.LayersChangedBy(dbContext).Contains(MapLayerVersionBumps.TrashGeneratingUnits);
        }

        Assert.IsTrue(await Changes(async db =>
        {
            var block = await db.LandUseBlocks.FirstOrDefaultAsync();
            if (block != null) block.TrashGenerationRate = (block.TrashGenerationRate ?? 0) + 1;
            return block != null;
        }), "A block's trash generation rate is its units' baseline loading rate.");

        Assert.IsFalse(await Changes(async db =>
        {
            var block = await db.LandUseBlocks.FirstOrDefaultAsync();
            if (block != null) block.LandUseDescription += " (edited)";
            return block != null;
        }), "A block's description colours nothing.");

        Assert.IsTrue(await Changes(async db =>
        {
            var treatmentBMP = await db.TreatmentBMPs.FirstOrDefaultAsync();
            if (treatmentBMP != null) treatmentBMP.TrashCaptureStatusTypeID = treatmentBMP.TrashCaptureStatusTypeID == 1 ? 2 : 1;
            return treatmentBMP != null;
        }), "A BMP's trash capture status is its units' status.");

        Assert.IsFalse(await Changes(async db =>
        {
            var treatmentBMP = await db.TreatmentBMPs.FirstOrDefaultAsync();
            if (treatmentBMP != null) treatmentBMP.Notes += " (edited)";
            return treatmentBMP != null;
        }), "A BMP's notes colour nothing.");

        Assert.IsTrue(await Changes(async db =>
        {
            var plan = await db.WaterQualityManagementPlans.FirstOrDefaultAsync();
            if (plan != null) plan.TrashCaptureEffectiveness = (plan.TrashCaptureEffectiveness ?? 0) + 1;
            return plan != null;
        }), "A plan's trash capture effectiveness sets its units' loading rate.");

        Assert.IsTrue(await Changes(async db =>
        {
            var delineation = await db.Delineations.FirstOrDefaultAsync();
            if (delineation != null) delineation.IsVerified = !delineation.IsVerified;
            return delineation != null;
        }), "A BMP's trash capture counts only while its delineation is verified.");

        Assert.IsTrue(await Changes(async db =>
        {
            var area = await db.OnlandVisualTrashAssessmentAreas.FirstOrDefaultAsync();
            if (area != null) area.OnlandVisualTrashAssessmentBaselineScoreID = (area.OnlandVisualTrashAssessmentBaselineScoreID ?? 0) + 1;
            return area != null;
        }), "An area's baseline score sets its units' loading rate.");

        Assert.IsTrue(await Changes(async db =>
        {
            var assessment = await db.OnlandVisualTrashAssessments.FirstOrDefaultAsync();
            if (assessment != null) assessment.OnlandVisualTrashAssessmentScoreID = (assessment.OnlandVisualTrashAssessmentScoreID ?? 0) + 1;
            return assessment != null;
        }), "The latest completed assessment gives the units in its area their score.");

        Assert.IsFalse(await Changes(async db =>
        {
            var assessment = await db.OnlandVisualTrashAssessments.FirstOrDefaultAsync();
            if (assessment != null) assessment.Notes += " (edited)";
            return assessment != null;
        }), "An assessment's notes colour nothing.");
    }

    [TestMethod]
    public async Task APlanGainingOrLosingAParcelIsAChangeToTheParcelsWithPlansLayer()
    {
        await using var dbContext = Context(withInterceptor: false);
        var planParcel = await dbContext.WaterQualityManagementPlanParcels.FirstOrDefaultAsync();
        if (planParcel == null)
        {
            Assert.Inconclusive("This database has no plan with a parcel.");
        }

        Assert.IsFalse(MapLayerChangeInterceptor.LayersChangedBy(dbContext).Contains(MapLayerVersionBumps.ParcelsWithWaterQualityManagementPlans),
            "Reading a plan's parcels changes nothing.");

        dbContext.WaterQualityManagementPlanParcels.Remove(planParcel);
        Assert.IsTrue(MapLayerChangeInterceptor.LayersChangedBy(dbContext).Contains(MapLayerVersionBumps.ParcelsWithWaterQualityManagementPlans),
            "A parcel a plan no longer covers is no longer shaded.");

        dbContext.ChangeTracker.Clear();
        dbContext.WaterQualityManagementPlanParcels.Add(new WaterQualityManagementPlanParcel
        {
            WaterQualityManagementPlanID = planParcel.WaterQualityManagementPlanID, ParcelID = planParcel.ParcelID,
        });
        Assert.IsTrue(MapLayerChangeInterceptor.LayersChangedBy(dbContext).Contains(MapLayerVersionBumps.ParcelsWithWaterQualityManagementPlans),
            "A parcel a plan newly covers is shaded.");
    }

    [TestMethod]
    public async Task AParcelsAddressIsReadByItsID_AndAnUnknownIDHasNone()
    {
        // The parcel layer is readable without signing in and carries no address; the pages that list a
        // clicked parcel's address read it through this lookup, behind the signed-in parcel endpoint.
        await using var dbContext = Context(withInterceptor: false);
        var known = await dbContext.Parcels.AsNoTracking().Where(x => x.ParcelAddress != null).OrderBy(x => x.ParcelID).FirstAsync();

        var parcel = await Parcels.GetByIDAsDisplayDtoAsync(dbContext, known.ParcelID);

        Assert.IsNotNull(parcel);
        Assert.AreEqual(known.ParcelID, parcel.ParcelID);
        Assert.AreEqual(known.ParcelNumber, parcel.ParcelNumber);
        Assert.AreEqual(known.ParcelAddress, parcel.ParcelAddress);
        Assert.IsNull(await Parcels.GetByIDAsDisplayDtoAsync(dbContext, -1));
    }

    [TestMethod]
    public async Task ChangingALandUseBlockCountsOnlyWhenItTouchesWhatTheLayerReads()
    {
        await using var dbContext = Context(withInterceptor: false);
        var block = await dbContext.LandUseBlocks.FirstOrDefaultAsync();
        if (block == null)
        {
            Assert.Inconclusive("This database has no land use blocks.");
        }

        block!.LandUseDescription += " (edited)";
        Assert.AreEqual(0, MapLayerChangeInterceptor.LayersChangedBy(dbContext).Count, "The description isn't in the map tiles.");

        block.PriorityLandUseTypeID = (block.PriorityLandUseTypeID ?? 0) + 1;
        CollectionAssert.Contains(MapLayerChangeInterceptor.LayersChangedBy(dbContext).ToList(), MapLayerVersionBumps.LandUseBlocks,
            "A block is coloured by its priority land use type.");
    }

    [TestMethod]
    public async Task ChangingAnyColumnInALandUseBlockTileIsAChangeToTheLayer()
    {
        // The layer is served from a built file, which is rebuilt only when its version is raised. A tile
        // column whose change doesn't raise it (the permit type, which the trash map colours blocks by, once
        // didn't) leaves the file showing the old value.
        var tileColumns = NeptuneMapLayers.CreateRegistry().Get(MapLayerKey.LandUseBlocks).TileAttributes.Where(x => x != "LandUseBlockID").ToList();
        Assert.IsTrue(tileColumns.Contains(nameof(LandUseBlock.PermitTypeID)));

        foreach (var column in tileColumns)
        {
            await using var dbContext = Context(withInterceptor: false);
            var block = await dbContext.LandUseBlocks.FirstOrDefaultAsync();
            if (block == null)
            {
                Assert.Inconclusive("This database has no land use blocks.");
            }

            dbContext.Entry(block!).Property(column).IsModified = true;
            CollectionAssert.Contains(MapLayerChangeInterceptor.LayersChangedBy(dbContext).ToList(), MapLayerVersionBumps.LandUseBlocks,
                $"A change to {column} must rebuild the land use block tiles.");
        }
    }

    [TestMethod]
    public async Task ChangingAnOvtaAreaOrAnAssessmentCountsOnlyWhenItTouchesWhatTheAreaLayerReads()
    {
        await using var dbContext = Context(withInterceptor: false);
        var area = await dbContext.OnlandVisualTrashAssessmentAreas.FirstOrDefaultAsync();
        var assessment = await dbContext.OnlandVisualTrashAssessments.FirstOrDefaultAsync();
        if (area == null || assessment == null)
        {
            Assert.Inconclusive("This database has no OVTA areas with assessments.");
        }

        area!.AssessmentAreaDescription += " (edited)";
        assessment!.Notes += " (edited)";
        Assert.AreEqual(0, MapLayerChangeInterceptor.LayersChangedBy(dbContext).Count, "Neither the description nor an assessment's notes are in the map tiles.");

        assessment.OnlandVisualTrashAssessmentScoreID = (assessment.OnlandVisualTrashAssessmentScoreID ?? 0) + 1;
        CollectionAssert.Contains(MapLayerChangeInterceptor.LayersChangedBy(dbContext).ToList(), MapLayerVersionBumps.OnlandVisualTrashAssessmentAreas,
            "An area's score on the map is its latest completed assessment's.");

        await using var other = Context(withInterceptor: false);
        var moved = await other.OnlandVisualTrashAssessmentAreas.FirstAsync();
        moved.StormwaterJurisdictionID += 1;
        CollectionAssert.Contains(MapLayerChangeInterceptor.LayersChangedBy(other).ToList(), MapLayerVersionBumps.OnlandVisualTrashAssessmentAreas);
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

        await using var promoted = Context(withInterceptor: false);
        var statusChanged = await promoted.WaterQualityManagementPlans.FirstAsync();
        statusChanged.WaterQualityManagementPlanStatusID = statusChanged.WaterQualityManagementPlanStatusID == (int)WaterQualityManagementPlanStatusEnum.Active
            ? (int)WaterQualityManagementPlanStatusEnum.Inactive
            : (int)WaterQualityManagementPlanStatusEnum.Active;
        CollectionAssert.Contains(MapLayerChangeInterceptor.LayersChangedBy(promoted).ToList(), MapLayerVersionBumps.WaterQualityManagementPlans,
            "The plan's status decides whether the public sees it.");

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

        await using var other = Context(withInterceptor: false);
        var verified = await other.TreatmentBMPs.FirstAsync();
        verified.InventoryIsVerified = !verified.InventoryIsVerified;
        CollectionAssert.Contains(MapLayerChangeInterceptor.LayersChangedBy(other).ToList(), MapLayerVersionBumps.Delineations,
            "Whether the BMP is verified decides whether the public sees its delineation.");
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

                var afterSave = await VersionAsync(dbContext);
                Assert.IsTrue(afterSave > before);
                Assert.AreEqual(0, announced, "Nobody else can see the new version before the commit, so the host isn't told yet.");

                // A save that changes nothing the layer reads leaves the version alone.
                var treatmentBMP = await dbContext.TreatmentBMPs.FirstAsync();
                treatmentBMP.TreatmentBMPName += " ";
                await dbContext.SaveChangesAsync();
                Assert.AreEqual(afterSave, await VersionAsync(dbContext));

                // A write that goes round the change tracker has to say so itself.
                await MapLayerVersionBumps.BumpAsync(dbContext, MapLayerVersionBumps.Delineations);
                Assert.IsTrue(await VersionAsync(dbContext) > afterSave);
            }
            finally
            {
                MapLayerVersionBumps.Bumped -= OnBumped;
                await transaction.RollbackAsync();
            }
        }

        Assert.AreEqual(before, await VersionAsync(dbContext), "The version went back with the rolled-back save.");
    }

    // A key no layer has, so the rows these tests commit touch nothing the map reads. Removed afterwards.
    private const string ThrowawayKey = "MapLayerChangeTestsThrowaway";

    private static Task RemoveThrowawayRowAsync(NeptuneDbContext dbContext) =>
        dbContext.Database.ExecuteSqlRawAsync("delete from dbo.MapLayerVersion where MapLayerKey = {0}", ThrowawayKey);

    [TestMethod]
    public async Task ABumpInsideATransactionIsAnnouncedWhenItCommitsAndNotBefore()
    {
        await using var dbContext = Context(withInterceptor: true);
        var announced = 0;
        void OnBumped(string key) => announced += key == ThrowawayKey ? 1 : 0;
        MapLayerVersionBumps.Bumped += OnBumped;
        try
        {
            await using (var transaction = await dbContext.Database.BeginTransactionAsync())
            {
                await MapLayerVersionBumps.BumpAsync(dbContext, ThrowawayKey);
                await MapLayerVersionBumps.BumpAsync(dbContext, ThrowawayKey);
                Assert.AreEqual(0, announced, "A host told now would read the old version again and keep it.");

                await transaction.CommitAsync();
            }

            Assert.AreEqual(1, announced, "Told once at the commit, however many bumps the transaction made.");

            await using (var transaction = await dbContext.Database.BeginTransactionAsync())
            {
                await MapLayerVersionBumps.BumpAsync(dbContext, ThrowawayKey);
                await transaction.RollbackAsync();
            }

            Assert.AreEqual(1, announced, "A bump that was rolled back never happened.");

            await MapLayerVersionBumps.BumpAsync(dbContext, ThrowawayKey);
            Assert.AreEqual(2, announced, "Outside a transaction the bump is visible at once, and so is announced at once.");
        }
        finally
        {
            MapLayerVersionBumps.Bumped -= OnBumped;
            await RemoveThrowawayRowAsync(dbContext);
        }
    }

    [TestMethod]
    public async Task DeletingABmpOrChangingItsTypeRaisesTheDelineationsVersion()
    {
        // Both write round the change tracker (ExecuteDelete, a stored procedure), so each says so itself.
        await using var dbContext = Context(withInterceptor: true);
        await using var transaction = await dbContext.Database.BeginTransactionAsync();
        try
        {
            var treatmentBMP = await dbContext.TreatmentBMPs
                .Where(x => x.ProjectID == null && x.Delineation != null)
                .OrderBy(x => x.TreatmentBMPID)
                .FirstOrDefaultAsync();
            if (treatmentBMP == null)
            {
                Assert.Inconclusive("This database has no treatment BMP with a delineation.");
            }

            var before = await VersionAsync(dbContext);
            await TreatmentBMPs.UpdateTypeAsync(dbContext, treatmentBMP!.TreatmentBMPID,
                new Neptune.Models.DataTransferObjects.TreatmentBMPTypeUpdateDto { TreatmentBMPTypeID = treatmentBMP.TreatmentBMPTypeID }, null);
            var afterTypeChange = await VersionAsync(dbContext);
            Assert.IsTrue(afterTypeChange > before, "The tiles carry whether the BMP's type is modeled.");

            await treatmentBMP.DeleteFull(dbContext);
            Assert.IsTrue(await VersionAsync(dbContext) > afterTypeChange, "The BMP's delineation went with it.");
        }
        finally
        {
            await transaction.RollbackAsync();
        }
    }

    [TestMethod]
    public async Task AWqmpBoundarySqlServerCallsInvalidDoesNotFailASpatialReadOfTheLayer()
    {
        await using var dbContext = Context(withInterceptor: false);
        await using var transaction = await dbContext.Database.BeginTransactionAsync();
        try
        {
            var boundary = await dbContext.WaterQualityManagementPlanBoundaries.AsNoTracking()
                .Where(x => x.Geometry4326 != null)
                .OrderBy(x => x.WaterQualityManagementPlanID)
                .FirstOrDefaultAsync();
            if (boundary == null)
            {
                Assert.Inconclusive("This database has no WQMP boundaries.");
            }

            // A bow tie: readable, and invalid as far as SQL Server is concerned.
            await dbContext.Database.ExecuteSqlRawAsync(
                "update dbo.WaterQualityManagementPlanBoundary set Geometry4326 = geometry::STGeomFromText('POLYGON((-117.9 33.6, -117.8 33.7, -117.8 33.6, -117.9 33.7, -117.9 33.6))', 4326) where WaterQualityManagementPlanID = {0}",
                boundary!.WaterQualityManagementPlanID);

            // The spatial test the tile read makes, over an area that takes in the bad shape. Without the
            // view's guard this throws error 24144 and the whole read fails.
            var withShape = await dbContext.Database.SqlQueryRaw<int>("""
                select count(*) as Value from dbo.vMapLayerWaterQualityManagementPlan
                where WaterQualityManagementPlanGeometry.STIntersects(geometry::STGeomFromText('POLYGON((-118 33.5, -117.7 33.5, -117.7 33.8, -118 33.8, -118 33.5))', 4326)) = 1
                """).SingleAsync();
            Assert.IsTrue(withShape >= 0);

            var stillListed = await dbContext.Database.SqlQueryRaw<int>(
                "select count(*) as Value from dbo.vMapLayerWaterQualityManagementPlan where WaterQualityManagementPlanID = {0} and WaterQualityManagementPlanGeometry is null",
                boundary.WaterQualityManagementPlanID).SingleAsync();
            Assert.AreEqual(1, stillListed, "The plan stays in the view, without a shape, until its boundary is repaired.");
        }
        finally
        {
            await transaction.RollbackAsync();
        }
    }
}
