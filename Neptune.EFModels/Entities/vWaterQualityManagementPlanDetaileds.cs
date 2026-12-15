using Microsoft.EntityFrameworkCore;
using Neptune.Models.DataTransferObjects;

namespace Neptune.EFModels.Entities;

public static class vWaterQualityManagementPlanDetaileds
{

    public static async Task<List<vWaterQualityManagementPlanDetailed>> ListViewableByPersonDtoAsync(NeptuneDbContext dbContext, PersonDto personDto)
    {
        var waterQualityManagementPlans = await GetViewableByPersonQueryableAsync(dbContext, personDto);
        return await waterQualityManagementPlans.ToListAsync();
    }

    /// <summary>
    /// NPT-1170: whether a person can open this WQMP's detail page — the same rule as the WQMP
    /// list, so a WQMP the list hides (a Draft for a signed-out visitor, another jurisdiction's
    /// WQMP for a Manager or Editor) isn't reachable by link either. Admin and SitkaAdmin see
    /// every WQMP: the list's Admin branch only covers jurisdictions someone is assigned to.
    /// </summary>
    public static async Task<bool> IsViewableByPersonAsync(NeptuneDbContext dbContext, PersonDto? personDto, int waterQualityManagementPlanID)
    {
        if (personDto != null && personDto.RoleID is (int)RoleEnum.Admin or (int)RoleEnum.SitkaAdmin)
        {
            return await dbContext.WaterQualityManagementPlans.AsNoTracking()
                .AnyAsync(x => x.WaterQualityManagementPlanID == waterQualityManagementPlanID);
        }

        var viewable = await GetViewableByPersonQueryableAsync(dbContext, personDto);
        return await viewable.AnyAsync(x => x.WaterQualityManagementPlanID == waterQualityManagementPlanID);
    }

    /// <summary>
    /// The WQMPs a person can see on the WQMP list page, as an un-materialized query so other
    /// grids (e.g. the Simple BMP grid, NPT-1137) can join to it and stay scoped identically.
    /// </summary>
    public static async Task<IQueryable<vWaterQualityManagementPlanDetailed>> GetViewableByPersonQueryableAsync(NeptuneDbContext dbContext, PersonDto personDto)
    {
        var isAnonymousOrUnassigned = personDto == null || personDto.RoleID == (int)RoleEnum.Unassigned;

        List<int> stormwaterJurisdictionIDsPersonCanView;
        if (personDto != null && personDto.RoleID is (int)RoleEnum.Admin or (int)RoleEnum.SitkaAdmin)
        {
            stormwaterJurisdictionIDsPersonCanView = await dbContext.StormwaterJurisdictionPeople
                .AsNoTracking().Select(x => x.StormwaterJurisdictionID).Distinct().ToListAsync();
        }
        else if (isAnonymousOrUnassigned)
        {
            stormwaterJurisdictionIDsPersonCanView = await dbContext.StormwaterJurisdictions.AsNoTracking()
                .Where(x => x.StormwaterJurisdictionPublicWQMPVisibilityTypeID !=
                            (int)StormwaterJurisdictionPublicWQMPVisibilityTypeEnum.None)
                .Select(x => x.StormwaterJurisdictionID).ToListAsync();
        }
        else
        {
            stormwaterJurisdictionIDsPersonCanView = await dbContext.StormwaterJurisdictionPeople
                .Where(x => x.PersonID == personDto.PersonID)
                .Select(x => x.StormwaterJurisdictionID).ToListAsync();
        }

        var waterQualityManagementPlans = dbContext.vWaterQualityManagementPlanDetaileds.AsNoTracking()
            .Where(x => stormwaterJurisdictionIDsPersonCanView.Contains(x.StormwaterJurisdictionID));

        if (isAnonymousOrUnassigned)
        {
            return waterQualityManagementPlans.Where(x =>
                x.WaterQualityManagementPlanStatusID ==
                (int)WaterQualityManagementPlanStatusEnum.Active ||
                (x.WaterQualityManagementPlanStatusID ==
                (int)WaterQualityManagementPlanStatusEnum.Inactive &&
                x.StormwaterJurisdictionPublicWQMPVisibilityTypeID ==
                (int)StormwaterJurisdictionPublicWQMPVisibilityTypeEnum.ActiveAndInactive));
        }

        return waterQualityManagementPlans;
    }

    /// <summary>
    /// Annual-report Approval Summary listing: pushes the reporting-period date range and
    /// optional jurisdiction filter into SQL so the database does the work. -1 means "all
    /// jurisdictions the caller is allowed to see". Used by the WQMP Annual Report SPA.
    /// </summary>
    public static async Task<List<vWaterQualityManagementPlanDetailed>> ListForAnnualReportApprovalSummaryAsync(
        NeptuneDbContext dbContext, PersonDto personDto, DateTime reportingPeriodStart, DateTime reportingPeriodEnd, int stormwaterJurisdictionID)
    {
        var isAnonymousOrUnassigned = personDto == null || personDto.RoleID == (int)RoleEnum.Unassigned;

        List<int> stormwaterJurisdictionIDsPersonCanView;
        if (personDto != null && personDto.RoleID is (int)RoleEnum.Admin or (int)RoleEnum.SitkaAdmin)
        {
            stormwaterJurisdictionIDsPersonCanView = await dbContext.StormwaterJurisdictionPeople
                .AsNoTracking().Select(x => x.StormwaterJurisdictionID).Distinct().ToListAsync();
        }
        else if (isAnonymousOrUnassigned)
        {
            stormwaterJurisdictionIDsPersonCanView = await dbContext.StormwaterJurisdictions.AsNoTracking()
                .Where(x => x.StormwaterJurisdictionPublicWQMPVisibilityTypeID !=
                            (int)StormwaterJurisdictionPublicWQMPVisibilityTypeEnum.None)
                .Select(x => x.StormwaterJurisdictionID).ToListAsync();
        }
        else
        {
            stormwaterJurisdictionIDsPersonCanView = await dbContext.StormwaterJurisdictionPeople
                .Where(x => x.PersonID == personDto.PersonID)
                .Select(x => x.StormwaterJurisdictionID).ToListAsync();
        }

        var query = dbContext.vWaterQualityManagementPlanDetaileds.AsNoTracking()
            .Where(x => stormwaterJurisdictionIDsPersonCanView.Contains(x.StormwaterJurisdictionID)
                        && x.ApprovalDate >= reportingPeriodStart
                        && x.ApprovalDate <= reportingPeriodEnd);

        if (stormwaterJurisdictionID != -1)
        {
            query = query.Where(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID);
        }

        if (isAnonymousOrUnassigned)
        {
            query = query.Where(x =>
                x.WaterQualityManagementPlanStatusID ==
                (int)WaterQualityManagementPlanStatusEnum.Active ||
                (x.WaterQualityManagementPlanStatusID ==
                (int)WaterQualityManagementPlanStatusEnum.Inactive &&
                x.StormwaterJurisdictionPublicWQMPVisibilityTypeID ==
                (int)StormwaterJurisdictionPublicWQMPVisibilityTypeEnum.ActiveAndInactive));
        }

        return await query.OrderBy(x => x.WaterQualityManagementPlanName).ToListAsync();
    }
}