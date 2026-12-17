using Microsoft.EntityFrameworkCore;
using Neptune.Common.DesignByContract;
using Neptune.Models.DataTransferObjects;

namespace Neptune.EFModels.Entities;

public static class StormwaterJurisdictionPeople
{
    private static IQueryable<StormwaterJurisdictionPerson> GetImpl(NeptuneDbContext dbContext)
    {
        return dbContext.StormwaterJurisdictionPeople;
    }

    public static async Task<List<int>> ListViewableStormwaterJurisdictionIDsByPersonIDForBMPsAsync(NeptuneDbContext dbContext, int? personID)
    {
        var personDto = personID.HasValue ? await People.GetByIDAsDtoAsync(dbContext, personID.Value) : null;
        return await ListViewableStormwaterJurisdictionIDsByPersonDtoForBMPsAsync(dbContext, personDto);
    }

    public static Task<List<int>> ListViewableStormwaterJurisdictionIDsByPersonDtoForBMPsAsync(NeptuneDbContext dbContext, PersonDto? personDto)
    {
        if (personDto == null || personDto.RoleID == (int)RoleEnum.Unassigned)
        {
            return dbContext.StormwaterJurisdictions.AsNoTracking().Where(x => x.StormwaterJurisdictionPublicBMPVisibilityTypeID ==
                                                                               (int)StormwaterJurisdictionPublicBMPVisibilityTypeEnum.VerifiedOnly).Select(x => x.StormwaterJurisdictionID).ToListAsync();
        }

        if (personDto.RoleID is (int)RoleEnum.Admin or (int)RoleEnum.SitkaAdmin)
        {
            return dbContext.StormwaterJurisdictions.AsNoTracking().Select(x => x.StormwaterJurisdictionID).ToListAsync();
        }

        return dbContext.StormwaterJurisdictionPeople
            .Where(x => x.PersonID == personDto.PersonID)
            .Select(x => x.StormwaterJurisdictionID)
            .ToListAsync();
    }

    public static IEnumerable<int> ListViewableStormwaterJurisdictionIDsByPersonForBMPs(NeptuneDbContext dbContext, Person person)
    {
        if (person.IsAdministrator())
        {
            return GetImpl(dbContext).AsNoTracking().Select(x => x.StormwaterJurisdictionID).ToList();
        }

        if (person.IsAnonymousOrUnassigned())
        {
            return StormwaterJurisdictions.List(dbContext)
                .Where(x => x.StormwaterJurisdictionPublicBMPVisibilityTypeID ==
                            (int)StormwaterJurisdictionPublicBMPVisibilityTypeEnum.VerifiedOnly)
                .Select(x => x.StormwaterJurisdictionID);
        }

        return GetImpl(dbContext).AsNoTracking().Where(x => x.PersonID == person.PersonID).Select(x => x.StormwaterJurisdictionID).ToList();
    }

    public static IEnumerable<int> ListViewableStormwaterJurisdictionIDsByPersonForWQMPs(NeptuneDbContext dbContext, Person person)
    {
        if (person.IsAdministrator())
        {
            return GetImpl(dbContext).AsNoTracking().Select(x => x.StormwaterJurisdictionID).ToList();
        }

        if (person.IsAnonymousOrUnassigned())
        {
            return StormwaterJurisdictions.List(dbContext)
                .Where(x => x.StormwaterJurisdictionPublicWQMPVisibilityTypeID !=
                            (int)StormwaterJurisdictionPublicWQMPVisibilityTypeEnum.None)
                .Select(x => x.StormwaterJurisdictionID);
        }

        return GetImpl(dbContext).AsNoTracking().Where(x => x.PersonID == person.PersonID).Select(x => x.StormwaterJurisdictionID).ToList();
    }

    public static bool IsAdministrator(PersonDto person)
    {
        return person.RoleID is (int)RoleEnum.Admin or (int)RoleEnum.SitkaAdmin;
    }

    // A role change (People.UpdateRoleAsync) keeps the person's StormwaterJurisdictionPerson rows, so a JE/JM downgraded
    // to Unassigned can still have them. Unassigned (and anonymous) never count as assigned, whatever rows are left over.
    private static bool CanHoldJurisdictionAssignments(PersonDto person)
    {
        return person.RoleID != (int)RoleEnum.Unassigned;
    }

    /// <summary>
    /// The jurisdictions the person is assigned to, by <see cref="StormwaterJurisdictionPerson"/> rows only — no role
    /// fallbacks, so an Unassigned or anonymous person gets none, even with leftover rows. Check
    /// <see cref="IsAdministrator"/> first when Admins should see everything.
    /// </summary>
    public static async Task<List<int>> ListAssignedStormwaterJurisdictionIDsAsync(NeptuneDbContext dbContext, PersonDto person)
    {
        if (!CanHoldJurisdictionAssignments(person))
        {
            return new List<int>();
        }

        return await dbContext.StormwaterJurisdictionPeople.AsNoTracking()
            .Where(x => x.PersonID == person.PersonID)
            .Select(x => x.StormwaterJurisdictionID)
            .ToListAsync();
    }

