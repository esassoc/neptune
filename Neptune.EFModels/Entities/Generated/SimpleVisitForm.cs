using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;
using Microsoft.EntityFrameworkCore;

namespace Neptune.EFModels.Entities;

[Table("SimpleVisitForm")]
[Index("StormwaterJurisdictionID", "SimpleVisitFormTypeID", "VersionNumber", Name = "AK_SimpleVisitForm_StormwaterJurisdictionID_SimpleVisitFormTypeID_VersionNumber", IsUnique = true)]
public partial class SimpleVisitForm
{
    [Key]
    public int SimpleVisitFormID { get; set; }

    public int StormwaterJurisdictionID { get; set; }

    public int SimpleVisitFormTypeID { get; set; }

    public int VersionNumber { get; set; }

    [StringLength(100)]
    public string? ResultQuestionLabel { get; set; }

    public string CustomFieldSchema { get; set; } = null!;

    [Column(TypeName = "datetime")]
    public DateTime? PublishedDate { get; set; }

    public int? PublishedPersonID { get; set; }

    public int CreatePersonID { get; set; }

    [Column(TypeName = "datetime")]
    public DateTime CreateDate { get; set; }

    public int? UpdatePersonID { get; set; }

    [Column(TypeName = "datetime")]
    public DateTime? UpdateDate { get; set; }

    [ForeignKey("CreatePersonID")]
    [InverseProperty("SimpleVisitFormCreatePeople")]
    public virtual Person CreatePerson { get; set; } = null!;

    [ForeignKey("PublishedPersonID")]
    [InverseProperty("SimpleVisitFormPublishedPeople")]
    public virtual Person? PublishedPerson { get; set; }

    [InverseProperty("SimpleVisitForm")]
    public virtual ICollection<SimpleVisitFormResultAnswer> SimpleVisitFormResultAnswers { get; set; } = new List<SimpleVisitFormResultAnswer>();

    [ForeignKey("StormwaterJurisdictionID")]
    [InverseProperty("SimpleVisitForms")]
    public virtual StormwaterJurisdiction StormwaterJurisdiction { get; set; } = null!;

    [ForeignKey("UpdatePersonID")]
    [InverseProperty("SimpleVisitFormUpdatePeople")]
    public virtual Person? UpdatePerson { get; set; }
}
