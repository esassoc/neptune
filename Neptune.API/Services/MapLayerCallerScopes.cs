using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;
using Neptune.EFModels.Entities;
using Neptune.MapLayers.Kit;
using Neptune.MapLayers.Layers;
using Neptune.Models.DataTransferObjects;

namespace Neptune.API.Services;

/// <summary>
/// NPT-1165: which rows of the app's map layers a caller may read (<see cref="MapLayerOptions.ResolveScope"/>).
/// Data that belongs to a jurisdiction goes to the people of that jurisdiction:
/// <list type="bullet">
/// <item>Admins and Sitka Admins read every jurisdiction's rows.</item>
/// <item>Jurisdiction Managers and Editors read the rows of the jurisdictions they are assigned to, and no others.</item>
/// <item>
/// Signed-out visitors and Unassigned users read what each jurisdiction's public settings show them, as the
/// BMP and WQMP lists do: the delineations of verified BMPs where the jurisdiction shows its verified BMPs,
/// and active (and, where the jurisdiction shows them, inactive) WQMPs, never a draft. The trash layers (OVTA
/// areas, trash generating units, land use blocks) follow the BMP setting: a jurisdiction that shows its
/// verified BMPs shows all its trash layers' rows, as the trash home map always has.
/// </item>
/// </list>
/// Other layers (parcels, regional subbasins, jurisdictions and the like) belong to no one jurisdiction and are
/// read whole by anyone.
///
/// What a caller may read is looked up at most every <see cref="CacheLifetime"/>, so a change to a person's
/// jurisdictions or to a jurisdiction's public settings reaches the maps within that time. Each scope's key
/// holds the jurisdictions it allows, so such a change also gives the caller new tile URLs and new cache entries.
/// </summary>
public sealed class MapLayerCallerScopes : IDisposable
{
    public const string JurisdictionColumn = "StormwaterJurisdictionID";

    public static readonly TimeSpan CacheLifetime = TimeSpan.FromSeconds(30);

    /// <summary>The layers whose rows belong to a jurisdiction, each with a StormwaterJurisdictionID column.</summary>
    public static readonly IReadOnlySet<MapLayerKey> LimitedLayers = new HashSet<MapLayerKey>
    {
        MapLayerKey.Delineations,
        MapLayerKey.WaterQualityManagementPlans,
        MapLayerKey.OnlandVisualTrashAssessmentAreas,
        MapLayerKey.TrashGeneratingUnits,
        MapLayerKey.LandUseBlocks,
    };

    private readonly MemoryCache _cache = new(new MemoryCacheOptions());

    /// <summary>For <see cref="MapLayerOptions.ResolveScope"/>.</summary>
    public static Task<MapLayerScope?> ResolveAsync(HttpContext context, MapLayer layer, CancellationToken cancellationToken) =>
        context.RequestServices.GetRequiredService<MapLayerCallerScopes>().ScopeAsync(context, layer, cancellationToken);

    public async Task<MapLayerScope?> ScopeAsync(HttpContext context, MapLayer layer, CancellationToken cancellationToken)
    {
        if (!LimitedLayers.Contains(layer.Key))
        {
            return null;
        }

        return ScopeFor(layer.Key, await CallerAsync(context, cancellationToken));
    }

    /// <summary>What a caller may read, as far as the map layers are concerned.</summary>
    /// <param name="IsAdministrator">Reads every jurisdiction's rows.</param>
    /// <param name="AssignedJurisdictionIDs">A Jurisdiction Manager's or Editor's jurisdictions; null for anyone else.</param>
    /// <param name="Public">Each jurisdiction's public settings, for a signed-out visitor or Unassigned user; null for anyone else.</param>
    public sealed record Caller(bool IsAdministrator, IReadOnlyList<int>? AssignedJurisdictionIDs, PublicVisibility? Public);

