using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Neptune.Models.DataTransferObjects;
using Schemoto.SchemaNamespace;
using Schemoto.SchemaNamespace.DataTypes.DerivedTypes;

namespace Neptune.EFModels.Entities;

/// <summary>
/// The picklists a jurisdiction's Simple Visit Forms offer for picklist fields (NPT-1147; ported from
/// Qanat's DomainLists and SchemotoDomains). A form's schema refers to a list by its canonical name,
/// and a list is looked up live, not copied into the form when it is published. So an edit here
/// reaches every form that uses the list, and for that reason canonical names are made once and
/// never rewritten: a choice's canonical name is what an answer stores.
/// </summary>
public static partial class SimpleVisitPicklists
{
    // Leaves room for a "-NN" suffix inside the varchar(100) column.
    private const int CanonicalNameStemMaxLength = 90;

    public static async Task<bool> IsInJurisdictionAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitPicklistID)
    {
        return await dbContext.SimpleVisitPicklists.AsNoTracking()
            .AnyAsync(x => x.SimpleVisitPicklistID == simpleVisitPicklistID && x.StormwaterJurisdictionID == stormwaterJurisdictionID);
    }

    public static async Task<List<SimpleVisitPicklistDto>> ListAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID)
    {
        var picklists = await QueryAsDto(dbContext.SimpleVisitPicklists.AsNoTracking().Where(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID)).ToListAsync();
        await SetUsageAsync(dbContext, stormwaterJurisdictionID, picklists);
        return picklists;
    }

    public static async Task<SimpleVisitPicklistDto?> GetAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitPicklistID)
    {
        var picklists = await QueryAsDto(dbContext.SimpleVisitPicklists.AsNoTracking()
            .Where(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID && x.SimpleVisitPicklistID == simpleVisitPicklistID)).ToListAsync();
        await SetUsageAsync(dbContext, stormwaterJurisdictionID, picklists);
        return picklists.SingleOrDefault();
    }

    /// <summary>
    /// The named lists of one jurisdiction. A name that matches nothing is simply absent from the
    /// result, so a field that refers to a list that doesn't exist shows up as a validation error.
    /// </summary>
    public static async Task<List<SimpleVisitPicklistDto>> ResolveAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, IEnumerable<string> canonicalNames, bool withUsage = false)
    {
        var requested = canonicalNames.Where(x => !string.IsNullOrWhiteSpace(x)).Distinct().ToList();
        if (requested.Count == 0)
        {
            return [];
        }

        var picklists = await QueryAsDto(dbContext.SimpleVisitPicklists.AsNoTracking()
            .Where(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID && requested.Contains(x.CanonicalName))).ToListAsync();
        if (withUsage)
        {
            await SetUsageAsync(dbContext, stormwaterJurisdictionID, picklists);
        }
        return picklists;
    }

    /// <summary>The canonical names of every picklist a schema's fields refer to.</summary>
    public static List<string> CanonicalNamesIn(Schema? schema)
    {
        return SimpleVisitForms.FieldsOf(schema).Select(x => x.DataType).OfType<DomainReferenceType>()
            .Select(x => x.DomainCanonicalName).Where(x => !string.IsNullOrWhiteSpace(x)).Distinct().ToList();
    }

    /// <summary>
    /// The <c>{"Domains": [...]}</c> bag Schemoto reads picklists from when it validates a schema.
    /// Built as JSON because the member names are the contract (<c>VersionNumber</c> and
    /// <c>DomainItems</c>): getting them wrong reports the same "could not find a DomainList" error
    /// as passing nothing. Inactive choices are left out, so they can't be picked for a new answer.
    /// </summary>
    public static JsonObject BuildAdditionalProperties(IEnumerable<SimpleVisitPicklistDto> picklists)
    {
        var additionalProperties = new JsonObject();
        var domainNodes = new JsonArray();
        foreach (var picklist in picklists)
        {
            var itemNodes = new JsonArray();
            foreach (var item in picklist.Items.Where(x => x.IsActive))
            {
                itemNodes.Add(new JsonObject
                {
                    ["CanonicalName"] = item.CanonicalName,
                    ["Name"] = item.ItemName,
                    ["ParentItemValue"] = null,
                });
            }
            domainNodes.Add(new JsonObject
            {
                ["CanonicalName"] = picklist.CanonicalName,
                ["Name"] = picklist.PicklistName,
                ["VersionNumber"] = PicklistVersion,
                ["DomainItems"] = itemNodes,
            });
        }

        if (domainNodes.Count > 0)
        {
            additionalProperties["Domains"] = domainNodes;
        }
        return additionalProperties;
    }

    /// <summary>Picklists aren't versioned; every field refers to version 1.</summary>
    public const int PicklistVersion = 1;

    public const int MaxItemCount = 500;

    public static async Task<List<ErrorMessage>> ValidateUpsertAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int? simpleVisitPicklistID, SimpleVisitPicklistUpsertDto upsertDto)
    {
        var errors = new List<ErrorMessage>();

        if (upsertDto.Items.Count > MaxItemCount)
        {
            errors.Add(new ErrorMessage("Items", $"A picklist can have at most {MaxItemCount} choices."));
            return errors;
        }

        // The annotations check each choice but pass over a null one, and a blank name.
        if (upsertDto.Items.Any(x => x == null || string.IsNullOrWhiteSpace(x.ItemName)))
        {
            errors.Add(new ErrorMessage("Items", "Every choice needs a name."));
            return errors;
        }
        if (string.IsNullOrWhiteSpace(upsertDto.PicklistName))
        {
            errors.Add(new ErrorMessage("PicklistName", "The picklist needs a name."));
            return errors;
        }

        var name = upsertDto.PicklistName.Trim();
        var otherNames = await dbContext.SimpleVisitPicklists.AsNoTracking()
            .Where(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID && x.SimpleVisitPicklistID != simpleVisitPicklistID)
            .Select(x => x.PicklistName).ToListAsync();
        if (otherNames.Any(x => string.Equals(x.Trim(), name, StringComparison.OrdinalIgnoreCase)))
        {
            errors.Add(new ErrorMessage("PicklistName", $"This jurisdiction already has a picklist named \"{name}\"."));
        }

        foreach (var duplicateName in upsertDto.Items.GroupBy(x => x.ItemName.Trim(), StringComparer.OrdinalIgnoreCase).Where(x => x.Count() > 1).Select(x => x.Key))
        {
            errors.Add(new ErrorMessage("Items", $"Two choices can't both be named \"{duplicateName}\"."));
        }

        if (!upsertDto.Items.Any(x => x.IsActive))
        {
            errors.Add(new ErrorMessage("Items", "At least one choice must be active."));
        }

        var existingItems = simpleVisitPicklistID == null
            ? []
            : await dbContext.SimpleVisitPicklistItems.AsNoTracking().Where(x => x.SimpleVisitPicklistID == simpleVisitPicklistID)
                .Select(x => new { x.SimpleVisitPicklistItemID, x.CanonicalName, x.ItemName }).ToListAsync();
        var existingItemIDs = existingItems.Select(x => x.SimpleVisitPicklistItemID).ToHashSet();
        var submittedItemIDs = upsertDto.Items.Where(x => x.SimpleVisitPicklistItemID.HasValue).Select(x => x.SimpleVisitPicklistItemID!.Value).ToList();
        if (submittedItemIDs.Count != submittedItemIDs.Distinct().Count() || submittedItemIDs.Any(x => !existingItemIDs.Contains(x)))
        {
            errors.Add(new ErrorMessage("Items", "The choices sent don't match this picklist's choices. Reload the picklist and try again."));
            return errors;
        }

        // Schemoto matches a stored answer against a choice's name as readily as against its
        // canonical name, so a name equal to another choice's canonical name would take over the
        // answers stored under that one.
        foreach (var itemDto in upsertDto.Items)
        {
            var itemName = itemDto.ItemName.Trim();
            var canonicalNameOwner = existingItems.FirstOrDefault(x => x.SimpleVisitPicklistItemID != itemDto.SimpleVisitPicklistItemID && string.Equals(x.CanonicalName, itemName, StringComparison.Ordinal));
            if (canonicalNameOwner != null)
            {
                errors.Add(new ErrorMessage("Items", $"\"{itemName}\" can't be used as a name: it is the stored value of the choice \"{canonicalNameOwner.ItemName}\"."));
            }
        }

        var removedItems = existingItems.Where(x => !submittedItemIDs.Contains(x.SimpleVisitPicklistItemID)).ToList();
        if (removedItems.Count > 0)
        {
            var existing = await GetAsync(dbContext, stormwaterJurisdictionID, simpleVisitPicklistID!.Value);
            if (existing is { IsUsedByPublishedForm: true })
            {
                foreach (var removedItem in removedItems)
                {
                    errors.Add(new ErrorMessage("Items", $"A published form uses this picklist, so \"{removedItem.ItemName}\" can't be removed. Make it inactive instead."));
                }
            }
        }

        return errors;
    }

    /// <summary>
    /// Checks a new or changed picklist and saves it, as one step under the jurisdiction's lock
    /// (<see cref="SimpleVisitForms.RunLockedAsync{T}"/>). Pass no ID to create one. Found is false
    /// when the list to change isn't this jurisdiction's, or has just been deleted.
    /// </summary>
    public static async Task<SimpleVisitPicklistSaveResult> SaveAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int? simpleVisitPicklistID, SimpleVisitPicklistUpsertDto upsertDto, int callingPersonID)
    {
        return await SimpleVisitForms.RunLockedAsync(dbContext, stormwaterJurisdictionID, async () =>
        {
            if (simpleVisitPicklistID.HasValue && !await IsInJurisdictionAsync(dbContext, stormwaterJurisdictionID, simpleVisitPicklistID.Value))
            {
                return new SimpleVisitPicklistSaveResult(false, [], null);
            }

            var errors = await ValidateUpsertAsync(dbContext, stormwaterJurisdictionID, simpleVisitPicklistID, upsertDto);
            if (errors.Count > 0)
            {
                return new SimpleVisitPicklistSaveResult(true, errors, null);
            }

            var picklist = simpleVisitPicklistID.HasValue
                ? await UpdateAsync(dbContext, stormwaterJurisdictionID, simpleVisitPicklistID.Value, upsertDto, callingPersonID)
                : await CreateAsync(dbContext, stormwaterJurisdictionID, upsertDto, callingPersonID);
            return new SimpleVisitPicklistSaveResult(true, errors, picklist);
        });
    }

    /// <summary>Checks that no form uses the list and deletes it, as one step under the jurisdiction's lock.</summary>
    public static async Task<SimpleVisitPicklistSaveResult> DeleteIfUnusedAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitPicklistID)
    {
        return await SimpleVisitForms.RunLockedAsync(dbContext, stormwaterJurisdictionID, async () =>
        {
            if (!await IsInJurisdictionAsync(dbContext, stormwaterJurisdictionID, simpleVisitPicklistID))
            {
                return new SimpleVisitPicklistSaveResult(false, [], null);
            }

            var errors = await ValidateDeleteAsync(dbContext, stormwaterJurisdictionID, simpleVisitPicklistID);
            if (errors.Count == 0)
            {
                await DeleteAsync(dbContext, stormwaterJurisdictionID, simpleVisitPicklistID);
            }
            return new SimpleVisitPicklistSaveResult(true, errors, null);
        });
    }

    internal static async Task<SimpleVisitPicklistDto> CreateAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, SimpleVisitPicklistUpsertDto upsertDto, int callingPersonID)
    {
        var name = upsertDto.PicklistName.Trim();
        var takenCanonicalNames = (await dbContext.SimpleVisitPicklists.AsNoTracking().Where(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID)
            .Select(x => x.CanonicalName).ToListAsync()).ToHashSet(StringComparer.OrdinalIgnoreCase);

        var picklist = new SimpleVisitPicklist
        {
            StormwaterJurisdictionID = stormwaterJurisdictionID,
            CanonicalName = UniqueCanonicalName(ToCanonicalName(name, "picklist"), takenCanonicalNames),
            PicklistName = name,
            CreatePersonID = callingPersonID,
            CreateDate = DateTime.UtcNow,
        };

        var takenItemCanonicalNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        for (var index = 0; index < upsertDto.Items.Count; index++)
        {
            var itemDto = upsertDto.Items[index];
            picklist.SimpleVisitPicklistItems.Add(new SimpleVisitPicklistItem
            {
                CanonicalName = NewItemCanonicalName(itemDto, upsertDto, takenItemCanonicalNames),
                ItemName = itemDto.ItemName.Trim(),
                SortOrder = SortOrderFor(index),
                IsActive = itemDto.IsActive,
            });
        }

        await dbContext.SimpleVisitPicklists.AddAsync(picklist);
        await dbContext.SaveChangesAsync();
        return (await GetAsync(dbContext, stormwaterJurisdictionID, picklist.SimpleVisitPicklistID))!;
    }

    internal static async Task<SimpleVisitPicklistDto> UpdateAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitPicklistID, SimpleVisitPicklistUpsertDto upsertDto, int callingPersonID)
    {
        var picklist = await dbContext.SimpleVisitPicklists.Include(x => x.SimpleVisitPicklistItems)
            .SingleAsync(x => x.SimpleVisitPicklistID == simpleVisitPicklistID && x.StormwaterJurisdictionID == stormwaterJurisdictionID);
        picklist.PicklistName = upsertDto.PicklistName.Trim();
        picklist.UpdatePersonID = callingPersonID;
        picklist.UpdateDate = DateTime.UtcNow;

        // Starts with every canonical name the list held before this save, removed choices included,
        // so a new choice can't reuse a name being removed in the same save.
        var takenItemCanonicalNames = picklist.SimpleVisitPicklistItems.Select(x => x.CanonicalName).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var existingItemsByID = picklist.SimpleVisitPicklistItems.ToDictionary(x => x.SimpleVisitPicklistItemID);
        var submittedItemIDs = upsertDto.Items.Where(x => x.SimpleVisitPicklistItemID.HasValue).Select(x => x.SimpleVisitPicklistItemID!.Value).ToHashSet();
        dbContext.SimpleVisitPicklistItems.RemoveRange(picklist.SimpleVisitPicklistItems.Where(x => !submittedItemIDs.Contains(x.SimpleVisitPicklistItemID)).ToList());

        for (var index = 0; index < upsertDto.Items.Count; index++)
        {
            var itemDto = upsertDto.Items[index];
            if (itemDto.SimpleVisitPicklistItemID.HasValue)
            {
                var existingItem = existingItemsByID[itemDto.SimpleVisitPicklistItemID.Value];
                existingItem.ItemName = itemDto.ItemName.Trim();
                existingItem.IsActive = itemDto.IsActive;
                existingItem.SortOrder = SortOrderFor(index);
            }
            else
            {
                picklist.SimpleVisitPicklistItems.Add(new SimpleVisitPicklistItem
                {
                    CanonicalName = NewItemCanonicalName(itemDto, upsertDto, takenItemCanonicalNames),
                    ItemName = itemDto.ItemName.Trim(),
                    SortOrder = SortOrderFor(index),
                    IsActive = itemDto.IsActive,
                });
            }
        }

        await dbContext.SaveChangesAsync();
        return (await GetAsync(dbContext, stormwaterJurisdictionID, simpleVisitPicklistID))!;
    }

    public static async Task<List<ErrorMessage>> ValidateDeleteAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitPicklistID)
    {
        var errors = new List<ErrorMessage>();
        var picklist = await GetAsync(dbContext, stormwaterJurisdictionID, simpleVisitPicklistID);
        if (picklist is { IsUsedByPublishedForm: true })
        {
            errors.Add(new ErrorMessage("Picklist", "A published form uses this picklist, so it can't be deleted. Make the choices you no longer want inactive instead."));
        }
        else if (picklist is { IsInUse: true })
        {
            errors.Add(new ErrorMessage("Picklist", "A draft form has a field that uses this picklist. Remove that field or point it at another picklist first."));
        }
        return errors;
    }

    /// <summary>The choices go with it, through the foreign key's ON DELETE CASCADE.</summary>
    internal static async Task DeleteAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, int simpleVisitPicklistID)
    {
        await dbContext.SimpleVisitPicklists
            .Where(x => x.SimpleVisitPicklistID == simpleVisitPicklistID && x.StormwaterJurisdictionID == stormwaterJurisdictionID)
            .ExecuteDeleteAsync();
    }

    /// <summary>A lowercase, hyphenated name made from a label, e.g. "Filter Media" → "filter-media".</summary>
    public static string ToCanonicalName(string text, string fallback)
    {
        var slug = NonSlugCharacters().Replace(text.Trim().ToLowerInvariant(), "-").Trim('-');
        if (slug.Length > CanonicalNameStemMaxLength)
        {
            slug = slug[..CanonicalNameStemMaxLength].TrimEnd('-');
        }
        return slug.Length == 0 ? fallback : slug;
    }

    /// <summary>Adds "-2", "-3", ... until the name is free, then marks it taken.</summary>
    public static string UniqueCanonicalName(string stem, HashSet<string> takenCanonicalNames, HashSet<string>? alsoAvoid = null)
    {
        var candidate = stem;
        for (var suffix = 2; takenCanonicalNames.Contains(candidate) || (alsoAvoid?.Contains(candidate) ?? false); suffix++)
        {
            candidate = $"{stem}-{suffix}";
        }
        takenCanonicalNames.Add(candidate);
        return candidate;
    }

    private static IQueryable<SimpleVisitPicklistDto> QueryAsDto(IQueryable<SimpleVisitPicklist> picklists)
    {
        return picklists.OrderBy(x => x.PicklistName).Select(x => new SimpleVisitPicklistDto
        {
            SimpleVisitPicklistID = x.SimpleVisitPicklistID,
            StormwaterJurisdictionID = x.StormwaterJurisdictionID,
            CanonicalName = x.CanonicalName,
            PicklistName = x.PicklistName,
            Items = x.SimpleVisitPicklistItems.OrderBy(y => y.SortOrder).ThenBy(y => y.ItemName).Select(y => new SimpleVisitPicklistItemDto
            {
                SimpleVisitPicklistItemID = y.SimpleVisitPicklistItemID,
                CanonicalName = y.CanonicalName,
                ItemName = y.ItemName,
                SortOrder = y.SortOrder,
                IsActive = y.IsActive,
            }).ToList(),
        });
    }

    /// <summary>
    /// Marks which lists a form uses. Every version counts, superseded ones too: a visit completed
    /// on an old version still shows its answers from the list. This reads and parses every version
    /// of the jurisdiction's forms on each call, which is fine for a handful of versions; a link
    /// table would be the fix if histories grow long.
    /// </summary>
    private static async Task SetUsageAsync(NeptuneDbContext dbContext, int stormwaterJurisdictionID, List<SimpleVisitPicklistDto> picklists)
    {
        if (picklists.Count == 0)
        {
            return;
        }

        var forms = await dbContext.SimpleVisitForms.AsNoTracking().Where(x => x.StormwaterJurisdictionID == stormwaterJurisdictionID)
            .Select(x => new { IsPublished = x.PublishedDate != null, x.CustomFieldSchema }).ToListAsync();
        var usedByAnyForm = new HashSet<string>(StringComparer.Ordinal);
        var usedByPublishedForm = new HashSet<string>(StringComparer.Ordinal);
        foreach (var form in forms)
        {
            // Parsed, not searched as text: the name can also appear inside a label or a longer name.
            foreach (var canonicalName in CanonicalNamesIn(SimpleVisitForms.DeserializeSchema(form.CustomFieldSchema)))
            {
                usedByAnyForm.Add(canonicalName);
                if (form.IsPublished)
                {
                    usedByPublishedForm.Add(canonicalName);
                }
            }
        }

        foreach (var picklist in picklists)
        {
            picklist.IsInUse = usedByAnyForm.Contains(picklist.CanonicalName);
            picklist.IsUsedByPublishedForm = usedByPublishedForm.Contains(picklist.CanonicalName);
        }
    }

    /// <summary>Also kept clear of the other choices' names, which Schemoto would match a stored answer against.</summary>
    private static string NewItemCanonicalName(SimpleVisitPicklistItemUpsertDto itemDto, SimpleVisitPicklistUpsertDto upsertDto, HashSet<string> takenItemCanonicalNames)
    {
        var otherNames = upsertDto.Items.Where(x => x != itemDto).Select(x => x.ItemName.Trim()).ToHashSet(StringComparer.Ordinal);
        return UniqueCanonicalName(ToCanonicalName(itemDto.ItemName, "choice"), takenItemCanonicalNames, otherNames);
    }

    private static int SortOrderFor(int index)
    {
        return (index + 1) * 10;
    }

    [GeneratedRegex("[^a-z0-9]+")]
    private static partial Regex NonSlugCharacters();
}

/// <summary>The outcome of saving or deleting a picklist. Found is false when it isn't this jurisdiction's list.</summary>
public record SimpleVisitPicklistSaveResult(bool Found, List<ErrorMessage> Errors, SimpleVisitPicklistDto? Picklist);
