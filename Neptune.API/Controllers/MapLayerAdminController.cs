using System.Collections.Generic;
using System.Linq;
using Hangfire;
using Microsoft.AspNetCore.Mvc;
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
    MapLayerRegistry registry)
    : SitkaController<MapLayerAdminController>(dbContext, logger, neptuneConfiguration)
{
    /// <summary>
    /// Queues a build of a layer's PMTiles file. The resync jobs queue this themselves; use it after a
    /// database restore, or for a layer that has no resync.
    /// </summary>
    [HttpPost("{layerKey}/enqueue-pmtiles-build")]
    [SitkaAdminFeature]
    public IActionResult EnqueuePmtilesBuild([FromRoute] string layerKey)
    {
        if (!registry.TryGet(layerKey, out var layer))
        {
            return NotFound();
        }

        if (layer.Serving != ServingMode.Pmtiles)
        {
            return BadRequest($"{layer.Key} is not served as PMTiles.");
        }

        var key = layer.Key;
        BackgroundJob.Enqueue<MapLayerPmtilesBuildJob>(x => x.RunJob(key));
        return Ok();
    }

    /// <summary>
    /// Queues a build of the PMTiles file of every layer that is served from one, and returns those
    /// layers. For a first deploy or a database restore, when no layer has a file for its data yet. The
    /// list is the registry's, so a layer newly served from a file is included with nothing to add here.
    /// </summary>
    [HttpPost("enqueue-pmtiles-builds")]
    [SitkaAdminFeature]
    public ActionResult<List<MapLayerKey>> EnqueuePmtilesBuilds()
    {
        var keys = registry.Layers.Where(x => x.Serving == ServingMode.Pmtiles).Select(x => x.Key).OrderBy(x => x.ToString()).ToList();
        foreach (var key in keys)
        {
            BackgroundJob.Enqueue<MapLayerPmtilesBuildJob>(x => x.RunJob(key));
        }

        return Ok(keys);
    }
}
