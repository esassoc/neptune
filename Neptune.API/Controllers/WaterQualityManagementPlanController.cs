using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Mail;
using System.Threading;
using System.Threading.Tasks;
using Anthropic.Exceptions;
using Hangfire;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using NetTopologySuite.Features;
using NetTopologySuite.Geometries;
using Neptune.Common.Services.GDAL;
using Neptune.API.Common;
using Neptune.Common.Services;
using Neptune.API.Services;
using Neptune.API.Services.AI;
using Neptune.API.Services.Attributes;
using Neptune.API.Services.Authorization;
using Neptune.Common;
using Neptune.Common.Email;
using Neptune.Common.GeoSpatial;
using Neptune.EFModels.Entities;
using Neptune.EFModels.Nereid;
using Neptune.Jobs.Hangfire;
using Neptune.Models.DataTransferObjects;

namespace Neptune.API.Controllers
{
    [ApiController]
    [Route("water-quality-management-plans")]
    public class WaterQualityManagementPlanController(
        NeptuneDbContext dbContext,
        ILogger<WaterQualityManagementPlanController> logger,
        IOptions<NeptuneConfiguration> neptuneConfiguration,
        AzureBlobStorageService azureBlobStorageService,
        WqmpExtractionService wqmpExtractionService,
        SitkaSmtpClientService sitkaSmtpClientService,
        GDALAPIService gdalApiService,
        AnthropicFileService anthropicFileService)
        : SitkaController<WaterQualityManagementPlanController>(dbContext, logger,
            neptuneConfiguration)
    {
        // PDF size cap for AI extraction. Configurable via NeptuneConfiguration.MaxExtractablePdfSizeBytes
        // (defaults to 200 MB) — was 32 MB while we used the URL-source document block, raised in
        // NPT-1044 when we switched extraction + chat to Anthropic's Files API path. Enforced at
        // upload (so users don't park unusable PDFs) and again at extract-time as a safety net.

        [HttpGet]
        [AdminFeature]
        public async Task<ActionResult<IEnumerable<WaterQualityManagementPlanDto>>> List()
        {
            var plans = await WaterQualityManagementPlans.ListAsDtoAsync(DbContext);
            return Ok(plans);
        }

        [HttpGet("grid")]
        [AllowAnonymous]
        [OptionalAuth]
        public async Task<ActionResult<List<WaterQualityManagementPlanGridDto>>> ListAsGridDto()
        {
            var entities = await vWaterQualityManagementPlanDetaileds.ListViewableByPersonDtoAsync(DbContext, CallingUser);
            var gridDtos = entities.Select(x => x.AsGridDto()).ToList();
            return Ok(gridDtos);
        }

        // NPT-1137: Simple BMP tab on the WQMP list page. Same access and WQMP scoping as "grid" above.
        [HttpGet("quick-bmps/grid")]
        [AllowAnonymous]
        [OptionalAuth]
        public async Task<ActionResult<List<QuickBMPGridDto>>> ListQuickBMPsAsGridDto()
        {
            var gridDtos = await QuickBMPs.ListViewableByPersonAsGridDtoAsync(DbContext, CallingUser);
            return Ok(gridDtos);
        }

        // NPT-943: export WQMP boundary polygons + attributes to a File Geodatabase. The Index page
        // sends its post-filter WQMP IDs; the Data Hub tab sends an empty list (⇒ all viewable).
        // Write-only (JurisdictionEditFeature); the export is scoped to the caller's jurisdictions so
        // a client-supplied ID list can't leak cross-jurisdiction WQMPs.
        [HttpPost("download-gdb")]
        [JurisdictionEditFeature]
        [Produces("application/zip")]
        public async Task<FileResult> DownloadGdb([FromBody] WaterQualityManagementPlanGdbDownloadRequestDto dto)
        {
            var currentPerson = People.GetByID(DbContext, CallingUser.PersonID);
            var viewableJurisdictionIDs = StormwaterJurisdictionPeople.ListViewableStormwaterJurisdictionIDsByPersonForWQMPs(DbContext, currentPerson).ToList();
            var (bytes, fileName) = await WaterQualityManagementPlanGdbExport.BuildGdbExportAsync(
                DbContext, gdalApiService, viewableJurisdictionIDs, dto.WaterQualityManagementPlanIDs ?? new List<int>());
            return File(bytes, "application/zip", fileName);
        }

        [HttpGet("lgu-audit-grid")]
        [SitkaAdminFeature]
        public async Task<ActionResult<List<WaterQualityManagementPlanLGUAuditGridDto>>> ListLGUAuditAsGridDto()
        {
            var dtos = await vWaterQualityManagementPlanLGUAudits.ListAsGridDtoAsync(DbContext);
            return Ok(dtos);
        }

        // NPT-1155: the WQMP Boundary Overlap Report. Same role gate as the Delineation Reconciliation
        // Report; the helper scopes the pairs to the caller's jurisdictions.
        [HttpGet("boundary-overlap-report")]
        [JurisdictionEditFeature]
        public async Task<ActionResult<List<WaterQualityManagementPlanBoundaryOverlapGridDto>>> ListBoundaryOverlaps()
        {
            var currentPerson = People.GetByID(DbContext, CallingUser.PersonID);
            return Ok(await vWaterQualityManagementPlanBoundaryOverlaps.ListAsGridDtoAsync(DbContext, currentPerson));
        }

        [HttpGet("display-dtos")]
        // NPT-1104: reference list consumed by JE/JM-facing flows (BMP Edit Basics WQMP dropdown /
        // BMP create) — AdminFeature 403'd those flows on open.
        [JurisdictionEditFeature]
        public async Task<ActionResult<List<WaterQualityManagementPlanDisplayDto>>> ListAsDisplayDtos()
        {
            var plans = await WaterQualityManagementPlans.ListAsDisplayDtoAsync(DbContext);
            return Ok(plans);
        }

        // NPT-1122: WQMP picker for the O&M Verifications "Start O&M Visit" modal, scoped to the caller's
        // jurisdictions (Admin/SitkaAdmin: all). Uses the same jurisdiction helper as the verifications index.
        [HttpGet("picker")]
        [JurisdictionEditFeature]
        public async Task<ActionResult<List<WaterQualityManagementPlanDisplayDto>>> ListForPicker()
        {
            var stormwaterJurisdictionIDs = await StormwaterJurisdictionPeople.ListViewableStormwaterJurisdictionIDsByPersonIDForBMPsAsync(DbContext, CallingUser.PersonID);
            var plans = await WaterQualityManagementPlans.ListAsDisplayDtoForJurisdictionsAsync(DbContext, stormwaterJurisdictionIDs);
            return Ok(plans);
        }

        [HttpGet("{waterQualityManagementPlanID}")]
        [AllowAnonymous]
        [OptionalAuth]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult<WaterQualityManagementPlanDto>> Get([FromRoute] int waterQualityManagementPlanID)
        {
            if (!await CallerCanViewAsync(waterQualityManagementPlanID)) return NotFound();
            var entity = await WaterQualityManagementPlans.GetByIDAsDtoAsync(DbContext, waterQualityManagementPlanID);
            if (entity == null) return NotFound();
            entity.CurrentPersonCanManage = CallingUser != null
                && await CallingUser.CanManageJurisdiction(entity.StormwaterJurisdictionID, DbContext);
            return Ok(entity);
        }

        // NPT-1170: the detail page and the panels it loads follow the WQMP list's visibility rule.
        // A WQMP the caller can't see answers 404, the same as one that doesn't exist.
        private Task<bool> CallerCanViewAsync(int waterQualityManagementPlanID) =>
            vWaterQualityManagementPlanDetaileds.IsViewableByPersonAsync(DbContext, CallingUser, waterQualityManagementPlanID);

        [HttpPost]
        [JurisdictionEditFeature]
        public async Task<ActionResult<WaterQualityManagementPlanDto>> Create([FromBody] WaterQualityManagementPlanUpsertDto dto)
        {
            var created = await WaterQualityManagementPlans.CreateAsync(DbContext, dto);
            return CreatedAtAction(nameof(Get), new { waterQualityManagementPlanID = created.WaterQualityManagementPlanID }, created);
        }

        [HttpPut("{waterQualityManagementPlanID}")]
        [JurisdictionEditFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult<WaterQualityManagementPlanDto>> Update([FromRoute] int waterQualityManagementPlanID, [FromBody] WaterQualityManagementPlanUpsertDto dto)
        {
            // NPT-1051: Status transitions across the Active boundary need cleanup + re-solve; the
            // SPA Basics modal hits this endpoint and can flip Active <-> Inactive.
            var oldStatusID = await DbContext.WaterQualityManagementPlans.AsNoTracking()
                .Where(x => x.WaterQualityManagementPlanID == waterQualityManagementPlanID)
                .Select(x => x.WaterQualityManagementPlanStatusID)
                .FirstAsync();
            var oldModelingApproachID = await GetModelingApproachIDAsync(waterQualityManagementPlanID);
            var updated = await WaterQualityManagementPlans.UpdateAsync(DbContext, waterQualityManagementPlanID, dto);
            if (updated == null) return NotFound();
            var refreshQueued = await QueueLGURefreshIfModelingApproachChangedAsync(waterQualityManagementPlanID, oldModelingApproachID);
            // the status handler reads the WQMP's LGUs, so it runs before the refresh below replaces them
            var statusCrossedActive = await WaterQualityManagementPlans.HandleStatusTransitionAsync(DbContext, waterQualityManagementPlanID, oldStatusID);
            if (statusCrossedActive && !refreshQueued)
            {
                refreshQueued = await QueueLGURefreshForStatusChangeAsync(waterQualityManagementPlanID);
            }
            if (statusCrossedActive && !refreshQueued)
            {
                BackgroundJob.Enqueue<DeltaSolveJob>(x => x.RunJob());
            }
            return Ok(updated);
        }

        // NPT-1155: only Active WQMPs are Load Generating Unit inputs (see
        // vPyQgisWaterQualityManagementPlanLGUInput), so a status change to or from Active adds or
        // removes the boundary as an input and the LGUs under it have to be rebuilt. A Detailed WQMP
        // is not an input in any status. Call this after the change is saved.
        //
        // Returns true when a refresh was queued. The caller must then NOT start a Delta Solve itself:
        // the rebuilt LGUs have no land-use (HRU) rows until the HRU refresh that follows the LGU
        // refresh has run, and a solve in between would leave their load out and use up the dirty
        // markers. The markers wait for the scheduled Delta Solve instead.
        private async Task<bool> QueueLGURefreshForStatusChangeAsync(int waterQualityManagementPlanID)
        {
            var modelingApproachID = await GetModelingApproachIDAsync(waterQualityManagementPlanID);
            if (modelingApproachID == (int)WaterQualityManagementPlanModelingApproachEnum.Detailed)
            {
                return false;
            }

            var boundaryGeometry = await GetBoundaryGeometryAsync(waterQualityManagementPlanID);
            if (boundaryGeometry == null)
            {
                return false;
            }

            await MarkNodesDownstreamOfBoundaryDirtyAsync(boundaryGeometry);
            await ModelingEngineUtilities.QueueLGURefreshForArea(boundaryGeometry, null, DbContext);
            return true;
        }

        private async Task<int?> GetModelingApproachIDAsync(int waterQualityManagementPlanID)
        {
            return await DbContext.WaterQualityManagementPlans.AsNoTracking()
                .Where(x => x.WaterQualityManagementPlanID == waterQualityManagementPlanID)
                .Select(x => (int?)x.WaterQualityManagementPlanModelingApproachID)
                .FirstOrDefaultAsync();
        }

        private async Task<Geometry?> GetBoundaryGeometryAsync(int waterQualityManagementPlanID)
        {
            return await DbContext.WaterQualityManagementPlanBoundaries.AsNoTracking()
                .Where(x => x.WaterQualityManagementPlanID == waterQualityManagementPlanID)
                .Select(x => x.GeometryNative)
                .FirstOrDefaultAsync();
        }

        // NPT-1159: only Simplified WQMPs are Load Generating Unit inputs (Detailed ones are excluded,
        // see vPyQgisWaterQualityManagementPlanLGUInput), so a change of modeling approach adds or
        // removes the boundary as an input and the LGUs under it have to be rebuilt. Call this after
        // the change is saved, and outside any open transaction: the queued job reads the refresh
        // area on its own connection.
        // Returns true when a refresh was queued.
        private async Task<bool> QueueLGURefreshIfModelingApproachChangedAsync(int waterQualityManagementPlanID, int? oldModelingApproachID)
        {
            var newModelingApproachID = await GetModelingApproachIDAsync(waterQualityManagementPlanID);
            if (newModelingApproachID == oldModelingApproachID)
            {
                return false;
            }

            if (newModelingApproachID == (int)WaterQualityManagementPlanModelingApproachEnum.Detailed)
            {
                // it is no longer a node in the model, so its cached results are stale
                await WaterQualityManagementPlans.DeleteModelResultsAsync(DbContext, [waterQualityManagementPlanID]);
            }

            var boundaryGeometry = await GetBoundaryGeometryAsync(waterQualityManagementPlanID);
            if (boundaryGeometry != null)
            {
                await MarkNodesDownstreamOfBoundaryDirtyAsync(boundaryGeometry);
                await ModelingEngineUtilities.QueueLGURefreshForArea(boundaryGeometry, null, DbContext);
                return true;
            }

            return false;
        }

        // NPT-1155: a WQMP that treats nothing gives up the ground it shares with one that treats (see
        // OverlayEngine.YieldToTreatingPlans), so when a change to a plan's simple BMPs flips whether
        // it treats, the LGUs under its boundary have to be rebuilt. Pass the plans whose simple BMPs
        // were just saved and which of them treated beforehand. Only plans that are LGU inputs
        // (Active, not Detailed, with a boundary) are refreshed. Call this after the change is saved,
        // and outside any open transaction.
        private async Task QueueLGURefreshIfTreatmentChangedAsync(ICollection<int> waterQualityManagementPlanIDs, HashSet<int> waterQualityManagementPlanIDsThatTreated)
        {
            var waterQualityManagementPlanIDsThatTreat = await WaterQualityManagementPlans.ListIDsThatTreatAsync(DbContext, waterQualityManagementPlanIDs);
            var changedIDs = waterQualityManagementPlanIDs
                .Where(x => waterQualityManagementPlanIDsThatTreated.Contains(x) != waterQualityManagementPlanIDsThatTreat.Contains(x))
                .ToList();
            if (changedIDs.Count == 0)
            {
                return;
            }

            var changedBoundaryGeometries = await DbContext.WaterQualityManagementPlanBoundaries.AsNoTracking()
                .Where(x => changedIDs.Contains(x.WaterQualityManagementPlanID) && x.GeometryNative != null
                            && x.WaterQualityManagementPlan.WaterQualityManagementPlanStatusID == (int)WaterQualityManagementPlanStatusEnum.Active
                            && x.WaterQualityManagementPlan.WaterQualityManagementPlanModelingApproachID != (int)WaterQualityManagementPlanModelingApproachEnum.Detailed)
                .Select(x => x.GeometryNative!)
                .ToListAsync();
            var changedArea = changedBoundaryGeometries.UnionListGeometries();
            if (changedArea != null)
            {
                await MarkNodesDownstreamOfBoundaryDirtyAsync(changedArea);
                await ModelingEngineUtilities.QueueLGURefreshForArea(changedArea, null, DbContext);
            }
        }

        // NPT-1159: a WQMP entering or leaving the model (modeling approach change, delete) changes the
        // load reaching the regional subbasins under its boundary. Marking the WQMP itself dirty does
        // nothing once it is no longer a node, so mark those subbasins and their centralized BMPs.
        // The subbasins are found from the LGUs on the ground, not from the LGUs that carry the WQMP:
        // a WQMP that was Detailed has none. Call this before the LGUs are deleted or refreshed.
        private async Task MarkNodesDownstreamOfBoundaryDirtyAsync(Geometry boundaryGeometry)
        {
            var regionalSubbasinIDs = await DbContext.LoadGeneratingUnits.AsNoTracking()
                .Where(x => x.RegionalSubbasinID != null && x.LoadGeneratingUnitGeometry.Intersects(boundaryGeometry))
                .Select(x => x.RegionalSubbasinID)
                .Distinct()
                .ToListAsync();
            if (regionalSubbasinIDs.Any())
            {
                await NereidUtilities.MarkRegionalSubbasinsAndTheirCentralizedBMPsDirty(regionalSubbasinIDs, DbContext);
            }
        }

        // NPT-1170: deleting a WQMP is Manager-only, scoped to the caller's jurisdictions; Admin and
        // SitkaAdmin may delete any WQMP.
        [HttpDelete("{waterQualityManagementPlanID}")]
        [WaterQualityManagementPlanManageFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<IActionResult> Delete([FromRoute] int waterQualityManagementPlanID)
        {
            // NPT-1159: the delete removes the Load Generating Units that carry this WQMP, leaving its
            // ground with none, so rebuild the LGUs under the boundary it had.
            var boundaryGeometry = await GetBoundaryGeometryAsync(waterQualityManagementPlanID);
            if (boundaryGeometry != null)
            {
                await MarkNodesDownstreamOfBoundaryDirtyAsync(boundaryGeometry);
            }
            var deletedFiles = await WaterQualityManagementPlans.DeleteAsync(DbContext, waterQualityManagementPlanID);
            if (deletedFiles == null) return NotFound();
            await DeleteStoredFilesAsync(deletedFiles);
            if (boundaryGeometry != null)
            {
                await ModelingEngineUtilities.QueueLGURefreshForArea(boundaryGeometry, null, DbContext);
            }
            return NoContent();
        }

        // NPT-1170: after a WQMP delete has committed, remove the blobs and Anthropic uploads it freed.
        // Best-effort: the rows are already gone, so a storage failure leaves an orphan rather than
        // failing the delete. DeleteRemoteFileAsync logs its own failures; not the request token,
        // as in UpdateDocument.
        private async Task DeleteStoredFilesAsync(WaterQualityManagementPlanDeletedFiles deletedFiles)
        {
            foreach (var fileResourceGUID in deletedFiles.FileResourceGUIDs)
            {
                try
                {
                    await azureBlobStorageService.DeleteFileResourceBlob(fileResourceGUID);
                }
                catch (Exception ex)
                {
                    Logger.LogWarning(ex, "Could not delete blob {FileResourceGUID} after deleting its WQMP; leaving it behind.", fileResourceGUID);
                }
            }
            foreach (var anthropicFileID in deletedFiles.AnthropicFileIDs)
            {
                await anthropicFileService.DeleteRemoteFileAsync(anthropicFileID, CancellationToken.None);
            }
        }

        [HttpGet("{waterQualityManagementPlanID}/documents")]
        [AllowAnonymous]
        [OptionalAuth]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult<IEnumerable<WaterQualityManagementPlanDocumentDto>>> ListDocuments([FromRoute] int waterQualityManagementPlanID)
        {
            if (CallingUser == null || CallingUser.RoleID == (int)RoleEnum.Unassigned)
            {
                return Ok(new List<WaterQualityManagementPlanDocumentDto>());
            }
            if (!await CallerCanViewAsync(waterQualityManagementPlanID)) return NotFound();
            var waterQualityManagementPlanDocumentDtos = await WaterQualityManagementPlanDocuments.ListByWaterQualityManagementPlanIDAsDtoAsync(DbContext, waterQualityManagementPlanID);
            return Ok(waterQualityManagementPlanDocumentDtos);
        }

        // NPT-1068: per-WQMP document CRUD for the SPA detail page Documents card. Replaces the
        // MVC WaterQualityManagementPlanDocumentController which served typed supporting docs
        // (FinalWQMP / AsBuiltDrawings / OMPlan / Other). Mirrors the BMP doc-by-BMP pattern but
        // lives on WaterQualityManagementPlanController so the existing GET .../documents list
        // endpoint keeps its current route.
        // NPT-1109: document CRUD was [JurisdictionManageFeature] — Manager-only AND
        // jurisdiction-blind. Documents are supporting-data editing per the JE/JM doctrine
        // (CLAUDE.md), and the entity-scoped gate adds the per-WQMP jurisdiction match that
        // was previously missing entirely.
        [HttpPost("{waterQualityManagementPlanID}/documents")]
        [WaterQualityManagementPlanEditFeature]
        [Consumes("multipart/form-data")]
        [RequestSizeLimit(400 * 1024 * 1024)]
        [RequestFormLimits(MultipartBodyLengthLimit = 400 * 1024 * 1024)]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult<WaterQualityManagementPlanDocumentDto>> CreateDocument(
            [FromRoute] int waterQualityManagementPlanID,
            [FromForm] WaterQualityManagementPlanDocumentCreateDto dto)
        {
            // ModelState must be valid before we call ValidateFileUpload — that helper
            // dereferences dto.File.FileName and will throw if binding failed and File is null.
            if (!ModelState.IsValid)
            {
                return BadRequest(ModelState);
            }
            var errors = FileResources.ValidateFileUpload(dto.File);
            if (errors.Any())
            {
                errors.ForEach(x => ModelState.AddModelError(x.Type, x.Message));
                return BadRequest(ModelState);
            }

            var fileResource = await HttpUtilities.MakeFileResourceFromFormFileAsync(DbContext, HttpContext, azureBlobStorageService, dto.File);
            var document = await WaterQualityManagementPlanDocuments.CreateFromFileResourceAsync(
                DbContext, waterQualityManagementPlanID, fileResource.FileResourceID,
                dto.DisplayName, dto.WaterQualityManagementPlanDocumentTypeID, dto.Description);
            var documentDto = await WaterQualityManagementPlanDocuments.GetByIDAsDtoAsync(DbContext, document.WaterQualityManagementPlanDocumentID);
            return Ok(documentDto);
        }

        // File is optional — when present we delete the old blob and swap the FileResource.
        [HttpPut("{waterQualityManagementPlanID}/documents/{waterQualityManagementPlanDocumentID}")]
        [WaterQualityManagementPlanEditFeature]
        [Consumes("multipart/form-data")]
        [RequestSizeLimit(400 * 1024 * 1024)]
        [RequestFormLimits(MultipartBodyLengthLimit = 400 * 1024 * 1024)]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        [EntityNotFound(typeof(WaterQualityManagementPlanDocument), "waterQualityManagementPlanDocumentID")]
        public async Task<ActionResult<WaterQualityManagementPlanDocumentDto>> UpdateDocument(
            [FromRoute] int waterQualityManagementPlanID,
            [FromRoute] int waterQualityManagementPlanDocumentID,
            [FromForm] WaterQualityManagementPlanDocumentUpdateDto dto)
        {
            // Cross-WQMP guard: ensure documentID belongs to wqmpID in the route. Without this,
            // a JM authorized for WQMP A could pass WQMP B's documentID and modify it through
            // the WQMP-A-permission path.
            var existing = WaterQualityManagementPlanDocuments.GetByID(DbContext, waterQualityManagementPlanDocumentID);
            if (existing.WaterQualityManagementPlanID != waterQualityManagementPlanID) return NotFound();

            int? newFileResourceID = null;
            int? oldFileResourceID = null;
            string oldAnthropicFileID = null;
            if (dto.File != null)
            {
                var errors = FileResources.ValidateFileUpload(dto.File);
                if (!ModelState.IsValid || errors.Any())
                {
                    errors.ForEach(x => ModelState.AddModelError(x.Type, x.Message));
                    return BadRequest(ModelState);
                }

                oldFileResourceID = existing.FileResourceID;
                // UpdateMetadataAsync clears the cached id because it belongs to the file
                // we're replacing; hold onto it so we can delete the upload upstream too.
                oldAnthropicFileID = existing.AnthropicFileID;
                var fileResource = await HttpUtilities.MakeFileResourceFromFormFileAsync(DbContext, HttpContext, azureBlobStorageService, dto.File);
                newFileResourceID = fileResource.FileResourceID;
            }

            var updated = await WaterQualityManagementPlanDocuments.UpdateMetadataAsync(
                DbContext, waterQualityManagementPlanDocumentID, newFileResourceID,
                dto.DisplayName, dto.WaterQualityManagementPlanDocumentTypeID, dto.Description);
            if (updated == null) return NotFound();

            // Clean up the prior blob only after the entity successfully points at the new file.
            if (oldFileResourceID.HasValue)
            {
                var oldFileResource = FileResources.GetByID(DbContext, oldFileResourceID.Value);
                if (oldFileResource != null)
                {
                    await azureBlobStorageService.DeleteFileResourceBlob(oldFileResource.FileResourceGUID);
                }
            }

            // Same for the Anthropic upload made from the replaced file — nothing references
            // it now, and nothing else ever reclaims it. Best-effort; never fails the request.
            // Deliberately not the request token: the row is already updated, so a client
            // disconnect here would strand the very file we are trying to reclaim.
            await anthropicFileService.DeleteRemoteFileAsync(oldAnthropicFileID, CancellationToken.None);

            return Ok(updated);
        }

        [HttpDelete("{waterQualityManagementPlanID}/documents/{waterQualityManagementPlanDocumentID}")]
        [WaterQualityManagementPlanEditFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        [EntityNotFound(typeof(WaterQualityManagementPlanDocument), "waterQualityManagementPlanDocumentID")]
        public async Task<IActionResult> DeleteDocument(
            [FromRoute] int waterQualityManagementPlanID,
            [FromRoute] int waterQualityManagementPlanDocumentID)
        {
            var existing = WaterQualityManagementPlanDocuments.GetByID(DbContext, waterQualityManagementPlanDocumentID);
            // Cross-WQMP guard — see UpdateDocument for rationale.
            if (existing.WaterQualityManagementPlanID != waterQualityManagementPlanID) return NotFound();

            var fileResource = FileResources.GetByID(DbContext, existing.FileResourceID);
            // Capture before the row goes away — it is the only record of the upload (NPT-1121).
            var anthropicFileID = existing.AnthropicFileID;
            await WaterQualityManagementPlanDocuments.DeleteAsync(DbContext, waterQualityManagementPlanDocumentID);
            if (fileResource != null)
            {
                await azureBlobStorageService.DeleteFileResourceBlob(fileResource.FileResourceGUID);
            }
            // Best-effort, and deliberately not the request token — see UpdateDocument.
            await anthropicFileService.DeleteRemoteFileAsync(anthropicFileID, CancellationToken.None);
            return NoContent();
        }

        [HttpGet("{waterQualityManagementPlanID}/quick-bmps")]
        [AllowAnonymous]
        [OptionalAuth]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult<List<QuickBMPDto>>> ListQuickBMPs([FromRoute] int waterQualityManagementPlanID)
        {
            if (!await CallerCanViewAsync(waterQualityManagementPlanID)) return NotFound();
            var quickBMPs = await QuickBMPs.ListByWaterQualityManagementPlanIDAsDtoAsync(DbContext, waterQualityManagementPlanID);
            return Ok(quickBMPs);
        }

        [HttpGet("{waterQualityManagementPlanID}/source-control-bmps")]
        [AllowAnonymous]
        [OptionalAuth]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult<List<SourceControlBMPDto>>> ListSourceControlBMPs([FromRoute] int waterQualityManagementPlanID)
        {
            if (!await CallerCanViewAsync(waterQualityManagementPlanID)) return NotFound();
            var sourceControlBMPs = await SourceControlBMPs.ListByWaterQualityManagementPlanIDAsDtoAsync(DbContext, waterQualityManagementPlanID);
            return Ok(sourceControlBMPs);
        }

        [HttpGet("{waterQualityManagementPlanID}/verifications")]
        [AllowAnonymous]
        [OptionalAuth]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult<List<WaterQualityManagementPlanVerifyGridDto>>> ListVerifications([FromRoute] int waterQualityManagementPlanID)
        {
            if (!await CallerCanViewAsync(waterQualityManagementPlanID)) return NotFound();
            var verifications = await WaterQualityManagementPlanVerifies.ListByWaterQualityManagementPlanIDAsDtoAsync(DbContext, waterQualityManagementPlanID);
            return Ok(verifications);
        }

        [HttpGet("{waterQualityManagementPlanID}/verifications/{waterQualityManagementPlanVerifyID}")]
        [JurisdictionEditFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        [EntityNotFound(typeof(WaterQualityManagementPlanVerify), "waterQualityManagementPlanVerifyID")]
        public async Task<ActionResult<WaterQualityManagementPlanVerifyDetailDto>> GetVerification(
            [FromRoute] int waterQualityManagementPlanID, [FromRoute] int waterQualityManagementPlanVerifyID)
        {
            var dto = await WaterQualityManagementPlanVerifies.GetByIDAsDtoAsync(DbContext, waterQualityManagementPlanVerifyID);
            if (dto == null) return NotFound();
            // Cross-WQMP guard — see Copilot PR #502 review feedback. A caller authorized for
            // wqmp A shouldn't be able to read B's verify by smuggling B's verify ID through
            // A's route.
            if (dto.WaterQualityManagementPlanID != waterQualityManagementPlanID) return NotFound();
            return Ok(dto);
        }

        [HttpPost("{waterQualityManagementPlanID}/verifications")]
        [WaterQualityManagementPlanEditFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult<WaterQualityManagementPlanVerifyDetailDto>> CreateVerification(
            [FromRoute] int waterQualityManagementPlanID, [FromBody] WaterQualityManagementPlanVerifyUpsertDto dto)
        {
            var result = await WaterQualityManagementPlanVerifies.CreateAsync(DbContext, waterQualityManagementPlanID, dto, CallingUser.PersonID);
            return Ok(result);
        }

        [HttpPut("{waterQualityManagementPlanID}/verifications/{waterQualityManagementPlanVerifyID}")]
        [WaterQualityManagementPlanEditFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        [EntityNotFound(typeof(WaterQualityManagementPlanVerify), "waterQualityManagementPlanVerifyID")]
        public async Task<ActionResult<WaterQualityManagementPlanVerifyDetailDto>> UpdateVerification(
            [FromRoute] int waterQualityManagementPlanID, [FromRoute] int waterQualityManagementPlanVerifyID,
            [FromBody] WaterQualityManagementPlanVerifyUpsertDto dto)
        {
            var verify = WaterQualityManagementPlanVerifies.GetByID(DbContext, waterQualityManagementPlanVerifyID);
            // Cross-WQMP guard — see Copilot PR #502 review feedback.
            if (verify.WaterQualityManagementPlanID != waterQualityManagementPlanID) return NotFound();
            var result = await WaterQualityManagementPlanVerifies.UpdateAsync(DbContext, waterQualityManagementPlanVerifyID, dto, CallingUser.PersonID);
            return Ok(result);
        }

        [HttpDelete("{waterQualityManagementPlanID}/verifications/{waterQualityManagementPlanVerifyID}")]
        [WaterQualityManagementPlanManageFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        [EntityNotFound(typeof(WaterQualityManagementPlanVerify), "waterQualityManagementPlanVerifyID")]
        public async Task<IActionResult> DeleteVerification(
            [FromRoute] int waterQualityManagementPlanID, [FromRoute] int waterQualityManagementPlanVerifyID)
        {
            var verify = WaterQualityManagementPlanVerifies.GetByID(DbContext, waterQualityManagementPlanVerifyID);
            // Cross-WQMP guard — see Copilot PR #502 review feedback.
            if (verify.WaterQualityManagementPlanID != waterQualityManagementPlanID) return NotFound();
            await WaterQualityManagementPlanVerifies.DeleteAsync(DbContext, waterQualityManagementPlanVerifyID);
            return NoContent();
        }

        // NPT-995 Round 5: Supporting Documentation upload/delete on a verification. Mirrors the
        // legacy MVC SupportingDocumentation panel (single FileResource per verify). Draft-only —
        // finalized verifications are locked.
        [HttpPost("{waterQualityManagementPlanID}/verifications/{waterQualityManagementPlanVerifyID}/supporting-documentation")]
        [WaterQualityManagementPlanEditFeature]
        [Consumes("multipart/form-data")]
        [RequestSizeLimit(400 * 1024 * 1024)]
        [RequestFormLimits(MultipartBodyLengthLimit = 400 * 1024 * 1024)]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        [EntityNotFound(typeof(WaterQualityManagementPlanVerify), "waterQualityManagementPlanVerifyID")]
        public async Task<ActionResult<WaterQualityManagementPlanVerifyDetailDto>> UploadVerificationSupportingDocumentation(
            [FromRoute] int waterQualityManagementPlanID, [FromRoute] int waterQualityManagementPlanVerifyID, IFormFile file)
        {
            var verify = WaterQualityManagementPlanVerifies.GetByID(DbContext, waterQualityManagementPlanVerifyID);
            // Guard against cross-WQMP modification — a caller with edit rights on WQMP A
            // shouldn't be able to mutate WQMP B's verifications by smuggling B's verify ID
            // through A's route. Copilot review on PR #502.
            if (verify.WaterQualityManagementPlanID != waterQualityManagementPlanID)
            {
                return NotFound();
            }
            if (!verify.IsDraft)
            {
                return BadRequest("Supporting Documentation cannot be modified after the verification has been finalized.");
            }
            if (file == null || file.Length == 0)
            {
                return BadRequest("No file was supplied.");
            }
            var validationErrors = FileResources.ValidateFileUpload(file);
            if (validationErrors.Any())
            {
                return BadRequest(string.Join(" ", validationErrors.Select(x => x.Message)));
            }

            var fileResource = await HttpUtilities.MakeFileResourceFromFormFileAsync(DbContext, HttpContext, azureBlobStorageService, file);
            var dto = await WaterQualityManagementPlanVerifies.SetSupportingDocumentationFileResourceAsync(
                DbContext, waterQualityManagementPlanVerifyID, fileResource.FileResourceID);
            return Ok(dto);
        }

        [HttpDelete("{waterQualityManagementPlanID}/verifications/{waterQualityManagementPlanVerifyID}/supporting-documentation")]
        [WaterQualityManagementPlanEditFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        [EntityNotFound(typeof(WaterQualityManagementPlanVerify), "waterQualityManagementPlanVerifyID")]
        public async Task<IActionResult> DeleteVerificationSupportingDocumentation(
            [FromRoute] int waterQualityManagementPlanID, [FromRoute] int waterQualityManagementPlanVerifyID)
        {
            var verify = WaterQualityManagementPlanVerifies.GetByID(DbContext, waterQualityManagementPlanVerifyID);
            // Guard against cross-WQMP modification — see upload endpoint above.
            if (verify.WaterQualityManagementPlanID != waterQualityManagementPlanID)
            {
                return NotFound();
            }
            if (!verify.IsDraft)
            {
                return BadRequest("Supporting Documentation cannot be modified after the verification has been finalized.");
            }
            await WaterQualityManagementPlanVerifies.ClearSupportingDocumentationAsync(DbContext, waterQualityManagementPlanVerifyID);
            return NoContent();
        }

        [HttpGet("{waterQualityManagementPlanID}/modeled-performance")]
        [AllowAnonymous]
        [OptionalAuth]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult<ProjectLoadReducingResultDto>> GetModeledPerformance([FromRoute] int waterQualityManagementPlanID)
        {
            if (!await CallerCanViewAsync(waterQualityManagementPlanID)) return NotFound();
            var result = await WaterQualityManagementPlanModeledPerformance.GetModeledPerformanceAsync(DbContext, waterQualityManagementPlanID);
            if (result == null) return Ok(null);
            return Ok(result);
        }

        [HttpGet("{waterQualityManagementPlanID}/hru-characteristics")]
        [AllowAnonymous]
        [OptionalAuth]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult<List<HRUCharacteristicDto>>> ListHRUCharacteristics([FromRoute] int waterQualityManagementPlanID)
        {
            if (!await CallerCanViewAsync(waterQualityManagementPlanID)) return NotFound();
            var hruCharacteristics = await vHRUCharacteristics.ListByWaterQualityManagementPlanIDAsDtoAsync(DbContext, waterQualityManagementPlanID);
            return Ok(hruCharacteristics);
        }

        [HttpGet("hydrologic-subareas")]
        [UserViewFeature]
        public async Task<ActionResult<List<HydrologicSubareaSimpleDto>>> ListHydrologicSubareas()
        {
            var subareas = await DbContext.HydrologicSubareas
                .Select(x => new HydrologicSubareaSimpleDto { HydrologicSubareaID = x.HydrologicSubareaID, HydrologicSubareaName = x.HydrologicSubareaName })
                .OrderBy(x => x.HydrologicSubareaName)
                .ToListAsync();
            return Ok(subareas);
        }

        [HttpGet("with-final-document")]
        [AdminFeature]
        public async Task<ActionResult<IEnumerable<WaterQualityManagementPlanDto>>> ListWithFinalWQMPDocument()
        {
            var filteredPlans = await WaterQualityManagementPlans.ListWithFinalWQMPDocumentAsync(DbContext);
            return Ok(filteredPlans);
        }

        [HttpPut("{waterQualityManagementPlanID}/modeling-approach")]
        [JurisdictionEditFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult> UpdateModelingApproach(
            [FromRoute] int waterQualityManagementPlanID, [FromBody] int modelingApproachID)
        {
            if (modelingApproachID != 1 && modelingApproachID != 2)
            {
                return BadRequest("Modeling Approach must be Detailed (1) or Simplified (2).");
            }

            var wqmp = WaterQualityManagementPlans.GetByIDWithChangeTracking(DbContext, waterQualityManagementPlanID);
            var oldModelingApproachID = wqmp.WaterQualityManagementPlanModelingApproachID;
            wqmp.WaterQualityManagementPlanModelingApproachID = modelingApproachID;
            await DbContext.SaveChangesAsync();
            await QueueLGURefreshIfModelingApproachChangedAsync(waterQualityManagementPlanID, oldModelingApproachID);
            await NereidUtilities.MarkWqmpDirty(wqmp, DbContext);
            return NoContent();
        }

        [HttpPut("{waterQualityManagementPlanID}/treatment-bmps")]
        [JurisdictionEditFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult> UpdateTreatmentBMPs(
            [FromRoute] int waterQualityManagementPlanID, [FromBody] List<int> treatmentBMPIDs)
        {
            await TreatmentBMPs.UpdateWaterQualityManagementPlanAssociationsAsync(DbContext, waterQualityManagementPlanID, treatmentBMPIDs);
            var wqmp = WaterQualityManagementPlans.GetByIDWithChangeTracking(DbContext, waterQualityManagementPlanID);
            await NereidUtilities.MarkWqmpDirty(wqmp, DbContext);
            return NoContent();
        }

        [HttpGet("{waterQualityManagementPlanID}/available-treatment-bmps")]
        [JurisdictionEditFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult<List<TreatmentBMPMinimalDto>>> ListAvailableTreatmentBMPs(
            [FromRoute] int waterQualityManagementPlanID)
        {
            var wqmp = WaterQualityManagementPlans.GetByID(DbContext, waterQualityManagementPlanID);
            var availableBMPs = await TreatmentBMPs.ListAvailableForWaterQualityManagementPlanAsync(DbContext, wqmp.StormwaterJurisdictionID, waterQualityManagementPlanID);
            return Ok(availableBMPs);
        }

        // NPT-1092: inventoried BMPs linked to this WQMP, as a marker layer for the boundary editors.
        // Entity-scoped auth (resolves the routed WQMP + requires jurisdiction assignment) rather than
        // role-only JurisdictionEditFeature, so an editor can't read another jurisdiction's BMPs by ID.
        [HttpGet("{waterQualityManagementPlanID}/treatment-bmps/feature-collection")]
        [WaterQualityManagementPlanEditFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult<FeatureCollection>> ListTreatmentBMPsAsFeatureCollection([FromRoute] int waterQualityManagementPlanID, [FromQuery] bool verifiedOnly = false)
        {
            var featureCollection = await TreatmentBMPs.ListByWaterQualityManagementPlanIDAsFeatureCollectionAsync(DbContext, waterQualityManagementPlanID, verifiedOnly);
            return Ok(featureCollection);
        }

        [HttpPut("{waterQualityManagementPlanID}/quick-bmps")]
        [JurisdictionEditFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult> MergeQuickBMPs(
            [FromRoute] int waterQualityManagementPlanID, [FromBody] List<QuickBMPUpsertDto> quickBMPs)
        {
            var validationError = QuickBMPs.Validate(quickBMPs);
            if (validationError != null)
            {
                return BadRequest(validationError);
            }

            var treatedBefore = await WaterQualityManagementPlans.ListIDsThatTreatAsync(DbContext, [waterQualityManagementPlanID]);
            await QuickBMPs.MergeAsync(DbContext, waterQualityManagementPlanID, quickBMPs);
            var wqmp = WaterQualityManagementPlans.GetByIDWithChangeTracking(DbContext, waterQualityManagementPlanID);
            await NereidUtilities.MarkWqmpDirty(wqmp, DbContext);
            await QueueLGURefreshIfTreatmentChangedAsync([waterQualityManagementPlanID], treatedBefore);
            return NoContent();
        }

        [HttpPut("{waterQualityManagementPlanID}/source-control-bmps")]
        [JurisdictionEditFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult> MergeSourceControlBMPs(
            [FromRoute] int waterQualityManagementPlanID, [FromBody] List<SourceControlBMPUpsertDto> sourceControlBMPs)
        {
            var sourceControlBMPNoteMaxLength = SourceControlBMP.FieldLengths.SourceControlBMPNote;
            foreach (var bmp in sourceControlBMPs)
            {
                if (bmp.SourceControlBMPNote?.Length > sourceControlBMPNoteMaxLength)
                {
                    return BadRequest($"\"{bmp.SourceControlBMPAttributeName}\"'s note exceeds the maximum of {sourceControlBMPNoteMaxLength} characters.");
                }
            }

            await SourceControlBMPs.MergeAsync(DbContext, waterQualityManagementPlanID, sourceControlBMPs);
            var wqmp = WaterQualityManagementPlans.GetByIDWithChangeTracking(DbContext, waterQualityManagementPlanID);
            await NereidUtilities.MarkWqmpDirty(wqmp, DbContext);
            return NoContent();
        }

        [HttpGet("source-control-bmp-attributes")]
        [JurisdictionEditFeature]
        public async Task<ActionResult<List<SourceControlBMPUpsertDto>>> ListSourceControlBMPAttributes()
        {
            var attributes = await SourceControlBMPAttributes.ListAsUpsertDtoAsync(DbContext);
            return Ok(attributes);
        }

        [HttpGet("{waterQualityManagementPlanID}/boundary")]
        [JurisdictionEditFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public ActionResult<WaterQualityManagementPlanBoundaryResponseDto> GetBoundary([FromRoute] int waterQualityManagementPlanID)
        {
            var boundary = WaterQualityManagementPlanBoundaries.GetByWaterQualityManagementPlanID(DbContext, waterQualityManagementPlanID);
            var response = new WaterQualityManagementPlanBoundaryResponseDto
            {
                BoundaryAsFeatureCollection = WaterQualityManagementPlanBoundaries.GetBoundaryAsFeatureCollection(boundary),
                Parcels = WaterQualityManagementPlanParcels.ListAsParcelDisplayDtos(DbContext, waterQualityManagementPlanID),
                CalculatedWQMPAcreage = WaterQualityManagementPlanBoundaries.CalculateAcreage(boundary),
                // NPT-1092: when the WQMP has no boundary yet (the normal Pick Parcels case), fall back
                // to the WQMP's jurisdiction extent rather than the whole-county BoundingBoxDto default,
                // so the map opens zoomed to the jurisdiction and the parcel WMS isn't forced to
                // rasterize every OC parcel at county scale (>1 min / timeout).
                BoundingBox = boundary?.Geometry4326 != null
                    ? new BoundingBoxDto(boundary.Geometry4326)
                    : StormwaterJurisdictions.GetBoundingBoxDtoByJurisdictionID(
                        DbContext,
                        WaterQualityManagementPlans.GetStormwaterJurisdictionID(DbContext, waterQualityManagementPlanID))
            };
            return Ok(response);
        }

        [HttpPut("{waterQualityManagementPlanID}/boundary")]
        [JurisdictionEditFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult<WaterQualityManagementPlanBoundaryResponseDto>> UpdateBoundary(
            [FromRoute] int waterQualityManagementPlanID, [FromBody] WaterQualityManagementPlanBoundaryUpsertDto dto)
        {
            var oldGeometryNative = await WaterQualityManagementPlanBoundaries.UpdateBoundary(DbContext, waterQualityManagementPlanID, dto.GeometryAsGeoJson);
            await WaterQualityManagementPlanParcels.RebuildForWaterQualityManagementPlan(DbContext, waterQualityManagementPlanID);

            var newBoundary = WaterQualityManagementPlanBoundaries.GetByWaterQualityManagementPlanID(DbContext, waterQualityManagementPlanID);
            var newGeometryNative = newBoundary?.GeometryNative;

            if (!(oldGeometryNative == null && newGeometryNative == null))
            {
                await ModelingEngineUtilities.QueueLGURefreshForArea(oldGeometryNative, newGeometryNative, DbContext);
            }

            var wqmp = WaterQualityManagementPlans.GetByIDWithChangeTracking(DbContext, waterQualityManagementPlanID);
            await NereidUtilities.MarkWqmpDirty(wqmp, DbContext);

            var response = new WaterQualityManagementPlanBoundaryResponseDto
            {
                BoundaryAsFeatureCollection = WaterQualityManagementPlanBoundaries.GetBoundaryAsFeatureCollection(DbContext, waterQualityManagementPlanID),
                Parcels = WaterQualityManagementPlanParcels.ListAsParcelDisplayDtos(DbContext, waterQualityManagementPlanID),
                CalculatedWQMPAcreage = WaterQualityManagementPlanBoundaries.CalculateAcreage(DbContext, waterQualityManagementPlanID),
                BoundingBox = newBoundary?.Geometry4326 != null ? new BoundingBoxDto(newBoundary.Geometry4326) : new BoundingBoxDto()
            };
            return Ok(response);
        }

        [HttpGet("{waterQualityManagementPlanID}/parcel-ids")]
        [JurisdictionEditFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public ActionResult<List<int>> GetParcelIDs([FromRoute] int waterQualityManagementPlanID)
        {
            var parcelIDs = WaterQualityManagementPlanParcels.ListParcelIDsByWaterQualityManagementPlanID(DbContext, waterQualityManagementPlanID);
            return Ok(parcelIDs);
        }

        [HttpPut("{waterQualityManagementPlanID}/parcels")]
        [JurisdictionEditFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult<WaterQualityManagementPlanBoundaryResponseDto>> UpdateParcels(
            [FromRoute] int waterQualityManagementPlanID, [FromBody] List<int> parcelIDs)
        {
            var oldGeometryNative = await WaterQualityManagementPlanParcels.UpdateParcelsAndRecomputeBoundary(DbContext, waterQualityManagementPlanID, parcelIDs);

            var newBoundary = WaterQualityManagementPlanBoundaries.GetByWaterQualityManagementPlanID(DbContext, waterQualityManagementPlanID);
            var newGeometryNative = newBoundary?.GeometryNative;

            if (!(oldGeometryNative == null && newGeometryNative == null))
            {
                await ModelingEngineUtilities.QueueLGURefreshForArea(oldGeometryNative, newGeometryNative, DbContext);
            }

            var wqmp = WaterQualityManagementPlans.GetByIDWithChangeTracking(DbContext, waterQualityManagementPlanID);
            await NereidUtilities.MarkWqmpDirty(wqmp, DbContext);

            var response = new WaterQualityManagementPlanBoundaryResponseDto
            {
                BoundaryAsFeatureCollection = WaterQualityManagementPlanBoundaries.GetBoundaryAsFeatureCollection(DbContext, waterQualityManagementPlanID),
                Parcels = WaterQualityManagementPlanParcels.ListAsParcelDisplayDtos(DbContext, waterQualityManagementPlanID),
                CalculatedWQMPAcreage = WaterQualityManagementPlanBoundaries.CalculateAcreage(DbContext, waterQualityManagementPlanID),
                BoundingBox = newBoundary?.Geometry4326 != null ? new BoundingBoxDto(newBoundary.Geometry4326) : new BoundingBoxDto()
            };
            return Ok(response);
        }

        // NPT-984 opened this to JurisdictionManagers (was [AdminFeature]); NPT-1109 opens it
        // to JurisdictionEditors — per the JE/JM doctrine (CLAUDE.md), creating a WQMP from a
        // PDF is data entry, not an attestation action (promoting Draft->Active is the
        // attestation). No route id here, so the plain role gate applies; the in-body
        // jurisdiction check below scopes the request to the caller's assigned jurisdictions.
        [HttpPost("upload")]
        [JurisdictionEditFeature]
        [Consumes("multipart/form-data")]
        [RequestSizeLimit(400 * 1024 * 1024)]
        [RequestFormLimits(MultipartBodyLengthLimit = 400 * 1024 * 1024)]
        public async Task<ActionResult<WqmpUploadResultDto>> UploadDocument(
            IFormFile file, [FromForm] int stormwaterJurisdictionID, [FromForm] string wqmpName, [FromForm] bool overwrite = false)
        {
            if (file == null || file.Length == 0)
            {
                return BadRequest("No file provided.");
            }

            if (string.IsNullOrWhiteSpace(wqmpName))
            {
                return BadRequest("WQMP name is required.");
            }

            wqmpName = wqmpName.Trim();
            if (wqmpName.Length > 100)
            {
                return BadRequest("WQMP name must be 100 characters or fewer.");
            }

            // Reject oversize PDFs up front rather than letting the user upload a file Claude
            // will later refuse during extraction.
            var maxBytes = neptuneConfiguration.Value.MaxExtractablePdfSizeBytes;
            if (file.Length > maxBytes)
            {
                var sizeMB = file.Length / (1024.0 * 1024.0);
                var maxMB = maxBytes / (1024.0 * 1024.0);
                return BadRequest(new { message = $"PDF is {sizeMB:F0} MB. AI extraction supports PDFs up to {maxMB:F0} MB — please re-export or re-scan the document at a lower resolution (recommended: 150 DPI for scanned pages)." });
            }

            var extension = Path.GetExtension(file.FileName)?.ToLowerInvariant();
            if (extension != ".pdf")
            {
                return BadRequest("Only PDF files are accepted.");
            }

            // NPT-984: defense-in-depth — even though the frontend modal only offers the
            // user's assigned jurisdictions, validate the requested jurisdiction is in
            // the caller's set. Admin / SitkaAdmin see all jurisdictions; a
            // JurisdictionManager or JurisdictionEditor is restricted to their assigned set
            // (the helper is role-agnostic below admin).
            var currentPerson = People.GetByID(DbContext, CallingUser.PersonID);
            var manageableJurisdictionIDs = StormwaterJurisdictionPeople
                .ListViewableStormwaterJurisdictionIDsByPersonForWQMPs(DbContext, currentPerson)
                .ToList();
            if (!manageableJurisdictionIDs.Contains(stormwaterJurisdictionID))
            {
                return StatusCode((int)System.Net.HttpStatusCode.Forbidden, new { message = "You are not permitted to create a WQMP in the selected jurisdiction." });
            }

            // Check for existing WQMP with the same name in this jurisdiction
            var existing = await WaterQualityManagementPlans.GetByNameAndJurisdiction(DbContext, wqmpName, stormwaterJurisdictionID);
            if (existing != null)
            {
                var isActive = existing.WaterQualityManagementPlanStatusID == (int)WaterQualityManagementPlanStatusEnum.Active;
                if (isActive)
                {
                    return Conflict(new WaterQualityManagementPlanConflictDto
                    {
                        ExistingWaterQualityManagementPlanID = existing.WaterQualityManagementPlanID,
                        ExistingStatus = "Active",
                        CanOverwrite = false,
                        Message = $"An active WQMP named \"{wqmpName}\" already exists in this jurisdiction. It must be deactivated before re-uploading."
                    });
                }

                if (!overwrite)
                {
                    var statusName = existing.WaterQualityManagementPlanStatusID == (int)WaterQualityManagementPlanStatusEnum.Draft ? "Draft" : "Inactive";
                    return Conflict(new WaterQualityManagementPlanConflictDto
                    {
                        ExistingWaterQualityManagementPlanID = existing.WaterQualityManagementPlanID,
                        ExistingStatus = statusName,
                        CanOverwrite = true,
                        Message = $"A WQMP named \"{wqmpName}\" already exists in this jurisdiction (Status: {statusName}). Would you like to overwrite it?"
                    });
                }

                // User confirmed overwrite — delete the existing WQMP
                var deletedFiles = await WaterQualityManagementPlans.DeleteAsync(DbContext, existing.WaterQualityManagementPlanID);
                if (deletedFiles != null)
                {
                    await DeleteStoredFilesAsync(deletedFiles);
                }
            }

            // Create Draft WQMP
            var dto = new WaterQualityManagementPlanUpsertDto
            {
                WaterQualityManagementPlanName = wqmpName,
                StormwaterJurisdictionID = stormwaterJurisdictionID,
                WaterQualityManagementPlanStatusID = (int)WaterQualityManagementPlanStatusEnum.Draft,
                // KE 5/13/26 decision: default to Simplified — see wqmp-modal.component.ts for context.
                WaterQualityManagementPlanModelingApproachID = (int)WaterQualityManagementPlanModelingApproachEnum.Simplified,
                TrashCaptureStatusTypeID = (int)TrashCaptureStatusTypeEnum.NotProvided,
            };
            var wqmpDto = await WaterQualityManagementPlans.CreateAsync(DbContext, dto);

            // Upload file to Azure Blob Storage and create document record.
            // No AI call — extraction is now a second, explicit step triggered from the review page.
            var fileResource = await HttpUtilities.MakeFileResourceFromFormFileAsync(DbContext, HttpContext, azureBlobStorageService, file);
            var document = await WaterQualityManagementPlanDocuments.CreateFromFileResourceAsync(
                DbContext, wqmpDto.WaterQualityManagementPlanID, fileResource.FileResourceID,
                file.FileName, (int)WaterQualityManagementPlanDocumentTypeEnum.FinalWQMP);

            return Ok(new WqmpUploadResultDto
            {
                WaterQualityManagementPlanID = wqmpDto.WaterQualityManagementPlanID,
                WaterQualityManagementPlanDocumentID = document.WaterQualityManagementPlanDocumentID,
            });
        }

        // NPT-1109: Editor and up, jurisdiction-matched to the routed WQMP (was
        // [JurisdictionManageFeature] via NPT-984, [AdminFeature] before that). Whoever can
        // edit the WQMP can run extractions on it.
        [HttpPost("{waterQualityManagementPlanID}/extract")]
        [WaterQualityManagementPlanEditFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult<WaterQualityManagementPlanExtractionResultDto>> RunExtraction(
            [FromRoute] int waterQualityManagementPlanID)
        {
            // Primary document for the WQMP. Step 1 (UploadDocument) tags the initial upload as
            // FinalWQMP, but a WQMP can accumulate other doc types (as-builts, O&M plans). NPT-1109
            // (Kathleen): extract from the Final WQMP when one exists; otherwise fall back to the
            // first document (list is ordered by DisplayName) so a WQMP whose docs were re-typed
            // still extracts rather than erroring.
            var documents = WaterQualityManagementPlanDocuments.ListByWaterQualityManagementPlanID(DbContext, waterQualityManagementPlanID);
            var document = documents.FirstOrDefault(x => x.WaterQualityManagementPlanDocumentTypeID == (int)WaterQualityManagementPlanDocumentTypeEnum.FinalWQMP)
                ?? documents.FirstOrDefault();
            if (document == null)
            {
                return BadRequest(new { message = "No uploaded document found for this WQMP. Upload a PDF before running extraction." });
            }

            // Proactive size check — bounded to NeptuneConfiguration.MaxExtractablePdfSizeBytes.
            var extractMaxBytes = neptuneConfiguration.Value.MaxExtractablePdfSizeBytes;
            if (document.FileResource.ContentLength > extractMaxBytes)
            {
                var sizeMB = document.FileResource.ContentLength / (1024.0 * 1024.0);
                var maxMB = extractMaxBytes / (1024.0 * 1024.0);
                return BadRequest(new { message = $"This PDF is {sizeMB:F0} MB. AI extraction supports PDFs up to {maxMB:F0} MB — please re-upload a smaller version (re-export or re-scan at a lower resolution, recommended: 150 DPI for scanned pages)." });
            }

            // If a previous extraction (plus any draft overlay) exists, drop it cleanly — the
            // frontend already surfaced a confirm dialog warning that draft edits will be lost.
            await WaterQualityManagementPlanExtractionResults.DeleteByWqmpIDAsync(DbContext, waterQualityManagementPlanID);

            try
            {
                var extractionResult = await wqmpExtractionService.ExtractFromDocument(
                    document.WaterQualityManagementPlanDocumentID, CallingUser.PersonID, HttpContext.RequestAborted);

                var storedResult = new WaterQualityManagementPlanExtractionResult
                {
                    WaterQualityManagementPlanID = waterQualityManagementPlanID,
                    WaterQualityManagementPlanDocumentID = document.WaterQualityManagementPlanDocumentID,
                    ExtractionResultJson = extractionResult.FinalOutput,
                    ExtractedAt = DateTime.UtcNow,
                };
                DbContext.WaterQualityManagementPlanExtractionResults.Add(storedResult);
                await DbContext.SaveChangesAsync();

                var dto = await WaterQualityManagementPlanExtractionResults.GetByWqmpIDAsDtoAsync(DbContext, waterQualityManagementPlanID);
                return Ok(dto);
            }
            catch (OperationCanceledException) when (HttpContext.RequestAborted.IsCancellationRequested)
            {
                // The client disconnected mid-extraction. No diagnostic value in persisting a
                // failure row (the "failure" is the user navigating away), and no response
                // shape matters because the caller is gone. Rethrow so the framework returns
                // ClientClosedRequest semantics.
                throw;
            }
            catch (Exception ex)
            {
                // NPT-1051 rework: catch broadly so any failure leaves a diagnostic trail —
                // the wizard's "Last extraction failed: ..." alert reads this row on next load.
                // Map known user-actionable failures (Anthropic 4xx, our InvalidOperationException
                // pre-checks) to 400; everything else (timeouts, upstream 5xx, network/SSL,
                // JSON parse) is a server-side problem and returns 500 so monitoring/clients
                // don't conflate transient infra issues with validation errors.
                // Store the readable form of the error rather than the raw exception message
                // (Anthropic SDK exceptions embed full JSON dumps in .Message). The toast and
                // the persistent "Last extraction failed: ..." alert both render this directly.
                var readableMessage = ExtractReadableErrorMessage(ex.Message);

                // Account-level failures (credits exhausted, key revoked, no Files API access)
                // aren't the user's to fix: show a generic message instead of Anthropic's text.
                // 500 so the wizard renders it as a server-side problem.
                var isAccountIssue = AnthropicAccountIssue.IsAccountIssue(ex);

                // The readable message (and, for account issues, the LogMarker) ride in the
                // rendered log text so the neptune.tf Datadog log monitor can match on them.
                if (isAccountIssue)
                {
                    Logger.LogError(ex, "WQMP extraction failed for WQMP={WaterQualityManagementPlanID} (" + AnthropicAccountIssue.LogMarker + "): {ErrorMessage}",
                        waterQualityManagementPlanID, readableMessage);
                    readableMessage = AnthropicAccountIssue.UserFacingMessage;
                }
                else
                {
                    Logger.LogError(ex, "WQMP extraction failed for WQMP={WaterQualityManagementPlanID}: {ErrorMessage}",
                        waterQualityManagementPlanID, readableMessage);
                }

                var failureRow = new WaterQualityManagementPlanExtractionResult
                {
                    WaterQualityManagementPlanID = waterQualityManagementPlanID,
                    WaterQualityManagementPlanDocumentID = document.WaterQualityManagementPlanDocumentID,
                    ExtractionResultJson = null,
                    ExtractedAt = DateTime.UtcNow,
                    ErrorMessage = readableMessage,
                    ErrorCode = ex.GetType().Name,
                };
                DbContext.WaterQualityManagementPlanExtractionResults.Add(failureRow);
                await DbContext.SaveChangesAsync();

                var isUserActionable = !isAccountIssue && (ex is InvalidOperationException or Anthropic4xxException);
                return isUserActionable
                    ? BadRequest(new { message = readableMessage })
                    : StatusCode(StatusCodes.Status500InternalServerError, new { message = readableMessage });
            }
        }

        // Anthropic SDK errors embed the API response JSON in Message — pull the human-readable
        // `error.message` out so the frontend alert shows "PDF exceeds 32 MB" instead of a wall of JSON.
        private static string ExtractReadableErrorMessage(string rawMessage)
        {
            if (string.IsNullOrEmpty(rawMessage) || !rawMessage.Contains("\"message\""))
            {
                return rawMessage;
            }

            try
            {
                var jsonStart = rawMessage.IndexOf('{');
                if (jsonStart >= 0)
                {
                    using var json = System.Text.Json.JsonDocument.Parse(rawMessage[jsonStart..]);
                    return json.RootElement.GetProperty("error").GetProperty("message").GetString() ?? rawMessage;
                }
            }
            catch
            {
                // Fall through — return the original on any parse failure.
            }
            return rawMessage;
        }

        // NPT-1109: Editor and up, jurisdiction-matched — the review wizard loads this on
        // mount to show the AI's suggestions (was Manager-only via NPT-984).
        [HttpGet("{waterQualityManagementPlanID}/extraction-result")]
        [WaterQualityManagementPlanEditFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult<WaterQualityManagementPlanExtractionResultDto>> GetExtractionResult(
            [FromRoute] int waterQualityManagementPlanID)
        {
            // A null result is a valid state (document uploaded but extraction not run yet) —
            // return 200 with a null body so the frontend doesn't need exception-driven flow.
            var dto = await WaterQualityManagementPlanExtractionResults.GetByWqmpIDAsDtoAsync(DbContext, waterQualityManagementPlanID);
            return Ok(dto);
        }


        // NPT-1051: Section-save endpoints for the AI wizard (Location / Basics / BMPs).
        //
        // Reframes the AI flow as another data-entry method peer to the modal CRUD editors —
        // overwrite semantics, no draft-overlay round-trip, no per-field auto-save. The wizard
        // builds a complete WaterQualityManagementPlanUpsertDto by overlaying its per-field state
        // (pending → AI value, accepted → AI value, edited → user value, rejected → live value)
        // onto the live WQMP. Server-side it's just UpdateAsync (and helpers for parcels / BMPs).
        //
        // Status is intentionally pinned server-side to the live entity's current status —
        // promotion (Draft → Active) goes through the dedicated /promote endpoint, not through
        // section saves.

        [HttpPost("{waterQualityManagementPlanID}/save-location")]
        [JurisdictionEditFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult<WaterQualityManagementPlanSectionSaveResponseDto>> SaveLocation(
            [FromRoute] int waterQualityManagementPlanID,
            [FromBody] WaterQualityManagementPlanSectionSaveLocationDto dto)
        {
            if (dto?.WaterQualityManagementPlan == null)
            {
                return BadRequest("Save payload missing the WQMP root upsert.");
            }

            var current = WaterQualityManagementPlans.GetByIDWithChangeTracking(DbContext, waterQualityManagementPlanID);
            dto.WaterQualityManagementPlan.WaterQualityManagementPlanStatusID = current.WaterQualityManagementPlanStatusID;

            await using var transaction = await DbContext.Database.BeginTransactionAsync();
            try
            {
                var updated = await WaterQualityManagementPlans.UpdateAsync(DbContext, waterQualityManagementPlanID, dto.WaterQualityManagementPlan);
                if (updated == null) return NotFound();

                var oldGeometryNative = await WaterQualityManagementPlanParcels.UpdateParcelsAndRecomputeBoundary(DbContext, waterQualityManagementPlanID, dto.ParcelIDs ?? new List<int>());

                var newBoundary = WaterQualityManagementPlanBoundaries.GetByWaterQualityManagementPlanID(DbContext, waterQualityManagementPlanID);
                var newGeometryNative = newBoundary?.GeometryNative;
                if (!(oldGeometryNative == null && newGeometryNative == null))
                {
                    await ModelingEngineUtilities.QueueLGURefreshForArea(oldGeometryNative, newGeometryNative, DbContext);
                }

                var wqmp = WaterQualityManagementPlans.GetByIDWithChangeTracking(DbContext, waterQualityManagementPlanID);
                await NereidUtilities.MarkWqmpDirty(wqmp, DbContext);

                await transaction.CommitAsync();
                return Ok(new WaterQualityManagementPlanSectionSaveResponseDto
                {
                    WaterQualityManagementPlan = updated,
                });
            }
            catch (InvalidOperationException ex)
            {
                await transaction.RollbackAsync();
                return BadRequest(ex.Message);
            }
        }

        [HttpPost("{waterQualityManagementPlanID}/save-basics")]
        [JurisdictionEditFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult<WaterQualityManagementPlanSectionSaveResponseDto>> SaveBasics(
            [FromRoute] int waterQualityManagementPlanID,
            [FromBody] WaterQualityManagementPlanUpsertDto dto)
        {
            if (dto == null)
            {
                return BadRequest("Save payload missing the WQMP root upsert.");
            }

            var current = WaterQualityManagementPlans.GetByIDWithChangeTracking(DbContext, waterQualityManagementPlanID);
            dto.WaterQualityManagementPlanStatusID = current.WaterQualityManagementPlanStatusID;
            var oldModelingApproachID = current.WaterQualityManagementPlanModelingApproachID;

            await using var transaction = await DbContext.Database.BeginTransactionAsync();
            try
            {
                var updated = await WaterQualityManagementPlans.UpdateAsync(DbContext, waterQualityManagementPlanID, dto);
                if (updated == null) return NotFound();

                var wqmp = WaterQualityManagementPlans.GetByIDWithChangeTracking(DbContext, waterQualityManagementPlanID);
                await NereidUtilities.MarkWqmpDirty(wqmp, DbContext);

                await transaction.CommitAsync();
                await QueueLGURefreshIfModelingApproachChangedAsync(waterQualityManagementPlanID, oldModelingApproachID);
                return Ok(new WaterQualityManagementPlanSectionSaveResponseDto
                {
                    WaterQualityManagementPlan = updated,
                });
            }
            catch (InvalidOperationException ex)
            {
                await transaction.RollbackAsync();
                return BadRequest(ex.Message);
            }
        }

        // NPT-1051: Promote a Draft WQMP to Active. Active is the binding-legal-record state —
        // promotion is the act of declaring "this transcription faithfully represents the
        // agreement." Validates required fields up-front; returns 400 with the missing-field
        // list so the SPA can render an actionable error toast.
        [HttpPost("{waterQualityManagementPlanID}/promote")]
        [JurisdictionEditFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult<WaterQualityManagementPlanDto>> Promote([FromRoute] int waterQualityManagementPlanID)
        {
            var entity = WaterQualityManagementPlans.GetByIDWithChangeTracking(DbContext, waterQualityManagementPlanID);
            if (entity.WaterQualityManagementPlanStatusID != (int)WaterQualityManagementPlanStatusEnum.Draft)
            {
                return BadRequest("WQMP must be in Draft status to promote to Active.");
            }

            var missingFields = WaterQualityManagementPlans.ValidateForPromote(entity);
            if (missingFields.Count > 0)
            {
                return BadRequest(new { MissingFields = missingFields });
            }

            var oldStatusID = entity.WaterQualityManagementPlanStatusID;
            entity.WaterQualityManagementPlanStatusID = (int)WaterQualityManagementPlanStatusEnum.Active;
            await DbContext.SaveChangesAsync();

            // Mark the WQMP dirty + kick off the incremental solve immediately. Without the
            // enqueue, the dirty marker would only be consumed when HRURefreshJob next runs
            // (hours away on the schedule), so a freshly-promoted WQMP would show no modeling
            // results until then.
            if (await WaterQualityManagementPlans.HandleStatusTransitionAsync(DbContext, waterQualityManagementPlanID, oldStatusID))
            {
                // NPT-1155: a Draft WQMP's boundary was not a Load Generating Unit input until now. When
                // its LGUs are being rebuilt the solve has to wait for them (see the helper).
                if (!await QueueLGURefreshForStatusChangeAsync(waterQualityManagementPlanID))
                {
                    BackgroundJob.Enqueue<DeltaSolveJob>(x => x.RunJob());
                }
            }

            var dto = await WaterQualityManagementPlans.GetByIDAsDtoAsync(DbContext, waterQualityManagementPlanID);
            return Ok(dto);
        }

        [HttpPost("{waterQualityManagementPlanID}/save-bmps")]
        [JurisdictionEditFeature]
        [EntityNotFound(typeof(WaterQualityManagementPlan), "waterQualityManagementPlanID")]
        public async Task<ActionResult<WaterQualityManagementPlanSectionSaveResponseDto>> SaveBmps(
            [FromRoute] int waterQualityManagementPlanID,
            [FromBody] List<QuickBMPUpsertDto> quickBMPs)
        {
            // Mirror ApproveExtractionResult: rows missing required fields land in report.Skipped
            // and surface as a warning toast on the SPA — they don't hard-fail the section save.
            // Real validation errors (% out of range, duplicate names, etc.) still reject up-front
            // so a bad payload doesn't leave the WQMP partially updated.
            var (quickBMPsForValidation, _) = QuickBMPs.PartitionForMerge(quickBMPs);
            var quickBMPValidationError = QuickBMPs.Validate(quickBMPsForValidation);
            if (quickBMPValidationError != null)
            {
                return BadRequest(quickBMPValidationError);
            }

            var treatedBefore = await WaterQualityManagementPlans.ListIDsThatTreatAsync(DbContext, [waterQualityManagementPlanID]);
            await using var transaction = await DbContext.Database.BeginTransactionAsync();
            try
            {
                var report = await QuickBMPs.MergeWithReportAsync(DbContext, waterQualityManagementPlanID, quickBMPs ?? new List<QuickBMPUpsertDto>());

                var wqmp = WaterQualityManagementPlans.GetByIDWithChangeTracking(DbContext, waterQualityManagementPlanID);
                await NereidUtilities.MarkWqmpDirty(wqmp, DbContext);
                var updated = await WaterQualityManagementPlans.GetByIDAsDtoAsync(DbContext, waterQualityManagementPlanID);

                await transaction.CommitAsync();
                await QueueLGURefreshIfTreatmentChangedAsync([waterQualityManagementPlanID], treatedBefore);
                return Ok(new WaterQualityManagementPlanSectionSaveResponseDto
                {
                    WaterQualityManagementPlan = updated,
                    SkippedBMPs = report.Skipped,
                });
            }
            catch (InvalidOperationException ex)
            {
                await transaction.RollbackAsync();
                return BadRequest(ex.Message);
            }
        }

        [HttpPost("bulk-upload-xlsx")]
        [JurisdictionEditFeature]
        [RequestSizeLimit(400 * 1024 * 1024)]
        [RequestFormLimits(MultipartBodyLengthLimit = 400 * 1024 * 1024)]
        [Consumes("multipart/form-data")]
        public async Task<ActionResult<WqmpBulkUploadResultDto>> BulkUploadXlsx([FromForm] WQMPBulkUploadFormDto form)
        {
            var result = new WqmpBulkUploadResultDto();
            if (form.File == null || form.File.Length == 0)
            {
                result.Errors.Add("Please select an XLSX file to upload.");
                return Ok(result);
            }

            // NPT-1135: route-less upload, so the in-body jurisdiction must be one the caller is assigned to.
            if (!await CallerIsAssignedToJurisdictionAsync(form.StormwaterJurisdictionID))
            {
                return Forbid();
            }

            await using var stream = form.File.OpenReadStream();
            System.Data.DataTable dataTable;
            try
            {
                dataTable = ExcelHelper.GetDataTableFromExcel(stream, "WQMP");
            }
            catch (Exception)
            {
                result.Errors.Add("Unexpected error parsing Excel Spreadsheet upload. Make sure the file matches the provided template and try again.");
                return Ok(result);
            }

            // NPT-1159: the parser overwrites the modeling approach on the tracked WQMPs, so note what
            // each one was first.
            var oldModelingApproachIDs = await DbContext.WaterQualityManagementPlans.AsNoTracking()
                .Where(x => x.StormwaterJurisdictionID == form.StormwaterJurisdictionID)
                .ToDictionaryAsync(x => x.WaterQualityManagementPlanID, x => x.WaterQualityManagementPlanModelingApproachID);
            // NPT-1155: the same for the status, which decides whether the boundary is an LGU input at all.
            var oldStatusIDs = await DbContext.WaterQualityManagementPlans.AsNoTracking()
                .Where(x => x.StormwaterJurisdictionID == form.StormwaterJurisdictionID)
                .ToDictionaryAsync(x => x.WaterQualityManagementPlanID, x => x.WaterQualityManagementPlanStatusID);

            var wqmps = WQMPXSLXParserHelper.ParseWQMPRowsFromXLSX(DbContext, dataTable, form.StormwaterJurisdictionID, out var errorList);
            if (errorList.Any())
            {
                result.Errors = errorList;
                return Ok(result);
            }

            var added = wqmps.Where(x => x.WaterQualityManagementPlanID <= 0).ToList();
            var updated = wqmps.Where(x => x.WaterQualityManagementPlanID > 0).ToList();
            await DbContext.WaterQualityManagementPlans.AddRangeAsync(added);
            await DbContext.SaveChangesAsync();

            // One LGU refresh over the boundaries of every WQMP whose modeling approach the upload
            // changed (see QueueLGURefreshIfModelingApproachChangedAsync). New WQMPs have no boundary yet.
            var modelingApproachChangedIDs = updated
                .Where(x => oldModelingApproachIDs.TryGetValue(x.WaterQualityManagementPlanID, out var oldModelingApproachID)
                            && oldModelingApproachID != x.WaterQualityManagementPlanModelingApproachID)
                .Select(x => x.WaterQualityManagementPlanID)
                .ToList();
            // NPT-1155: and of every WQMP whose status the upload moved to or from Active. The status
            // handler cleans up or re-dirties the model for each; it reads the WQMP's LGUs, so it runs
            // before the refresh is queued.
            var statusCrossedActiveIDs = updated
                .Where(x => oldStatusIDs.TryGetValue(x.WaterQualityManagementPlanID, out var oldStatusID)
                            && WaterQualityManagementPlans.ClassifyStatusTransition(oldStatusID, x.WaterQualityManagementPlanStatusID) != StatusTransitionEffect.None)
                .Select(x => x.WaterQualityManagementPlanID)
                .ToList();
            foreach (var statusCrossedActiveID in statusCrossedActiveIDs)
            {
                await WaterQualityManagementPlans.HandleStatusTransitionAsync(DbContext, statusCrossedActiveID, oldStatusIDs[statusCrossedActiveID]);
            }

            // A Detailed WQMP is not an LGU input in any status, so a change of status alone does not
            // call for a refresh of its boundary.
            var statusChangedLguInputIDs = updated
                .Where(x => statusCrossedActiveIDs.Contains(x.WaterQualityManagementPlanID)
                            && x.WaterQualityManagementPlanModelingApproachID != (int)WaterQualityManagementPlanModelingApproachEnum.Detailed)
                .Select(x => x.WaterQualityManagementPlanID)
                .ToList();
            var lguInputChangedIDs = modelingApproachChangedIDs.Union(statusChangedLguInputIDs).ToList();
            var refreshQueued = false;
            if (lguInputChangedIDs.Any())
            {
                // those that became Detailed are no longer nodes in the model, so their cached results are stale
                var becameDetailedIDs = updated
                    .Where(x => modelingApproachChangedIDs.Contains(x.WaterQualityManagementPlanID)
                                && x.WaterQualityManagementPlanModelingApproachID == (int)WaterQualityManagementPlanModelingApproachEnum.Detailed)
                    .Select(x => x.WaterQualityManagementPlanID)
                    .ToList();
                await WaterQualityManagementPlans.DeleteModelResultsAsync(DbContext, becameDetailedIDs);

                var changedBoundaryGeometries = await DbContext.WaterQualityManagementPlanBoundaries.AsNoTracking()
                    .Where(x => lguInputChangedIDs.Contains(x.WaterQualityManagementPlanID) && x.GeometryNative != null)
                    .Select(x => x.GeometryNative!)
                    .ToListAsync();
                var changedArea = changedBoundaryGeometries.UnionListGeometries();
                if (changedArea != null)
                {
                    await MarkNodesDownstreamOfBoundaryDirtyAsync(changedArea);
                    await ModelingEngineUtilities.QueueLGURefreshForArea(changedArea, null, DbContext);
                    refreshQueued = true;
                }
            }

            // With a refresh queued the solve has to wait for the rebuilt LGUs to get their land-use
            // rows (see QueueLGURefreshForStatusChangeAsync); the dirty markers stay for the scheduled
            // Delta Solve.
            if (statusCrossedActiveIDs.Any() && !refreshQueued)
            {
                BackgroundJob.Enqueue<DeltaSolveJob>(x => x.RunJob());
            }

            result.AddedCount = added.Count;
            result.UpdatedCount = updated.Count;
            return Ok(result);
        }

        [HttpPost("upload-simplified-bmps")]
        [JurisdictionEditFeature]
        [RequestSizeLimit(400 * 1024 * 1024)]
        [RequestFormLimits(MultipartBodyLengthLimit = 400 * 1024 * 1024)]
        [Consumes("multipart/form-data")]
        public async Task<ActionResult<WqmpBulkUploadResultDto>> UploadSimplifiedBMPs([FromForm] WQMPBulkUploadFormDto form)
        {
            var result = new WqmpBulkUploadResultDto();
            if (form.File == null || form.File.Length == 0)
            {
                result.Errors.Add("Please select an XLSX file to upload.");
                return Ok(result);
            }

            // NPT-1135: route-less upload, so the in-body jurisdiction must be one the caller is assigned to.
            if (!await CallerIsAssignedToJurisdictionAsync(form.StormwaterJurisdictionID))
            {
                return Forbid();
            }

            await using var stream = form.File.OpenReadStream();
            System.Data.DataTable dataTable;
            try
            {
                dataTable = ExcelHelper.GetDataTableFromExcel(stream, "BMP");
            }
            catch (Exception)
            {
                result.Errors.Add("Unexpected error parsing Excel Spreadsheet upload. Make sure the file matches the provided template and try again.");
                return Ok(result);
            }

            // NPT-1155: note which of the jurisdiction's WQMPs treat anything before the upload changes
            // their simple BMPs (the parser edits the tracked rows).
            var jurisdictionWaterQualityManagementPlanIDs = await DbContext.WaterQualityManagementPlans.AsNoTracking()
                .Where(x => x.StormwaterJurisdictionID == form.StormwaterJurisdictionID)
                .Select(x => x.WaterQualityManagementPlanID)
                .ToListAsync();
            var treatedBefore = await WaterQualityManagementPlans.ListIDsThatTreatAsync(DbContext, jurisdictionWaterQualityManagementPlanIDs);

            var quickBMPs = SimplifiedBMPsExcelParserHelper.ParseWQMPRowsFromXLSX(DbContext, form.StormwaterJurisdictionID, dataTable, out var errorList);
            if (errorList.Any())
            {
                result.Errors = errorList;
                return Ok(result);
            }

            var added = quickBMPs.Where(x => x.QuickBMPID <= 0).ToList();
            var updated = quickBMPs.Where(x => x.QuickBMPID > 0).ToList();
            await DbContext.QuickBMPs.AddRangeAsync(added);
            await DbContext.SaveChangesAsync();
            await QueueLGURefreshIfTreatmentChangedAsync(jurisdictionWaterQualityManagementPlanIDs, treatedBefore);

            result.AddedCount = added.Count;
            result.UpdatedCount = updated.Count;
            return Ok(result);
        }

        [HttpPost("upload-boundary-from-apns")]
        [JurisdictionEditFeature]
        [RequestSizeLimit(400 * 1024 * 1024)]
        [RequestFormLimits(MultipartBodyLengthLimit = 400 * 1024 * 1024)]
        [Consumes("multipart/form-data")]
        public async Task<ActionResult<WQMPBoundaryUploadResultDto>> UploadBoundaryFromAPNs([FromForm] WQMPBulkUploadFormDto form)
        {
            var result = new WQMPBoundaryUploadResultDto();
            if (form.File == null || form.File.Length == 0)
            {
                result.Errors.Add("Please select a CSV file to upload.");
                return Ok(result);
            }

            // NPT-1135: route-less upload, so the in-body jurisdiction must be one the caller is assigned to.
            if (!await CallerIsAssignedToJurisdictionAsync(form.StormwaterJurisdictionID))
            {
                return Forbid();
            }

            await using var stream = form.File.OpenReadStream();
            var wqmpBoundaries = WQMPAPNsCsvParserHelper.CSVUpload(DbContext, stream, form.StormwaterJurisdictionID,
                out var errorList, out var missingApnList, out var oldBoundaries);

            if (errorList.Any())
            {
                result.Errors = errorList;
                result.MissingApns = missingApnList;
                return Ok(result);
            }

            var added = wqmpBoundaries.Where(x => x.WaterQualityManagementPlanGeometryID <= 0).ToList();
            var updated = wqmpBoundaries.Where(x => x.WaterQualityManagementPlanGeometryID > 0).ToList();
            await DbContext.WaterQualityManagementPlanBoundaries.AddRangeAsync(added);
            await DbContext.SaveChangesAsync();

            // Queue LGU refresh for the union of old + new boundary geometries.
            var newBoundaryArea = wqmpBoundaries.Select(x => x.GeometryNative).ToList().UnionListGeometries();
            var oldBoundaryArea = oldBoundaries.UnionListGeometries();
            if (!(oldBoundaryArea == null && newBoundaryArea == null))
            {
                await ModelingEngineUtilities.QueueLGURefreshForArea(oldBoundaryArea, newBoundaryArea, DbContext);
            }

            // Mark each WQMP dirty so the next network solve picks them up.
            var dirtyModelNodes = wqmpBoundaries.Select(b => new DirtyModelNode
            {
                CreateDate = DateTime.UtcNow,
                WaterQualityManagementPlanID = b.WaterQualityManagementPlanID,
            }).ToList();
            await DbContext.DirtyModelNodes.AddRangeAsync(dirtyModelNodes);
            await DbContext.SaveChangesAsync();

            // Email the caller a confirmation, mirroring the legacy controller. Any missing APNs
            // are surfaced both inline (via MissingApns on the response) and in the email body.
            var stormwaterJurisdictionDisplay = DbContext.StormwaterJurisdictions.Include(x => x.Organization)
                .Single(x => x.StormwaterJurisdictionID == form.StormwaterJurisdictionID)
                .GetOrganizationDisplayName();
            var currentPerson = People.GetByID(DbContext, CallingUser.PersonID);
            var missingApnMailMessage = missingApnList.Count > 0
                ? $@"<br /><br /><div>The following APNs were not found in the system: {string.Join(", ", missingApnList.Distinct().OrderBy(x => x))}</div>"
                : string.Empty;
            var body = $@"<div>The WQMP Boundaries for Stormwater Jurisdiction {stormwaterJurisdictionDisplay} were successfully updated from the parcel geometries of the provided valid APNs.{missingApnMailMessage}</div>";
            var mailMessage = new MailMessage
            {
                Subject = "WQMP Boundary Upload from APN List",
                Body = body,
                IsBodyHtml = true,
                From = new MailAddress(NeptuneConfiguration.DoNotReplyEmail, "Orange County Stormwater Tools"),
            };
            mailMessage.To.Add(currentPerson.Email);
            await sitkaSmtpClientService.Send(mailMessage);

            result.AddedCount = added.Count;
            result.UpdatedCount = updated.Count;
            result.MissingApns = missingApnList;
            return Ok(result);
        }

        [HttpGet("annual-report/options")]
        [WaterQualityManagementPlanAnnualReportFeature]
        public ActionResult<WaterQualityManagementPlanAnnualReportOptionsDto> GetAnnualReportOptions()
        {
            var currentPerson = People.GetByID(DbContext, CallingUser.PersonID);
            var jurisdictions = StormwaterJurisdictions.ListViewableByPersonForWQMPs(DbContext, currentPerson)
                .Select(x => x.AsDisplayDto())
                .OrderBy(x => x.StormwaterJurisdictionName)
                .ToList();
            jurisdictions.Insert(0, new StormwaterJurisdictionDisplayDto { StormwaterJurisdictionID = -1, StormwaterJurisdictionName = "All" });

            var reportingYears = WaterQualityManagementPlans.GetSelectableAnnualReportYears()
                .Select(y => new ReportingYearSimpleDto { ReportingYear = y, ReportingYearDisplay = $"FY {y - 1}-{y}" })
                .ToList();

            return Ok(new WaterQualityManagementPlanAnnualReportOptionsDto
            {
                ReportingYears = reportingYears,
                StormwaterJurisdictions = jurisdictions,
                DefaultReportingYear = WaterQualityManagementPlans.GetCurrentReportingYear(),
            });
        }

        [HttpGet("annual-report/approval-summary")]
        [WaterQualityManagementPlanAnnualReportFeature]
        public async Task<ActionResult<List<WaterQualityManagementPlanApprovalSummaryGridDto>>> GetAnnualReportApprovalSummary(
            [FromQuery, BindRequired] int reportingYear, [FromQuery] int stormwaterJurisdictionID = -1)
        {
            if (!IsValidReportingYear(reportingYear, out var error))
            {
                return BadRequest(error);
            }
            var start = WaterQualityManagementPlans.GetAnnualReportPeriodStart(reportingYear);
            var end = WaterQualityManagementPlans.GetAnnualReportPeriodEnd(reportingYear);
            var rows = await vWaterQualityManagementPlanDetaileds.ListForAnnualReportApprovalSummaryAsync(
                DbContext, CallingUser, start, end, stormwaterJurisdictionID);
            return Ok(rows.Select(x => x.AsApprovalSummaryGridDto()).ToList());
        }

        [HttpGet("annual-report/post-construction-verifications")]
        [WaterQualityManagementPlanAnnualReportFeature]
        public async Task<ActionResult<List<WaterQualityManagementPlanPostConstructionVerificationGridDto>>> GetAnnualReportPostConstructionVerifications(
            [FromQuery, BindRequired] int reportingYear, [FromQuery] int stormwaterJurisdictionID = -1)
        {
            if (!IsValidReportingYear(reportingYear, out var error))
            {
                return BadRequest(error);
            }
            var start = WaterQualityManagementPlans.GetAnnualReportPeriodStart(reportingYear);
            var end = WaterQualityManagementPlans.GetAnnualReportPeriodEnd(reportingYear);
            var currentPerson = People.GetByID(DbContext, CallingUser.PersonID);
            var visibleJurisdictionIDs = StormwaterJurisdictionPeople
                .ListViewableStormwaterJurisdictionIDsByPersonForWQMPs(DbContext, currentPerson)
                .ToList();
            var rows = await vWaterQualityManagementPlanAnnualReports.ListForAnnualReportPostConstructionAsync(
                DbContext, CallingUser, visibleJurisdictionIDs,
                DateOnly.FromDateTime(start), DateOnly.FromDateTime(end), stormwaterJurisdictionID);
            return Ok(vWaterQualityManagementPlanAnnualReportExtensionMethods.BuildPostConstructionGridDtos(rows));
        }

        private static bool IsValidReportingYear(int reportingYear, out string error)
        {
            var max = WaterQualityManagementPlans.GetCurrentReportingYear();
            if (reportingYear < WaterQualityManagementPlans.AnnualReportMinimumReportingYear || reportingYear > max)
            {
                error = $"reportingYear must be between {WaterQualityManagementPlans.AnnualReportMinimumReportingYear} and {max}.";
                return false;
            }
            error = null;
            return true;
        }

    }
}
