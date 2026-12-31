using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;
using Microsoft.EntityFrameworkCore;

namespace Neptune.EFModels.Entities;

[Table("SimpleVisitPicklist")]
[Index("StormwaterJurisdictionID", "CanonicalName", Name = "AK_SimpleVisitPicklist_StormwaterJurisdictionID_CanonicalName", IsUnique = true)]
[Index("StormwaterJurisdictionID", "PicklistName", Name = "AK_SimpleVisitPicklist_StormwaterJurisdictionID_PicklistName", IsUnique = true)]
public partial class SimpleVisitPicklist
{
    [Key]
    public int SimpleVisitPicklistID { get; set; }

    public int StormwaterJurisdictionID { get; set; }

    [StringLength(100)]
    [Unicode(false)]
    public string CanonicalName { get; set; } = null!;

    [StringLength(200)]
    public string PicklistName { get; set; } = null!;

    public int CreatePersonID { get; set; }

    [Column(TypeName = "datetime")]
    public DateTime CreateDate { get; set; }

    public int? UpdatePersonID { get; set; }

    [Column(TypeName = "datetime")]
    public DateTime? UpdateDate { get; set; }

    [ForeignKey("CreatePersonID")]
    [InverseProperty("SimpleVisitPicklistCreatePeople")]
    public virtual Person CreatePerson { get; set; } = null!;

    [InverseProperty("SimpleVisitPicklist")]
    public virtual ICollection<SimpleVisitPicklistItem> SimpleVisitPicklistItems { get; set; } = new List<SimpleVisitPicklistItem>();

    [ForeignKey("StormwaterJurisdictionID")]
    [InverseProperty("SimpleVisitPicklists")]
    public virtual StormwaterJurisdiction StormwaterJurisdiction { get; set; } = null!;

    [ForeignKey("UpdatePersonID")]
    [InverseProperty("SimpleVisitPicklistUpdatePeople")]
    public virtual Person? UpdatePerson { get; set; }
}
