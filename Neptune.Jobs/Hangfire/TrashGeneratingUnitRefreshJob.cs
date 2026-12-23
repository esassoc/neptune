using Hangfire;
using Microsoft.Extensions.Logging;
using Neptune.Common.Services;
using Neptune.Common.Services.GDAL;
using Neptune.EFModels.Entities;

namespace Neptune.Jobs.Hangfire;

public class TrashGeneratingUnitRefreshJob
{
    private readonly ILogger<TrashGeneratingUnitRefreshJob> _logger;
    private readonly OverlayAPIService _overlayApiService;
    private readonly NeptuneDbContext _dbContext;

    public TrashGeneratingUnitRefreshJob(ILogger<TrashGeneratingUnitRefreshJob> logger, OverlayAPIService overlayApiService, NeptuneDbContext dbContext)
    {
        _logger = logger;
        _overlayApiService = overlayApiService;
        _dbContext = dbContext;
    }

    // DisableConcurrentExecution: the nightly 22:30 scheduled refresh and any manually-enqueued run must not
    // overlap — the full-county overlay takes a few minutes and both runs would fill the one staging table.
    // Defense in depth — today the single Hangfire worker (WorkerCount = 1) already serializes jobs, but this
    // survives that ever being raised. No AutomaticRetry (global default is 0): a failed run leaves the
    // previous units in place (NPT-1156) and the next nightly run tries again.
    [DisableConcurrentExecution(timeoutInSeconds: 3600)]
    public async Task RunJob()
    {
        try
        {
            await _overlayApiService.GenerateTGUs(new GenerateTrashGeneratingUnitRequestDto());
        }
        finally
        {
            // NPT-1165: the overlay service writes the units in its own process, so this is where the map
            // learns they changed. Raising the version after a failed run costs one redraw of the same units.
            await MapLayerVersionBumps.BumpAsync(_dbContext, MapLayerVersionBumps.TrashGeneratingUnits);
        }
    }
}
