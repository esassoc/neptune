using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;
using Microsoft.EntityFrameworkCore;
using NetTopologySuite.Geometries;

namespace Neptune.EFModels.Entities;

[Table("TrashGeneratingUnit4326")]
[Index("TrashGeneratingUnitID", Name = "IX_TrashGeneratingUnit4326_TrashGeneratingUnitID")]
[Index("TrashGeneratingUnit4326Geometry", Name = "SPATIAL_TrashGeneratingUnit4326_TrashGeneratingUnit4326Geometry")]
public partial class TrashGeneratingUnit4326
{
    [Key]
    public int TrashGeneratingUnit4326ID { get; set; }

    public int StormwaterJurisdictionID { get; set; }

    public int? OnlandVisualTrashAssessmentAreaID { get; set; }

    public int? LandUseBlockID { get; set; }

    [Column(TypeName = "geometry")]
    public Geometry TrashGeneratingUnit4326Geometry { get; set; } = null!;

    [Column(TypeName = "datetime")]
    public DateTime? LastUpdateDate { get; set; }

    public int? DelineationID { get; set; }

    public int? WaterQualityManagementPlanID { get; set; }

    public int? TrashGeneratingUnitID { get; set; }

    public double? MapShapeArea { get; set; }

    public double? MapShapeMinX { get; set; }

    public double? MapShapeMinY { get; set; }

    public double? MapShapeMaxX { get; set; }

    public double? MapShapeMaxY { get; set; }

    public double? MapShapeCornerX { get; set; }

    public double? MapShapeCornerY { get; set; }

    public bool? IsPolygonal { get; set; }

    [ForeignKey("LandUseBlockID")]
    [InverseProperty("TrashGeneratingUnit4326s")]
    public virtual LandUseBlock? LandUseBlock { get; set; }

    [ForeignKey("OnlandVisualTrashAssessmentAreaID")]
    [InverseProperty("TrashGeneratingUnit4326s")]
    public virtual OnlandVisualTrashAssessmentArea? OnlandVisualTrashAssessmentArea { get; set; }

    [ForeignKey("StormwaterJurisdictionID")]
    [InverseProperty("TrashGeneratingUnit4326s")]
    public virtual StormwaterJurisdiction StormwaterJurisdiction { get; set; } = null!;

    [ForeignKey("TrashGeneratingUnitID")]
    [InverseProperty("TrashGeneratingUnit4326s")]
    public virtual TrashGeneratingUnit? TrashGeneratingUnit { get; set; }

    [ForeignKey("WaterQualityManagementPlanID")]
    [InverseProperty("TrashGeneratingUnit4326s")]
    public virtual WaterQualityManagementPlan? WaterQualityManagementPlan { get; set; }
}
