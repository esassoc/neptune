using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;
using Microsoft.EntityFrameworkCore;

namespace Neptune.EFModels.Entities;

[Table("SimpleVisitFormResultAnswer")]
[Index("SimpleVisitFormID", "AnswerKey", Name = "AK_SimpleVisitFormResultAnswer_SimpleVisitFormID_AnswerKey", IsUnique = true)]
public partial class SimpleVisitFormResultAnswer
{
    [Key]
    public int SimpleVisitFormResultAnswerID { get; set; }

    public int SimpleVisitFormID { get; set; }

    [StringLength(100)]
    [Unicode(false)]
    public string AnswerKey { get; set; } = null!;

    [StringLength(200)]
    public string AnswerLabel { get; set; } = null!;

    public int? SimpleVisitResultID { get; set; }

    public int SortOrder { get; set; }

    public bool IsActive { get; set; }

    [ForeignKey("SimpleVisitFormID")]
    [InverseProperty("SimpleVisitFormResultAnswers")]
    public virtual SimpleVisitForm SimpleVisitForm { get; set; } = null!;
}