    /// <summary>The jurisdictions whose rows the public may see, by what their settings show.</summary>
    /// <param name="VerifiedBMPJurisdictionIDs">Show their verified BMPs.</param>
    /// <param name="ActiveWQMPJurisdictionIDs">Show their active WQMPs.</param>
    /// <param name="InactiveWQMPJurisdictionIDs">Show their inactive WQMPs as well.</param>
    public sealed record PublicVisibility(IReadOnlyList<int> VerifiedBMPJurisdictionIDs, IReadOnlyList<int> ActiveWQMPJurisdictionIDs,
        IReadOnlyList<int> InactiveWQMPJurisdictionIDs);

    /// <summary>The rows of a limited layer a caller may read.</summary>
    public static MapLayerScope ScopeFor(MapLayerKey layer, Caller caller)
    {
        if (caller.IsAdministrator)
        {
            return MapLayerScope.Everything;
        }

        if (caller.Public == null)
        {
            return InJurisdictions("jurisdictions", caller.AssignedJurisdictionIDs ?? [], "", keepFromFile: true);
        }

        return layer switch
        {
            MapLayerKey.Delineations => InJurisdictions("public-delineations", caller.Public.VerifiedBMPJurisdictionIDs, " and [InventoryIsVerified] = 1", keepFromFile: false),
            MapLayerKey.WaterQualityManagementPlans => PublicWaterQualityManagementPlans(caller.Public),
            // The same rows a jurisdiction user of these jurisdictions reads, so the same key: they share tiles.
            MapLayerKey.OnlandVisualTrashAssessmentAreas or MapLayerKey.TrashGeneratingUnits or MapLayerKey.LandUseBlocks =>
                InJurisdictions("jurisdictions", caller.Public.VerifiedBMPJurisdictionIDs, "", keepFromFile: true),
            _ => MapLayerScope.Nothing,
        };
    }

    /// <param name="keepFromFile">
    /// Whether the jurisdiction alone decides, so that a feature cut from a PMTiles file (land use blocks) can be
    /// kept by its jurisdiction attribute.
    /// </param>
    private static MapLayerScope InJurisdictions(string name, IReadOnlyList<int> jurisdictionIDs, string andAlso, bool keepFromFile)
    {
        var ids = jurisdictionIDs.Distinct().Order().ToList();
        if (ids.Count == 0)
        {
            return MapLayerScope.Nothing;
        }

        var kept = ids.ToHashSet();
        return new MapLayerScope($"{name}:{string.Join(",", ids)}", () =>
        {
            var (list, parameters) = InList("@scopeJurisdiction", ids);
            return new BoundFilter($"([{JurisdictionColumn}] in ({list}){andAlso})", parameters);
        }, keepFromFile ? attributes => IsInJurisdictions(attributes, kept) : null);
    }

    private static bool IsInJurisdictions(NetTopologySuite.Features.IAttributesTable attributes, HashSet<int> jurisdictionIDs)
    {
        if (!attributes.Exists(JurisdictionColumn))
        {
            return false;
        }

        var value = attributes[JurisdictionColumn];
        return value != null && jurisdictionIDs.Contains(Convert.ToInt32(value, CultureInfo.InvariantCulture));
    }

    private static MapLayerScope PublicWaterQualityManagementPlans(PublicVisibility visibility)
    {
        var active = visibility.ActiveWQMPJurisdictionIDs.Distinct().Order().ToList();
        var inactive = visibility.InactiveWQMPJurisdictionIDs.Distinct().Order().ToList();
        if (active.Count == 0 && inactive.Count == 0)
        {
            return MapLayerScope.Nothing;
        }

        return new MapLayerScope($"public-wqmps:{string.Join(",", active)}|{string.Join(",", inactive)}", () =>
        {
            // Status ids are this code's own constants, never request text. A draft WQMP is in neither branch.
            var branches = new List<string>();
            var parameters = new List<SqlParameter>();
            foreach (var (status, ids, prefix) in new[]
                     {
                         ((int)WaterQualityManagementPlanStatusEnum.Active, active, "@scopeActive"),
                         ((int)WaterQualityManagementPlanStatusEnum.Inactive, inactive, "@scopeInactive"),
                     })
            {
                if (ids.Count == 0)
                {
                    continue;
                }

                var (list, branchParameters) = InList(prefix, ids);
                branches.Add($"([WaterQualityManagementPlanStatusID] = {status.ToString(CultureInfo.InvariantCulture)} and [{JurisdictionColumn}] in ({list}))");
                parameters.AddRange(branchParameters);
            }

            return new BoundFilter($"({string.Join(" or ", branches)})", parameters);
        });
    }