    /// <summary>
    /// NPT-1165: the jurisdictions whose data a person's web service key reads where data belongs to a
    /// jurisdiction (the external API's OGC endpoints): null, meaning every jurisdiction, for Admins and Sitka
    /// Admins; otherwise only those the person is assigned to, never the public ones.
    /// </summary>
    public static async Task<List<int>?> ListJurisdictionIDsReadableByWebServiceKeyAsync(NeptuneDbContext dbContext, PersonDto person)
    {
        return IsAdministrator(person) ? null : await ListAssignedStormwaterJurisdictionIDsAsync(dbContext, person);
    }

    /// <summary>
    /// NPT-1135: Admin/SitkaAdmin pass for any existing jurisdiction; everyone else must be assigned to it.
    /// Stricter than <see cref="ListViewableStormwaterJurisdictionIDsByPersonDtoForBMPsAsync"/>, which also
    /// returns the public jurisdictions for Unassigned users — use this one to gate uploads and downloads.
    /// </summary>
    public static async Task<bool> IsPersonAssignedToJurisdictionAsync(NeptuneDbContext dbContext, PersonDto person, int stormwaterJurisdictionID)
    {
        if (IsAdministrator(person))
        {
            return await dbContext.StormwaterJurisdictions.AnyAsync(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID);
        }

        if (!CanHoldJurisdictionAssignments(person))
        {
            return false;
        }

        return await dbContext.StormwaterJurisdictionPeople
            .AnyAsync(x => x.PersonID == person.PersonID && x.StormwaterJurisdictionID == stormwaterJurisdictionID);
    }

    /// <summary>
    /// True when <see cref="IsPersonAssignedToJurisdictionAsync"/> passes for every ID (and for an empty set).
    /// </summary>
    public static async Task<bool> IsPersonAssignedToJurisdictionsAsync(NeptuneDbContext dbContext, PersonDto person, IEnumerable<int> stormwaterJurisdictionIDs)
    {
        foreach (var stormwaterJurisdictionID in stormwaterJurisdictionIDs.Distinct())
        {
            if (!await IsPersonAssignedToJurisdictionAsync(dbContext, person, stormwaterJurisdictionID))
            {
                return false;
            }
        }

        return true;
    }

    public static Dictionary<int, int> ListCountByStormwaterJurisdiction(NeptuneDbContext dbContext)
    {
        return dbContext.StormwaterJurisdictionPeople.AsNoTracking().GroupBy(x => x.StormwaterJurisdictionID).Select(x => new { x.Key, Count = x.Count() })
            .ToDictionary(x => x.Key, x => x.Count);
    }

    public static async Task<List<PersonDisplayDto>> ListByStormwaterJurisdictionIDAsPersonDto(NeptuneDbContext dbContext, int stormwaterJurisdictionID)
    {
        var entities = await dbContext.StormwaterJurisdictionPeople
            .Include(x => x.Person)
            .ThenInclude(x => x.Organization)
            .AsNoTracking().Where(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID).ToListAsync();
        return entities.Select(x => x.Person.AsDisplayDto()).OrderBy(x => x.FullName).ToList();
    }

    /// <summary>
    /// Replaces the set of people assigned to a jurisdiction with the supplied PersonIDs — adds the
    /// newly-selected, removes the deselected, leaves unchanged rows in place (NPT-1061 item 4).
    /// </summary>
    public static async Task SetJurisdictionPeopleAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, List<int> personIDs)
    {
        var desiredPersonIDs = (personIDs ?? new List<int>()).Distinct().ToList();
        var existing = await dbContext.StormwaterJurisdictionPeople
            .Where(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID)
            .ToListAsync();
        var existingPersonIDs = existing.Select(x => x.PersonID).ToHashSet();

        var toRemove = existing.Where(x => !desiredPersonIDs.Contains(x.PersonID)).ToList();
        dbContext.StormwaterJurisdictionPeople.RemoveRange(toRemove);

        var toAdd = desiredPersonIDs
            .Where(id => !existingPersonIDs.Contains(id))
            .Select(id => new StormwaterJurisdictionPerson { StormwaterJurisdictionID = stormwaterJurisdictionID, PersonID = id });
        await dbContext.StormwaterJurisdictionPeople.AddRangeAsync(toAdd);

        await dbContext.SaveChangesAsync();
    }
}