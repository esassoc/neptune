using System.ComponentModel.DataAnnotations;

namespace Neptune.Models.DataTransferObjects;

/// <summary>A jurisdiction's list of choices for picklist fields on its Simple Visit Forms (NPT-1147).</summary>
public class SimpleVisitPicklistDto
{
    public int SimpleVisitPicklistID { get; set; }
    public int StormwaterJurisdictionID { get; set; }
    /// <summary>The name a form's schema refers to the list by. Set once, when the list is created.</summary>
    public string CanonicalName { get; set; } = "";
    public string PicklistName { get; set; } = "";
    /// <summary>Every choice, active and inactive, in display order.</summary>
    public List<SimpleVisitPicklistItemDto> Items { get; set; } = [];
    /// <summary>True when a draft or published form has a field that uses this list.</summary>
    public bool IsInUse { get; set; }
    /// <summary>True when a published form uses this list, so its choices can be made inactive but not removed.</summary>
    public bool IsUsedByPublishedForm { get; set; }
}

public class SimpleVisitPicklistItemDto
{
    public int SimpleVisitPicklistItemID { get; set; }
    /// <summary>What an answer stores for this choice. Set once, when the choice is added.</summary>
    public string CanonicalName { get; set; } = "";
    public string ItemName { get; set; } = "";
    public int SortOrder { get; set; }
    public bool IsActive { get; set; }
}

public class SimpleVisitPicklistUpsertDto
{
    [Required]
    [MaxLength(200)]
    public string PicklistName { get; set; } = "";

    /// <summary>In display order.</summary>
    [Required]
    public List<SimpleVisitPicklistItemUpsertDto> Items { get; set; } = [];
}

public class SimpleVisitPicklistItemUpsertDto
{
    /// <summary>Null for a new choice.</summary>
    public int? SimpleVisitPicklistItemID { get; set; }

    [Required]
    [MaxLength(200)]
    public string ItemName { get; set; } = "";

    public bool IsActive { get; set; } = true;
}
