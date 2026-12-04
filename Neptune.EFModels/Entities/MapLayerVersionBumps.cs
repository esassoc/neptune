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

    /// <summary>Raised after a bump, with the layer's key, so a host can drop its cached versions.</summary>
    public static event Action<string>? Bumped;

    // Does nothing on a database that doesn't have the table yet, so a save never fails because of the map.
    private const string BumpSql = """
        if object_id('dbo.MapLayerVersion') is not null
            merge dbo.MapLayerVersion with (holdlock) as target
            using (select {0} as MapLayerKey) as source on target.MapLayerKey = source.MapLayerKey
            when matched then update set [Version] = target.[Version] + 1, UpdatedAt = getutcdate()
            when not matched then insert (MapLayerKey, [Version], UpdatedAt) values ({0}, 1, getutcdate());
        """;

    public static async Task BumpAsync(NeptuneDbContext dbContext, string mapLayerKey, CancellationToken cancellationToken = default)
    {
        await dbContext.Database.ExecuteSqlRawAsync(BumpSql, [mapLayerKey], cancellationToken);
        Bumped?.Invoke(mapLayerKey);
    }

    public static void Bump(NeptuneDbContext dbContext, string mapLayerKey)
    {
        dbContext.Database.ExecuteSqlRaw(BumpSql, mapLayerKey);
        Bumped?.Invoke(mapLayerKey);
    }
}

/// <summary>
/// Raises a map layer's version whenever a save changes a row the layer is drawn from. Registered on the
/// database context, so it applies to every tracked save without each caller having to remember.
/// </summary>
public sealed class MapLayerChangeInterceptor : SaveChangesInterceptor
{
    // Columns of TreatmentBMP that the Delineations layer's view reads or filters on.
    private static readonly string[] TreatmentBMPColumnsInDelineationLayer =
        [nameof(TreatmentBMP.StormwaterJurisdictionID), nameof(TreatmentBMP.TreatmentBMPTypeID), nameof(TreatmentBMP.ProjectID)];

    // Columns of WaterQualityManagementPlan that its layer's view reads.
    private static readonly string[] WaterQualityManagementPlanColumnsInLayer =
        [nameof(WaterQualityManagementPlan.StormwaterJurisdictionID), nameof(WaterQualityManagementPlan.TrashCaptureStatusTypeID)];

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
            }
        }

        return keys;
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
