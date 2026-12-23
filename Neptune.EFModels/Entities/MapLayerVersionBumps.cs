using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace Neptune.EFModels.Entities;

/// <summary>
/// NPT-1165: tells the map that a layer's data changed, by raising the layer's version in
/// <c>dbo.MapLayerVersion</c>. Map tiles are cached under that version, so a change that doesn't raise it
/// stays invisible until the cache expires.
///
/// Saves that go through the change tracker are covered by <see cref="MapLayerChangeInterceptor"/>.
/// Anything that writes another way (ExecuteUpdate, ExecuteDelete, a stored procedure) must call
/// <see cref="BumpAsync"/> itself.
/// </summary>
public static class MapLayerVersionBumps
{
    /// <summary>The Delineations layer's key. Must equal the name of its MapLayerKey value.</summary>
    public const string Delineations = "Delineations";

    /// <summary>The WaterQualityManagementPlans layer's key. Must equal the name of its MapLayerKey value.</summary>
    public const string WaterQualityManagementPlans = "WaterQualityManagementPlans";

    /// <summary>
    /// The LoadGeneratingUnits layer's key. Must equal the name of its MapLayerKey value. The units are
    /// written by the overlay service, in another process, so nothing here sees those saves: the refresh
    /// job that asks for them raises the version when the overlay returns.
    /// </summary>
    public const string LoadGeneratingUnits = "LoadGeneratingUnits";

    /// <summary>The LandUseBlocks layer's key. Must equal the name of its MapLayerKey value.</summary>
    public const string LandUseBlocks = "LandUseBlocks";

    /// <summary>The OnlandVisualTrashAssessmentAreas layer's key. Must equal the name of its MapLayerKey value.</summary>
    public const string OnlandVisualTrashAssessmentAreas = "OnlandVisualTrashAssessmentAreas";

    /// <summary>
    /// The TrashGeneratingUnits layer's key. Must equal the name of its MapLayerKey value. The units'
    /// shapes are rebuilt nightly by the overlay service, but what the map colours them by is read through
    /// a view over tables people edit all day: land use blocks, BMP and WQMP trash capture, delineations,
    /// OVTA scores. A save to any of those raises this version, as the nightly rebuild does.
    /// </summary>
    public const string TrashGeneratingUnits = "TrashGeneratingUnits";

    /// <summary>
    /// The ParcelsWithWaterQualityManagementPlans layer's key. Must equal the name of its MapLayerKey
    /// value. The layer is the parcels a plan covers, so it changes when a plan's parcels do.
    /// </summary>
    public const string ParcelsWithWaterQualityManagementPlans = "ParcelsWithWaterQualityManagementPlans";

    /// <summary>
    /// Raised once a bump can be seen by other connections, with the layer's key, so a host can drop its
    /// cached versions. A bump made inside a transaction is announced when the transaction commits.
    /// </summary>
    public static event Action<string>? Bumped;

    // Bumps made inside a transaction that hasn't ended yet, by the context that made them.
    private static readonly System.Runtime.CompilerServices.ConditionalWeakTable<DbContext, List<string>> AnnouncedAtCommit = new();

    // Does nothing on a database that doesn't have the table yet, so a save never fails because of the map. The
    // same statement as MapLayerVersions.BumpAsync in the map-layer library: never below the seconds since
    // 2026-12-01, so a database restored from an older backup doesn't reuse versions it already served.
    private const string BumpSql = """
        if object_id('dbo.MapLayerVersion') is not null
        begin
            declare @floor bigint = datediff_big(second, '2026-12-01', getutcdate());
            merge dbo.MapLayerVersion with (holdlock) as target
            using (select {0} as MapLayerKey) as source on target.MapLayerKey = source.MapLayerKey
            when matched then update set [Version] = iif(target.[Version] + 1 > @floor, target.[Version] + 1, @floor), UpdatedAt = getutcdate()
            when not matched then insert (MapLayerKey, [Version], UpdatedAt) values ({0}, @floor, getutcdate());
        end
        """;

    public static async Task BumpAsync(NeptuneDbContext dbContext, string mapLayerKey, CancellationToken cancellationToken = default)
    {
        await dbContext.Database.ExecuteSqlRawAsync(BumpSql, [mapLayerKey], cancellationToken);
        Announce(dbContext, mapLayerKey);
    }

    public static void Bump(NeptuneDbContext dbContext, string mapLayerKey)
    {
        dbContext.Database.ExecuteSqlRaw(BumpSql, mapLayerKey);
        Announce(dbContext, mapLayerKey);
    }

