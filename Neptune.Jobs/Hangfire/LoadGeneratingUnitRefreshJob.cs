using Hangfire;
using Microsoft.Extensions.Logging;
using Neptune.Common.Services;
using Neptune.Common.Services.GDAL;
using Neptune.EFModels.Entities;

namespace Neptune.Jobs.Hangfire
{
    public class LoadGeneratingUnitRefreshJob
    {
        private readonly ILogger<LoadGeneratingUnitRefreshJob> _logger;
        private readonly OverlayAPIService _overlayApiService;
        private readonly NeptuneDbContext _dbContext;

        public LoadGeneratingUnitRefreshJob(ILogger<LoadGeneratingUnitRefreshJob> logger, OverlayAPIService overlayApiService, NeptuneDbContext dbContext)
        {
            _logger = logger;
            _overlayApiService = overlayApiService;
            _dbContext = dbContext;
        }

        // DisableConcurrentExecution: LGU refreshes are enqueued on every delineation/BMP/WQMP boundary edit and
        // chained from RSB refreshes; two overlapping overlay runs would race the delete-then-insert stored
        // procs. Defense in depth — today the single Hangfire worker (WorkerCount = 1) already serializes jobs,
        // but this survives that ever being raised. A total refresh takes seconds to a few minutes, so the
        // timeout is generous; a delta refresh queued behind one should wait rather than fail fast. No
        // AutomaticRetry on purpose: the delete runs before the insert, so a retry would start again from
        // emptied tables (global default is 0).
        [DisableConcurrentExecution(timeoutInSeconds: 3600)]
        public async Task RunJob(int? loadGeneratingUnitRefreshAreaID)
        {
            try
            {
                await _overlayApiService.GenerateLGUs(new GenerateLoadGeneratingUnitRequestDto()
                    { LoadGeneratingUnitRefreshAreaID = loadGeneratingUnitRefreshAreaID });
            }
            finally
            {
                // NPT-1165: the overlay service writes the units in its own process, so this is where the
                // map learns they changed. Also after a failure, which can leave some of them rewritten.
                await MapLayerVersionBumps.BumpAsync(_dbContext, MapLayerVersionBumps.LoadGeneratingUnits);
            }

            if (!loadGeneratingUnitRefreshAreaID.HasValue)
            {
                // no loadGeneratingUnitRefreshAreaID implies a full LGU refresh, so we need to run a Full HRU refresh
                BackgroundJob.Enqueue<HRURefreshJob>(x => x.RunJob(null));
            }
        }
    }
}