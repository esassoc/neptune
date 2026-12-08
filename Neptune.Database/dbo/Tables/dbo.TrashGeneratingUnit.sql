CREATE TABLE [dbo].[TrashGeneratingUnit](
	[TrashGeneratingUnitID] [int] IDENTITY(1,1) NOT NULL CONSTRAINT [PK_TrashGeneratingUnit_TrashGeneratingUnitID] PRIMARY KEY,
	[StormwaterJurisdictionID] [int] NOT NULL CONSTRAINT [FK_TrashGeneratingUnit_StormwaterJurisdiction_StormwaterJurisdictionID] FOREIGN KEY REFERENCES [dbo].[StormwaterJurisdiction] ([StormwaterJurisdictionID]),
	[OnlandVisualTrashAssessmentAreaID] [int] NULL CONSTRAINT [FK_TrashGeneratingUnit_OnlandVisualTrashAssessmentArea_OnlandVisualTrashAssessmentAreaID] FOREIGN KEY REFERENCES [dbo].[OnlandVisualTrashAssessmentArea] ([OnlandVisualTrashAssessmentAreaID]),
	[LandUseBlockID] [int] NULL CONSTRAINT [FK_TrashGeneratingUnit_LandUseBlock_LandUseBlockID] FOREIGN KEY REFERENCES [dbo].[LandUseBlock] ([LandUseBlockID]),
	[TrashGeneratingUnitGeometry] [geometry] NOT NULL,
	[LastUpdateDate] [datetime] NULL CONSTRAINT [DF_TrashGeneratingUnit_LastUpdateDate]  DEFAULT (getdate()),
	[DelineationID] [int] NULL CONSTRAINT [FK_TrashGeneratingUnit_Delineation_DelineationID] FOREIGN KEY REFERENCES [dbo].[Delineation] ([DelineationID]),
	[WaterQualityManagementPlanID] [int] NULL CONSTRAINT [FK_TrashGeneratingUnit_WaterQualityManagementPlan_WaterQualityManagementPlanID] FOREIGN KEY REFERENCES [dbo].[WaterQualityManagementPlan] ([WaterQualityManagementPlanID]),
	-- NPT-1097: the unit's area in square meters, stored so the trash grids and results read a number instead
	-- of measuring every shape on each request. SQL Server recomputes it whenever the geometry changes. Null
	-- while the shape is invalid (measuring such a shape throws), and filled in when it is repaired.
	[AreaSquareMeters] AS (CASE WHEN [TrashGeneratingUnitGeometry].STIsValid() = 1 THEN [TrashGeneratingUnitGeometry].STArea() END) PERSISTED
)
GO

CREATE SPATIAL INDEX [SPATIAL_TrashGeneratingUnit_TrashGeneratingUnitGeometry] ON [dbo].[TrashGeneratingUnit]
(
	[TrashGeneratingUnitGeometry]
)USING  GEOMETRY_AUTO_GRID 
WITH (BOUNDING_BOX =(1.82653e+006, 636160, 1.89215e+006, 698756),
CELLS_PER_OBJECT = 8, PAD_INDEX = OFF, STATISTICS_NORECOMPUTE = OFF, SORT_IN_TEMPDB = OFF, DROP_EXISTING = OFF, ONLINE = OFF, ALLOW_ROW_LOCKS = ON, ALLOW_PAGE_LOCKS = ON)
GO

-- NPT-1097: covers the columns vTrashGeneratingUnitLoadStatistic and the Land Use Blocks grid's per-block area sum
-- read, so neither scans the table's in-row geometry.
CREATE NONCLUSTERED INDEX [IX_TrashGeneratingUnit_LandUseBlockID] ON [dbo].[TrashGeneratingUnit]
(
	[LandUseBlockID] ASC
)
INCLUDE ([AreaSquareMeters], [StormwaterJurisdictionID], [OnlandVisualTrashAssessmentAreaID], [DelineationID], [WaterQualityManagementPlanID], [LastUpdateDate])
GO