    /// <summary>
    /// Called by <see cref="MapLayerChangeInterceptor"/> when a context's transaction ends: announces the
    /// bumps made in it if it committed, and forgets them if it rolled back.
    /// </summary>
    public static void TransactionEnded(DbContext? dbContext, bool committed)
    {
        if (dbContext == null || !AnnouncedAtCommit.TryGetValue(dbContext, out var keys))
        {
            return;
        }

        AnnouncedAtCommit.Remove(dbContext);
        if (!committed)
        {
            return;
        }

        foreach (var key in keys.Distinct())
        {
            Bumped?.Invoke(key);
        }
    }

    private static void Announce(DbContext dbContext, string mapLayerKey)
    {
        // Inside a transaction nobody else can see the new version yet. A host told now would read the old
        // one again and keep it, so the announcement waits for the commit. A context without the
        // interceptor never hears of the commit; the host's own short cache then covers it.
        if (dbContext.Database.CurrentTransaction != null)
        {
            AnnouncedAtCommit.GetOrCreateValue(dbContext).Add(mapLayerKey);
            return;
        }

        Bumped?.Invoke(mapLayerKey);
    }
}

/// <summary>
/// Raises a map layer's version whenever a save changes a row the layer is drawn from. Registered on the
/// database context, so it applies to every tracked save without each caller having to remember. It also
/// watches the context's transactions, so a bump made inside one is announced when it commits.
/// </summary>
public sealed class MapLayerChangeInterceptor : SaveChangesInterceptor, IDbTransactionInterceptor
{
    public void TransactionCommitted(System.Data.Common.DbTransaction transaction, TransactionEndEventData eventData) =>
        MapLayerVersionBumps.TransactionEnded(eventData.Context, committed: true);

    public Task TransactionCommittedAsync(System.Data.Common.DbTransaction transaction, TransactionEndEventData eventData,
        CancellationToken cancellationToken = default)
    {
        MapLayerVersionBumps.TransactionEnded(eventData.Context, committed: true);
        return Task.CompletedTask;
    }

    public void TransactionRolledBack(System.Data.Common.DbTransaction transaction, TransactionEndEventData eventData) =>
        MapLayerVersionBumps.TransactionEnded(eventData.Context, committed: false);

    public Task TransactionRolledBackAsync(System.Data.Common.DbTransaction transaction, TransactionEndEventData eventData,
        CancellationToken cancellationToken = default)
    {
        MapLayerVersionBumps.TransactionEnded(eventData.Context, committed: false);
        return Task.CompletedTask;
    }

    // Columns of TreatmentBMP that the Delineations layer's view reads or filters on. Whether the BMP is
    // verified decides whether the public sees its delineation.
    private static readonly string[] TreatmentBMPColumnsInDelineationLayer =
    [
        nameof(TreatmentBMP.StormwaterJurisdictionID), nameof(TreatmentBMP.TreatmentBMPTypeID), nameof(TreatmentBMP.ProjectID),
        nameof(TreatmentBMP.InventoryIsVerified),
    ];

    // Columns of WaterQualityManagementPlan that its layer's view reads. The status decides whether the
    // public sees the plan.
    private static readonly string[] WaterQualityManagementPlanColumnsInLayer =
    [
        nameof(WaterQualityManagementPlan.StormwaterJurisdictionID), nameof(WaterQualityManagementPlan.TrashCaptureStatusTypeID),
        nameof(WaterQualityManagementPlan.WaterQualityManagementPlanStatusID),
    ];

    // Columns of LandUseBlock that the LandUseBlocks layer draws from or filters on. Its tiles are a built
    // file, so a column missing here leaves the file showing the old value until some other change.
    private static readonly string[] LandUseBlockColumnsInLayer =
    [
        nameof(LandUseBlock.PriorityLandUseTypeID), nameof(LandUseBlock.StormwaterJurisdictionID), nameof(LandUseBlock.PermitTypeID),
        nameof(LandUseBlock.LandUseBlockGeometry4326),
    ];

    // Columns of OnlandVisualTrashAssessmentArea that its layer draws from or filters on: where it is, and
    // the baseline and progress scores the map can colour it by.
    private static readonly string[] OvtaAreaColumnsInLayer =
    [
        nameof(OnlandVisualTrashAssessmentArea.StormwaterJurisdictionID), nameof(OnlandVisualTrashAssessmentArea.OnlandVisualTrashAssessmentAreaGeometry4326),
        nameof(OnlandVisualTrashAssessmentArea.OnlandVisualTrashAssessmentBaselineScoreID), nameof(OnlandVisualTrashAssessmentArea.OnlandVisualTrashAssessmentProgressScoreID),
    ];

