using System.ComponentModel.DataAnnotations;

namespace Neptune.Models.DataTransferObjects;

/// <summary>One version of a jurisdiction's form, without its questions: for the version list.</summary>
public class SimpleVisitFormSimpleDto
{
    public int SimpleVisitFormID { get; set; }
    public int StormwaterJurisdictionID { get; set; }
    public int SimpleVisitFormTypeID { get; set; }
    public int VersionNumber { get; set; }
    public bool IsDraft { get; set; }
    public DateTime? PublishedDate { get; set; }
    public string? PublishedPersonName { get; set; }
    public DateTime CreateDate { get; set; }
    public DateTime? UpdateDate { get; set; }
}

/// <summary>
/// One version of a jurisdiction's Simple Assessment or Simple Maintenance form (NPT-1147).
/// </summary>
public class SimpleVisitFormDto
{
    /// <summary>Null for the default form, which a jurisdiction has until it publishes its own.</summary>
    public int? SimpleVisitFormID { get; set; }
    public int StormwaterJurisdictionID { get; set; }
    public int SimpleVisitFormTypeID { get; set; }
    /// <summary>0 for the default form.</summary>
    public int VersionNumber { get; set; }
    public bool IsDraft { get; set; }
    public bool IsDefault { get; set; }
    public DateTime? PublishedDate { get; set; }
    public string? PublishedPersonName { get; set; }
    public DateTime? UpdateDate { get; set; }

    /// <summary>What the jurisdiction calls the Result question. Null on a Simple Maintenance form.</summary>
    public string? ResultQuestionLabel { get; set; }

    /// <summary>The questions every form of this type has, in order. They come before the custom fields.</summary>
    public List<SimpleVisitFormBuiltInQuestionDto> BuiltInQuestions { get; set; } = [];

    /// <summary>The Result answers as set up for this version, active and inactive. Empty when none are set up.</summary>
    public List<SimpleVisitFormResultAnswerDto> ResultAnswers { get; set; } = [];

    /// <summary>
    /// The Result answers an inspector chooses from: the active <see cref="ResultAnswers"/>, or
    /// Pass / Fail / Not Assessable when there are none. Empty on a Simple Maintenance form.
    /// </summary>
    public List<SimpleVisitFormResultAnswerDto> InspectorResultAnswers { get; set; } = [];

    /// <summary>The jurisdiction's own fields, as a Schemoto schema in JSON.</summary>
    public string CustomFieldSchemaJson { get; set; } = "";

    /// <summary>The picklists the custom fields refer to.</summary>
    public List<SimpleVisitPicklistDto> Picklists { get; set; } = [];

    /// <summary>
    /// Every custom field any published version of this form has had, superseded versions included.
    /// A draft field with one of these stored names must keep its type and, for a picklist field,
    /// its picklist; a new field must not take one of these names.
    /// </summary>
    public List<SimpleVisitFormPublishedFieldDto> PublishedFields { get; set; } = [];
}

public class SimpleVisitFormPublishedFieldDto
{
    /// <summary>The name answers are stored under.</summary>
    public string CanonicalName { get; set; } = "";
    /// <summary>The field's label in the newest published version that had it.</summary>
    public string Name { get; set; } = "";
    /// <summary>The Schemoto type name: String, Integer, Decimal, Date, Boolean or DomainReference.</summary>
    public string DataTypeName { get; set; } = "";
    /// <summary>The picklist a picklist field uses. Null for other types.</summary>
    public string? PicklistCanonicalName { get; set; }
}

public class SimpleVisitFormBuiltInQuestionDto
{
    /// <summary>Result, Notes, Photos, MaintenanceType or AdditionalNotes.</summary>
    public string QuestionKey { get; set; } = "";
    public string Label { get; set; } = "";
    /// <summary>Choice, Text or Photos.</summary>
    public string QuestionType { get; set; } = "";
    public bool IsRequired { get; set; }
}

public class SimpleVisitFormResultAnswerDto
{
    /// <summary>What a visit stores for this answer. It stays the same from one version of the form to the next.</summary>
    public string AnswerKey { get; set; } = "";
    public string AnswerLabel { get; set; } = "";
    /// <summary>The countywide result this answer stands for. Null only on a draft.</summary>
    public int? SimpleVisitResultID { get; set; }
    public int SortOrder { get; set; }
    public bool IsActive { get; set; }
}

public class SimpleVisitFormUpsertDto
{
    /// <summary>
    /// The draft this save was made from: the SimpleVisitFormID of the draft the editor loaded, or
    /// null when there was no draft and it started from the published form. The save is refused
    /// when that is no longer the form's draft (it was published or discarded, or someone else
    /// started one).
    /// </summary>
    public int? ExpectedDraftID { get; set; }

    [MaxLength(100)]
    public string? ResultQuestionLabel { get; set; }

    /// <summary>In display order. Leave empty on a Simple Maintenance form.</summary>
    public List<SimpleVisitFormResultAnswerUpsertDto> ResultAnswers { get; set; } = [];

    /// <summary>The jurisdiction's own fields, as a Schemoto schema in JSON. Null or empty means no custom fields.</summary>
    [MaxLength(200_000)]
    public string? CustomFieldSchemaJson { get; set; }
}

public class SimpleVisitFormResultAnswerUpsertDto
{
    /// <summary>Null for a new answer; the server makes one from the label.</summary>
    [MaxLength(100)]
    public string? AnswerKey { get; set; }

    [Required]
    [MaxLength(200)]
    public string AnswerLabel { get; set; } = "";

    public int? SimpleVisitResultID { get; set; }
    public bool IsActive { get; set; } = true;
}