    private static (string List, List<SqlParameter> Parameters) InList(string prefix, IReadOnlyList<int> ids)
    {
        var parameters = ids.Select((id, i) => new SqlParameter($"{prefix}{i.ToString(CultureInfo.InvariantCulture)}", id)).ToList();
        return (string.Join(", ", parameters.Select(x => x.ParameterName)), parameters);
    }

    private static readonly object CallerItemKey = new();

    /// <summary>Who is asking, looked up once per request.</summary>
    private async Task<Caller> CallerAsync(HttpContext context, CancellationToken cancellationToken)
    {
        if (context.Items.TryGetValue(CallerItemKey, out var known) && known is Caller caller)
        {
            return caller;
        }

        var dbContext = context.RequestServices.GetRequiredService<NeptuneDbContext>();
        // The effective person, so an impersonating Admin sees the maps as the person impersonated.
        var person = UserContext.GetUserAsDtoFromHttpContext(dbContext, context);
        caller = await CallerForAsync(dbContext, person, cancellationToken);
        context.Items[CallerItemKey] = caller;
        return caller;
    }

    private async Task<Caller> CallerForAsync(NeptuneDbContext dbContext, PersonDto person, CancellationToken cancellationToken)
    {
        if (StormwaterJurisdictionPeople.IsAdministrator(person))
        {
            return new Caller(true, null, null);
        }

        if (person.RoleID == (int)RoleEnum.Unassigned)
        {
            var visibility = await _cache.GetOrCreateAsync("public", entry =>
            {
                entry.AbsoluteExpirationRelativeToNow = CacheLifetime;
                return ListPublicVisibilityAsync(dbContext, cancellationToken);
            });
            return new Caller(false, null, visibility);
        }

        var assigned = await _cache.GetOrCreateAsync($"person:{person.PersonID.ToString(CultureInfo.InvariantCulture)}:{person.RoleID.ToString(CultureInfo.InvariantCulture)}",
            async entry =>
            {
                entry.AbsoluteExpirationRelativeToNow = CacheLifetime;
                return (IReadOnlyList<int>)await StormwaterJurisdictionPeople.ListAssignedStormwaterJurisdictionIDsAsync(dbContext, person);
            });
        return new Caller(false, assigned, null);
    }

    public static async Task<PublicVisibility> ListPublicVisibilityAsync(NeptuneDbContext dbContext, CancellationToken cancellationToken)
    {
        var settings = await dbContext.StormwaterJurisdictions.AsNoTracking()
            .Select(x => new { x.StormwaterJurisdictionID, x.StormwaterJurisdictionPublicBMPVisibilityTypeID, x.StormwaterJurisdictionPublicWQMPVisibilityTypeID })
            .ToListAsync(cancellationToken);
        return new PublicVisibility(
            settings.Where(x => x.StormwaterJurisdictionPublicBMPVisibilityTypeID == (int)StormwaterJurisdictionPublicBMPVisibilityTypeEnum.VerifiedOnly)
                .Select(x => x.StormwaterJurisdictionID).ToList(),
            settings.Where(x => x.StormwaterJurisdictionPublicWQMPVisibilityTypeID != (int)StormwaterJurisdictionPublicWQMPVisibilityTypeEnum.None)
                .Select(x => x.StormwaterJurisdictionID).ToList(),
            settings.Where(x => x.StormwaterJurisdictionPublicWQMPVisibilityTypeID == (int)StormwaterJurisdictionPublicWQMPVisibilityTypeEnum.ActiveAndInactive)
                .Select(x => x.StormwaterJurisdictionID).ToList());
    }

    public void Dispose() => _cache.Dispose();
}