    // An area's score on the map is that of its most recently completed assessment, so these columns of
    // OnlandVisualTrashAssessment decide it: which area, whether it is complete, when, and the score.
    private static readonly string[] OvtaColumnsInAreaLayer =
    [
        nameof(OnlandVisualTrashAssessment.OnlandVisualTrashAssessmentAreaID), nameof(OnlandVisualTrashAssessment.OnlandVisualTrashAssessmentStatusID),
        nameof(OnlandVisualTrashAssessment.OnlandVisualTrashAssessmentScoreID), nameof(OnlandVisualTrashAssessment.CompletedDate),
    ];

    // What the TrashGeneratingUnits layer's view reads from each table to colour a unit. A unit's own row
    // is written by the overlay service and by bulk updates, which report their changes themselves.
    private static readonly string[] LandUseBlockColumnsInTrashLayer =
        [nameof(LandUseBlock.PriorityLandUseTypeID), nameof(LandUseBlock.PermitTypeID), nameof(LandUseBlock.TrashGenerationRate)];

    private static readonly string[] TreatmentBMPColumnsInTrashLayer =
        [nameof(TreatmentBMP.TrashCaptureStatusTypeID), nameof(TreatmentBMP.TrashCaptureEffectiveness)];

    private static readonly string[] WaterQualityManagementPlanColumnsInTrashLayer =
    [
        nameof(WaterQualityManagementPlan.TrashCaptureStatusTypeID), nameof(WaterQualityManagementPlan.TrashCaptureEffectiveness),
        nameof(WaterQualityManagementPlan.WaterQualityManagementPlanStatusID),
    ];

    // A BMP's trash capture only counts for a unit while its delineation is verified.
    private static readonly string[] DelineationColumnsInTrashLayer = [nameof(Delineation.IsVerified), nameof(Delineation.TreatmentBMPID)];

    private static readonly string[] OvtaAreaColumnsInTrashLayer =
    [
        nameof(OnlandVisualTrashAssessmentArea.OnlandVisualTrashAssessmentBaselineScoreID), nameof(OnlandVisualTrashAssessmentArea.OnlandVisualTrashAssessmentProgressScoreID),
    ];

    // The latest completed assessment gives a unit its score, and its progress rate comes from the
    // completed progress assessments.
    private static readonly string[] OvtaColumnsInTrashLayer =
    [
        nameof(OnlandVisualTrashAssessment.OnlandVisualTrashAssessmentAreaID), nameof(OnlandVisualTrashAssessment.OnlandVisualTrashAssessmentStatusID),
        nameof(OnlandVisualTrashAssessment.OnlandVisualTrashAssessmentScoreID), nameof(OnlandVisualTrashAssessment.CompletedDate),
        nameof(OnlandVisualTrashAssessment.IsProgressAssessment),
    ];

    private readonly System.Runtime.CompilerServices.ConditionalWeakTable<DbContext, HashSet<string>> _pending = new();

    public override InterceptionResult<int> SavingChanges(DbContextEventData eventData, InterceptionResult<int> result)
    {
        Collect(eventData.Context);
        return base.SavingChanges(eventData, result);
    }

