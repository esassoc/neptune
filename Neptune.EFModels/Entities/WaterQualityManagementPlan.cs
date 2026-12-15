using Microsoft.EntityFrameworkCore;
using NetTopologySuite.Geometries;

namespace Neptune.EFModels.Entities
{
    public partial class WaterQualityManagementPlan
    {

        /// <summary>
        /// Deletes this WQMP and everything that hangs off it, in one transaction (or inside the
        /// caller's, if there is one). Returns the files the delete freed: the caller removes their
        /// blobs and Anthropic uploads once the rows are gone, since neither storage can roll back
        /// (NPT-1170).
        /// </summary>
        public async Task<WaterQualityManagementPlanDeletedFiles> DeleteFull(NeptuneDbContext dbContext)
        {
            var outerTransaction = dbContext.Database.CurrentTransaction;
            await using var ownTransaction = outerTransaction == null ? await dbContext.Database.BeginTransactionAsync() : null;
            var deletedFiles = await DeleteRowsAsync(dbContext);
            if (ownTransaction != null)
            {
                await ownTransaction.CommitAsync();
            }
            return deletedFiles;
        }

        private async Task<WaterQualityManagementPlanDeletedFiles> DeleteRowsAsync(NeptuneDbContext dbContext)
        {
            // Collect the files before their rows go: documents, each verification's supporting
            // documentation, and the photos its verifications point to.
            var documents = await dbContext.WaterQualityManagementPlanDocuments.AsNoTracking()
                .Where(x => x.WaterQualityManagementPlanID == WaterQualityManagementPlanID)
                .Select(x => new { x.FileResourceID, x.FileResource.FileResourceGUID, x.AnthropicFileID })
                .ToListAsync();
            var supportingDocumentation = await dbContext.WaterQualityManagementPlanVerifies.AsNoTracking()
                .Where(x => x.WaterQualityManagementPlanID == WaterQualityManagementPlanID && x.FileResourceID != null)
                .Select(x => new { FileResourceID = x.FileResourceID!.Value, x.FileResource!.FileResourceGUID })
                .ToListAsync();
            var photos = await dbContext.WaterQualityManagementPlanVerifyPhotos.AsNoTracking()
                .Where(x => x.WaterQualityManagementPlanVerify.WaterQualityManagementPlanID == WaterQualityManagementPlanID)
                .Select(x => new { x.WaterQualityManagementPlanPhotoID, x.WaterQualityManagementPlanPhoto.FileResourceID, x.WaterQualityManagementPlanPhoto.FileResource.FileResourceGUID })
                .Distinct()
                .ToListAsync();

            await dbContext.DirtyModelNodes.Where(x => x.WaterQualityManagementPlanID == WaterQualityManagementPlanID)
                .ExecuteDeleteAsync();
            await dbContext.HRUCharacteristics
                .Include(x => x.LoadGeneratingUnit)
                .Where(x => x.LoadGeneratingUnit.WaterQualityManagementPlanID == WaterQualityManagementPlanID)
                .ExecuteDeleteAsync();
            await dbContext.LoadGeneratingUnits
                .Where(x => x.WaterQualityManagementPlanID == WaterQualityManagementPlanID)
                .ExecuteDeleteAsync();
            await dbContext.NereidResults.Where(x => x.WaterQualityManagementPlanID == WaterQualityManagementPlanID).ExecuteDeleteAsync();
            await dbContext.ProjectHRUCharacteristics
                .Include(x => x.ProjectLoadGeneratingUnit)
                .Where(x => x.ProjectLoadGeneratingUnit.WaterQualityManagementPlanID == WaterQualityManagementPlanID).ExecuteDeleteAsync();
            await dbContext.ProjectLoadGeneratingUnits
                .Where(x => x.WaterQualityManagementPlanID == WaterQualityManagementPlanID)
                .ExecuteDeleteAsync();
            await dbContext.ProjectNereidResults.Where(x => x.WaterQualityManagementPlanID == WaterQualityManagementPlanID)
                .ExecuteDeleteAsync();
            await dbContext.WaterQualityManagementPlanVerifyQuickBMPs
                .Include(x => x.QuickBMP)
                .Where(x => x.QuickBMP.WaterQualityManagementPlanID == WaterQualityManagementPlanID).ExecuteDeleteAsync();
            await dbContext.QuickBMPs.Where(x => x.WaterQualityManagementPlanID == WaterQualityManagementPlanID)
                .ExecuteDeleteAsync();
            await dbContext.SourceControlBMPs.Where(x => x.WaterQualityManagementPlanID == WaterQualityManagementPlanID)
                .ExecuteDeleteAsync();
            await dbContext.TrashGeneratingUnit4326s
                .Where(x => x.WaterQualityManagementPlanID == WaterQualityManagementPlanID).ExecuteDeleteAsync();
            await dbContext.TrashGeneratingUnits
                .Where(x => x.WaterQualityManagementPlanID == WaterQualityManagementPlanID).ExecuteDeleteAsync();
            foreach (var treatmentBMP in dbContext.TreatmentBMPs.Where(x => x.WaterQualityManagementPlanID == WaterQualityManagementPlanID).ToList())
            {
                treatmentBMP.WaterQualityManagementPlanID = null;
            }
            await dbContext.SaveChangesAsync();

            await dbContext.WaterQualityManagementPlanBoundaries
                .Where(x => x.WaterQualityManagementPlanID == WaterQualityManagementPlanID).ExecuteDeleteAsync();
            var documentIDs = await dbContext.WaterQualityManagementPlanDocuments
                .Where(x => x.WaterQualityManagementPlanID == WaterQualityManagementPlanID)
                .Select(x => x.WaterQualityManagementPlanDocumentID).ToListAsync();
            if (documentIDs.Any())
            {
                await dbContext.WaterQualityManagementPlanExtractionResults
                    .Where(x => documentIDs.Contains(x.WaterQualityManagementPlanDocumentID)).ExecuteDeleteAsync();
            }
            await dbContext.WaterQualityManagementPlanDocuments
                .Where(x => x.WaterQualityManagementPlanID == WaterQualityManagementPlanID)
                .ExecuteDeleteAsync();
            await dbContext.WaterQualityManagementPlanParcels
                .Where(x => x.WaterQualityManagementPlanID == WaterQualityManagementPlanID).ExecuteDeleteAsync();
            await dbContext.WaterQualityManagementPlanVerifyPhotos
                .Include(x => x.WaterQualityManagementPlanVerify)
                .Where(x => x.WaterQualityManagementPlanVerify.WaterQualityManagementPlanID == WaterQualityManagementPlanID).ExecuteDeleteAsync();
            await dbContext.WaterQualityManagementPlanVerifySourceControlBMPs
                .Include(x => x.WaterQualityManagementPlanVerify)
                .Where(x => x.WaterQualityManagementPlanVerify.WaterQualityManagementPlanID == WaterQualityManagementPlanID).ExecuteDeleteAsync();
            await dbContext.WaterQualityManagementPlanVerifyTreatmentBMPs
                .Include(x => x.WaterQualityManagementPlanVerify)
                .Where(x => x.WaterQualityManagementPlanVerify.WaterQualityManagementPlanID == WaterQualityManagementPlanID).ExecuteDeleteAsync();
            await dbContext.WaterQualityManagementPlanVerifies
                .Where(x => x.WaterQualityManagementPlanID == WaterQualityManagementPlanID).ExecuteDeleteAsync();

            // A photo row is only reachable through a verification, so once this WQMP's
            // verifications are gone its photos belong to nothing. Keep any another verification
            // still points to.
            var photoIDs = photos.Select(x => x.WaterQualityManagementPlanPhotoID).Distinct().ToList();
            var orphanedPhotos = photos;
            if (photoIDs.Any())
            {
                var stillUsedPhotoIDs = await dbContext.WaterQualityManagementPlanVerifyPhotos.AsNoTracking()
                    .Where(x => photoIDs.Contains(x.WaterQualityManagementPlanPhotoID))
                    .Select(x => x.WaterQualityManagementPlanPhotoID)
                    .Distinct()
                    .ToListAsync();
                orphanedPhotos = photos.Where(x => !stillUsedPhotoIDs.Contains(x.WaterQualityManagementPlanPhotoID)).ToList();
                var orphanedPhotoIDs = orphanedPhotos.Select(x => x.WaterQualityManagementPlanPhotoID).ToList();
                await dbContext.WaterQualityManagementPlanPhotos
                    .Where(x => orphanedPhotoIDs.Contains(x.WaterQualityManagementPlanPhotoID)).ExecuteDeleteAsync();
            }

            await dbContext.WaterQualityManagementPlans
                .Where(x => x.WaterQualityManagementPlanID == WaterQualityManagementPlanID).ExecuteDeleteAsync();

            var files = documents.Select(x => (x.FileResourceID, x.FileResourceGUID))
                .Concat(supportingDocumentation.Select(x => (x.FileResourceID, x.FileResourceGUID)))
                .Concat(orphanedPhotos.Select(x => (x.FileResourceID, x.FileResourceGUID)))
                .Distinct()
                .ToList();
            var fileResourceIDs = files.Select(x => x.FileResourceID).ToList();
            if (fileResourceIDs.Any())
            {
                await dbContext.FileResources.Where(x => fileResourceIDs.Contains(x.FileResourceID)).ExecuteDeleteAsync();
            }
            // ExecuteDelete bypasses the change tracker, so the map isn't told by MapLayerChangeInterceptor.
            // The plan's load generating units and trash generating units went with it.
            await MapLayerVersionBumps.BumpAsync(dbContext, MapLayerVersionBumps.WaterQualityManagementPlans);
            await MapLayerVersionBumps.BumpAsync(dbContext, MapLayerVersionBumps.LoadGeneratingUnits);
            await MapLayerVersionBumps.BumpAsync(dbContext, MapLayerVersionBumps.TrashGeneratingUnits);
            await MapLayerVersionBumps.BumpAsync(dbContext, MapLayerVersionBumps.ParcelsWithWaterQualityManagementPlans);

            return new WaterQualityManagementPlanDeletedFiles(
                files.Select(x => x.FileResourceGUID).ToList(),
                documents.Where(x => !string.IsNullOrWhiteSpace(x.AnthropicFileID)).Select(x => x.AnthropicFileID!).ToList());
        }
    }

    /// <summary>The blobs (by FileResourceGUID) and Anthropic Files API uploads a WQMP delete freed.</summary>
    public record WaterQualityManagementPlanDeletedFiles(List<Guid> FileResourceGUIDs, List<string> AnthropicFileIDs);
}
