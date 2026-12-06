using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Hangfire;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Microsoft.Net.Http.Headers;
using Neptune.API.Services;
using Neptune.API.Services.Authorization;
using Neptune.EFModels.Entities;
using Neptune.Jobs.Services;
using Neptune.Models.DataTransferObjects;

namespace Neptune.API.Controllers
{
    [ApiController]
    [Route("parcels")]
    public class ParcelController(
        NeptuneDbContext dbContext,
        ILogger<ParcelController> logger,
        IOptions<NeptuneConfiguration> neptuneConfiguration)
        : SitkaController<ParcelController>(dbContext, logger, neptuneConfiguration)
    {
        [HttpGet]
        [JurisdictionEditFeature]
        public async Task<ActionResult<List<ParcelGridDto>>> List()
        {
            // ETag-based conditional GET: skip the ~14 MB serialize+download when the parcel
            // table hasn't changed since the client's last fetch. Browsers handle 304 transparently
            // and serve the cached body back to Angular's HttpClient, so the SPA needs no changes.
            var etag = EntityTagHeaderValue.Parse(await Parcels.GetGridVersionETagAsync(DbContext));
            Response.GetTypedHeaders().ETag = etag;
            Response.Headers.CacheControl = "private, no-cache";

            // Use typed headers + EntityTagHeaderValue.Compare so we tolerate clients sending
            // multiple tags or weakly-compared variants (W/) per RFC 7232.
            var ifNoneMatch = Request.GetTypedHeaders().IfNoneMatch;
            if (ifNoneMatch != null && ifNoneMatch.Any(t => t.Compare(etag, useStrongComparison: false)))
            {
                return StatusCode(StatusCodes.Status304NotModified);
            }

            var parcels = await Parcels.ListAsGridDtoAsync(DbContext);
            return Ok(parcels);
        }

        [HttpGet("search")]
        [JurisdictionEditFeature]
        public ActionResult<List<ParcelDisplayDto>> Search([FromQuery] string term)
        {
            if (string.IsNullOrWhiteSpace(term))
            {
                return Ok(new List<ParcelDisplayDto>());
            }

            var results = Parcels.Search(DbContext, term);
            return Ok(results);
        }

        // NPT-1165: the parcel pickers get a clicked parcel's address here. The map layer the click
        // lands on is readable without signing in, so it carries the parcel's id and number only.
        [HttpGet("{parcelID:int}")]
        [JurisdictionEditFeature]
        public async Task<ActionResult<ParcelDisplayDto>> Get([FromRoute] int parcelID)
        {
            var parcel = await Parcels.GetByIDAsDisplayDtoAsync(DbContext, parcelID);
            if (parcel == null)
            {
                return NotFound();
            }

            return Ok(parcel);
        }

        // Used by the WQMP AI-extraction review flow to resolve the list of APN strings
        // accepted by the reviewer into Parcel IDs before calling PUT /{id}/parcels. Returns
        // every requested APN; ParcelID is null on a row that doesn't match any parcel so
        // the caller can surface the misses in an alert.
        [HttpPost("lookup-by-numbers")]
        [JurisdictionEditFeature]
        public ActionResult<List<ParcelLookupResultDto>> LookupByNumbers([FromBody] List<string> parcelNumbers)
        {
            if (parcelNumbers == null || parcelNumbers.Count == 0)
            {
                return Ok(new List<ParcelLookupResultDto>());
            }

            var results = Parcels.LookupByParcelNumbers(DbContext, parcelNumbers);
            return Ok(results);
        }

        [HttpPost("enqueue-refresh")]
        [AdminFeature]
        public IActionResult EnqueueRefresh()
        {
            var personID = CallingUser.PersonID;
            BackgroundJob.Enqueue<OCGISService>(x => x.RefreshParcels(personID));
            // NPT-1140: no body. A string body goes out as text/plain, which the generated client
            // tries to parse as JSON, so the Data Hub buttons reported "Failed to queue" even
            // though the job was queued. Same for the other enqueue-refresh endpoints.
            return Ok();
        }

        // NPT-1140: fills in missing parcel map geometry (Geometry4326) without a full re-sync.
        [HttpPost("enqueue-geometry-4326-backfill")]
        [AdminFeature]
        public IActionResult EnqueueGeometry4326Backfill()
        {
            var personID = CallingUser.PersonID;
            BackgroundJob.Enqueue<OCGISService>(x => x.BackfillParcelGeometry4326(personID));
            return Ok();
        }
    }
}