    public override ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData eventData, InterceptionResult<int> result,
        CancellationToken cancellationToken = default)
    {
        Collect(eventData.Context);
        return base.SavingChangesAsync(eventData, result, cancellationToken);
    }

    public override int SavedChanges(SaveChangesCompletedEventData eventData, int result)
    {
        if (eventData.Context is NeptuneDbContext dbContext)
        {
            foreach (var key in Take(dbContext))
            {
                MapLayerVersionBumps.Bump(dbContext, key);
            }
        }

        return base.SavedChanges(eventData, result);
    }

    public override async ValueTask<int> SavedChangesAsync(SaveChangesCompletedEventData eventData, int result,
        CancellationToken cancellationToken = default)
    {
        if (eventData.Context is NeptuneDbContext dbContext)
        {
            foreach (var key in Take(dbContext))
            {
                await MapLayerVersionBumps.BumpAsync(dbContext, key, cancellationToken);
            }
        }

        return await base.SavedChangesAsync(eventData, result, cancellationToken);
    }

    public override void SaveChangesFailed(DbContextErrorEventData eventData)
    {
        if (eventData.Context != null)
        {
            _pending.Remove(eventData.Context);
        }

        base.SaveChangesFailed(eventData);
    }

    /// <summary>The layers a pending save would change. Public so tests can check the rules without a database.</summary>
    public static HashSet<string> LayersChangedBy(DbContext context)
    {
        var keys = new HashSet<string>();
        foreach (var entry in context.ChangeTracker.Entries())
        {
            if (entry.State is not (EntityState.Added or EntityState.Modified or EntityState.Deleted))
            {
                continue;
            }

            switch (entry.Entity)
            {
                case Delineation:
                    keys.Add(MapLayerVersionBumps.Delineations);
                    break;
                case TreatmentBMP when entry.State == EntityState.Deleted
                                       || (entry.State == EntityState.Modified && TreatmentBMPColumnsInDelineationLayer.Any(x => entry.Property(x).IsModified)):
                    keys.Add(MapLayerVersionBumps.Delineations);
                    break;
                case WaterQualityManagementPlanBoundary:
                    keys.Add(MapLayerVersionBumps.WaterQualityManagementPlans);
                    break;
                case WaterQualityManagementPlan when entry.State != EntityState.Modified
                                                     || WaterQualityManagementPlanColumnsInLayer.Any(x => entry.Property(x).IsModified):
                    keys.Add(MapLayerVersionBumps.WaterQualityManagementPlans);
                    break;
                // A plan gaining or losing a parcel changes which parcels the map shades.
                case WaterQualityManagementPlanParcel:
                    keys.Add(MapLayerVersionBumps.ParcelsWithWaterQualityManagementPlans);
                    break;
                case LandUseBlock when entry.State != EntityState.Modified
                                       || LandUseBlockColumnsInLayer.Any(x => entry.Property(x).IsModified):
                    keys.Add(MapLayerVersionBumps.LandUseBlocks);
                    break;
                case OnlandVisualTrashAssessmentArea when entry.State != EntityState.Modified
                                                          || OvtaAreaColumnsInLayer.Any(x => entry.Property(x).IsModified):
                    keys.Add(MapLayerVersionBumps.OnlandVisualTrashAssessmentAreas);
                    break;
                case OnlandVisualTrashAssessment when entry.State != EntityState.Modified
                                                      || OvtaColumnsInAreaLayer.Any(x => entry.Property(x).IsModified):
                    keys.Add(MapLayerVersionBumps.OnlandVisualTrashAssessmentAreas);
                    break;
            }

            // Asked separately: most of what colours a trash generating unit lives on rows that are also
            // another layer's.
            if (ChangesTrashGeneratingUnits(entry))
            {
                keys.Add(MapLayerVersionBumps.TrashGeneratingUnits);
            }
        }

        return keys;
    }

    /// <summary>Whether a pending change alters what the TrashGeneratingUnits layer draws or how it colours it.</summary>
    private static bool ChangesTrashGeneratingUnits(Microsoft.EntityFrameworkCore.ChangeTracking.EntityEntry entry)
    {
        // A deleted row always counts; a modified one when a column the layer reads changed.
        bool ChangedOrDeleted(string[] columns) =>
            entry.State == EntityState.Deleted || (entry.State == EntityState.Modified && columns.Any(x => entry.Property(x).IsModified));

        return entry.Entity switch
        {
            TrashGeneratingUnit or TrashGeneratingUnit4326 => true,
            // A new block, BMP, plan, delineation or area has no units pointing at it until the next rebuild.
            LandUseBlock => ChangedOrDeleted(LandUseBlockColumnsInTrashLayer),
            TreatmentBMP => ChangedOrDeleted(TreatmentBMPColumnsInTrashLayer),
            WaterQualityManagementPlan => ChangedOrDeleted(WaterQualityManagementPlanColumnsInTrashLayer),
            Delineation => ChangedOrDeleted(DelineationColumnsInTrashLayer),
            OnlandVisualTrashAssessmentArea => ChangedOrDeleted(OvtaAreaColumnsInTrashLayer),
            // A new assessment counts: an upload can add one that is already complete.
            OnlandVisualTrashAssessment => entry.State == EntityState.Added || ChangedOrDeleted(OvtaColumnsInTrashLayer),
            _ => false,
        };
    }

    private void Collect(DbContext? context)
    {
        if (context == null)
        {
            return;
        }

        var keys = LayersChangedBy(context);
        _pending.Remove(context);
        if (keys.Count > 0)
        {
            _pending.Add(context, keys);
        }
    }

    private HashSet<string> Take(DbContext context)
    {
        if (!_pending.TryGetValue(context, out var keys))
        {
            return [];
        }

        _pending.Remove(context);
        return keys;
    }
}
