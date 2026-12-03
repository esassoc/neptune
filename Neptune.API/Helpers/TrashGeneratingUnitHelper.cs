using Microsoft.EntityFrameworkCore;
using Neptune.Common;
using Neptune.EFModels.Entities;
using System;
using System.Collections.Generic;
using System.Linq;

namespace Neptune.API.Helpers;


public static class TrashGeneratingUnitHelper
{
    public const decimal FullTrashCaptureLoading = 0m;

    public static double TargetLoadReduction(NeptuneDbContext dbContext, int stormwaterJurisdictionID, IQueryable<vTrashGeneratingUnitLoadStatistic> vTrashGeneratingUnitLoadStatistics)
    {
        // Get only the IDs for land use blocks in the target jurisdiction and permit/priority filters.
        var lubIds = dbContext.LandUseBlocks.AsNoTracking()
            .Where(x => x.PermitTypeID == (int)PermitTypeEnum.PhaseIMS4 &&
                        x.StormwaterJurisdictionID == stormwaterJurisdictionID &&
                        x.PriorityLandUseTypeID != (int)PriorityLandUseTypeEnum.ALU)
            .Select(x => x.LandUseBlockID)
            .ToList();

        if (!lubIds.Any()) return 0;

        // Aggregate vTrashGeneratingUnitLoadStatistics on the DB side for only the relevant land use block IDs
        var lubSums = vTrashGeneratingUnitLoadStatistics
            .Where(x => x.LandUseBlockID.HasValue && lubIds.Contains(x.LandUseBlockID.Value))
            .GroupBy(x => x.LandUseBlockID.Value)
            .Select(g => new
            {
                LandUseBlockID = g.Key,
                Sum = g.Sum(y => y.Area * (double)y.BaselineLoadingRate * Constants.SquareMetersToAcres)
            })
            .ToDictionary(x => x.LandUseBlockID, x => x.Sum);

        double total = 0;

        // Add sums for LandUseBlocks that have aggregated vTGU stats
        if (lubSums.Any())
        {
            total += lubSums.Values.Sum();
        }

        // For LandUseBlocks without aggregated stats, fetch only those IDs and compute fallback locally.
        var missingLubIds = lubIds.Except(lubSums.Keys).ToList();
        if (missingLubIds.Any())
        {
            var missingLubs = dbContext.LandUseBlocks.AsNoTracking()
                .Where(x => missingLubIds.Contains(x.LandUseBlockID))
                .Select(x => new { x.LandUseBlockID, x.LandUseBlockGeometry, x.TrashGenerationRate })
                .ToList();

            foreach (var lub in missingLubs)
            {
                // LandUseBlockGeometry.Area may not be translatable; compute client-side
                var area = lub.LandUseBlockGeometry?.Area ?? 0;
                var trashGenRate = lub.TrashGenerationRate ?? 0;
                total += area * (double)(trashGenRate - FullTrashCaptureLoading) * Constants.SquareMetersToAcres;
            }
        }

        return total;
    }

    // NPT-1167: the Area-Based Results only need each TGU's area, its land use block's priority type and the trash
    // capture status of its BMP and WQMP, so the controller projects exactly those in SQL instead of loading entities
    // with their geometry. The rules below are the same ones the entity-based helpers applied.
    public record TrashCaptureRow(
        double AreaSquareMeters,
        int? PriorityLandUseTypeID,
        int? BMPTrashCaptureStatusTypeID,
        int? WqmpStatusID,
        int? WqmpTrashCaptureStatusTypeID);

    public static double FullTrashCaptureAcreage(this IEnumerable<TrashCaptureRow> rows, bool isPLU)
    {
        return rows.Where(x => x.IsFullTrashCapture() && x.IsPLU() == isPLU).GetAcres();
    }

    public static double PartialTrashCaptureAcreage(this IEnumerable<TrashCaptureRow> rows, bool isPLU)
    {
        return rows.Where(x => x.IsPartialTrashCapture() && x.IsPLU() == isPLU).GetAcres();
    }

    public static double GetAcres(this IEnumerable<TrashCaptureRow> rows)
    {
        return rows.Select(x => x.AreaSquareMeters * Constants.SquareMetersToAcres).Sum();
    }

    public static bool IsFullTrashCapture(this TrashCaptureRow row)
    {
        return row.BMPTrashCaptureStatusTypeID == (int)TrashCaptureStatusTypeEnum.Full ||
               row.ActiveWqmpTrashCaptureStatusTypeID() == (int)TrashCaptureStatusTypeEnum.Full;
    }

    public static bool IsPartialTrashCapture(this TrashCaptureRow row)
    {
        return (row.BMPTrashCaptureStatusTypeID == (int)TrashCaptureStatusTypeEnum.Partial ||
                row.ActiveWqmpTrashCaptureStatusTypeID() == (int)TrashCaptureStatusTypeEnum.Partial) && !row.IsFullTrashCapture();
    }

    // NPT-1051: Only Active WQMPs contribute to trash result calculations. Treats Draft/Inactive WQMPs as if the TGU has no WQMP association.
    private static int? ActiveWqmpTrashCaptureStatusTypeID(this TrashCaptureRow row)
    {
        return row.WqmpStatusID == (int)WaterQualityManagementPlanStatusEnum.Active ? row.WqmpTrashCaptureStatusTypeID : null;
    }

    public static bool IsPLU(this TrashCaptureRow row)
    {
        // This is how to check "PLU == true"
        return row.PriorityLandUseTypeID != (int)PriorityLandUseTypeEnum.ALU;
    }
}