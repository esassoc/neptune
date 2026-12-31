using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;
using Microsoft.EntityFrameworkCore;

namespace Neptune.EFModels.Entities;

[Table("SimpleVisitPicklistItem")]
[Index("SimpleVisitPicklistID", "CanonicalName", Name = "AK_SimpleVisitPicklistItem_SimpleVisitPicklistID_CanonicalName", IsUnique = true)]
public partial class SimpleVisitPicklistItem
{
    [Key]
    public int SimpleVisitPicklistItemID { get; set; }

    public int SimpleVisitPicklistID { get; set; }

    [StringLength(100)]
    [Unicode(false)]
    public string CanonicalName { get; set; } = null!;

    [StringLength(200)]
    public string ItemName { get; set; } = null!;

    public int SortOrder { get; set; }

    public bool IsActive { get; set; }

    [ForeignKey("SimpleVisitPicklistID")]
    [InverseProperty("SimpleVisitPicklistItems")]
    public virtual SimpleVisitPicklist SimpleVisitPicklist { get; set; } = null!;
}
