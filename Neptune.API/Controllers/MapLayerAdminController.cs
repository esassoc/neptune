using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Hangfire;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Neptune.API.Services;
using Neptune.API.Services.Authorization;
using Neptune.EFModels.Entities;
using Neptune.Jobs.Hangfire;
using Neptune.MapLayers.Kit;
using Neptune.MapLayers.Layers;

namespace Neptune.API.Controllers;

/// <summary>
/// NPT-1165: administration of the map layers. Reading layers is the generic
/// <see cref="MapLayersController"/> in Neptune.MapLayers; this is the part that needs Neptune's own roles.
/// </summary>
[ApiController]
[Route("map-layers")]
public class MapLayerAdminController(
    NeptuneDbContext dbContext,
    ILogger<MapLayerAdminController> logger,
    IOptions<NeptuneConfiguration> neptuneConfiguration,
    MapLayerRegistry registry,
    MapLayerVersions versions)
    : SitkaController<MapLayerAdminController>(dbContext, logger, neptuneConfiguration)
{
    /// <summary>
    /// Raises a layer's version and queues a build of its PMTiles file. The resync jobs and saves do this
    /// themselves; use it after a database restore, or after the layer's data was changed outside the app
    /// (Jurisdictions has nothing in the app that changes it).
    /// </summary>
    [HttpPost("{layerKey}/enqueue-pmtiles-build")]
    [SitkaAdminFeature]
    public async Task<IActionResult> EnqueuePmtilesBuild([FromRoute] string layerKey, CancellationToken cancellationToken)
    {
        if (!registry.TryGet(layerKey, out var layer))
        {
            return NotFound();
        }

        if (layer.Serving != ServingMode.Pmtiles)
        {
            return BadRequest($"{layer.Key} is not served as PMTiles.");
        }

        await RaiseVersionAndQueueBuild(layer.Key, cancellationToken);
        return Ok();
    }

    /// <summary>
    /// Raises the version of every layer that is served from a PMTiles file, queues a build of each, and
    /// returns those layers. For a first deploy, a database restore, or data changed outside the app. The
    /// list is the registry's, so a layer newly served from a file is included with nothing to add here.
    /// </summary>
    [HttpPost("enqueue-pmtiles-builds")]
    [SitkaAdminFeature]
    public async Task<ActionResult<List<MapLayerKey>>> EnqueuePmtilesBuilds(CancellationToken cancellationToken)
    {
        var keys = registry.Layers.Where(x => x.Serving == ServingMode.Pmtiles).Select(x => x.Key).OrderBy(x => x.ToString()).ToList();
        foreach (var key in keys)
        {
            await RaiseVersionAndQueueBuild(key, cancellationToken);
        }

        return Ok(keys);
    }

    /// <summary>
    /// A rebuild at the same version would overwrite the file at the address browsers cache for a year, so
    /// they would keep the old file, and one holding pieces of both could draw broken tiles. A new version
    /// is a new file at a new address. Until it is built the layer is read from the database, as after any
    /// change to its data.
    /// </summary>
    private async Task RaiseVersionAndQueueBuild(MapLayerKey key, CancellationToken cancellationToken)
    {
        await MapLayerVersions.BumpAsync(DbContext.Database.GetDbConnection(), key, cancellationToken: cancellationToken);
        versions.Invalidate();
        BackgroundJob.Enqueue<MapLayerPmtilesBuildJob>(x => x.RunJob(key, true));
    }
}
