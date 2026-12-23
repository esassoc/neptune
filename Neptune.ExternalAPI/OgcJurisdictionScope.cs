using Neptune.EFModels.Entities;
using Neptune.MapLayers.Ogc;
using Neptune.Models.DataTransferObjects;

namespace Neptune.ExternalAPI;

/// <summary>
/// NPT-1165: which jurisdictions an API key reads in the OGC collections whose rows belong to one
/// (Neptune.MapLayers/Layers: each such layer names its <c>PublicScopeColumn</c>). Admins and Sitka Admins
/// read every jurisdiction; Jurisdiction Managers and Editors, the only other roles a key works for, read the
/// jurisdictions they are assigned to.
/// </summary>
public static class OgcJurisdictionScope
{
    public static async Task<OgcScope> ResolveAsync(HttpContext context, CancellationToken cancellationToken)
    {
        var personID = context.User.GetPersonID();
        var roleID = context.User.GetRoleID();

        // The endpoints need a signed-in key, so both claims are there; without them nothing is readable.
        if (personID == null || roleID == null)
        {
            return OgcScope.Only([]);
        }

        var dbContext = context.RequestServices.GetRequiredService<NeptuneDbContext>();
        var person = new PersonDto { PersonID = personID.Value, RoleID = roleID.Value };
        var jurisdictionIDs = await StormwaterJurisdictionPeople.ListJurisdictionIDsReadableByWebServiceKeyAsync(dbContext, person);
        return jurisdictionIDs == null ? OgcScope.Everything : OgcScope.Only(jurisdictionIDs);
    }
}
