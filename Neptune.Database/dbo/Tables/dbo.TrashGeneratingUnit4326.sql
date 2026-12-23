CREATE TABLE [dbo].[TrashGeneratingUnit4326](
	[TrashGeneratingUnit4326ID] [int] IDENTITY(1,1) NOT NULL CONSTRAINT [PK_TrashGeneratingUnit4326_TrashGeneratingUnit4326ID] PRIMARY KEY,
	[StormwaterJurisdictionID] [int] NOT NULL CONSTRAINT [FK_TrashGeneratingUnit4326_StormwaterJurisdiction_StormwaterJurisdictionID] FOREIGN KEY REFERENCES [dbo].[StormwaterJurisdiction] ([StormwaterJurisdictionID]),
	[OnlandVisualTrashAssessmentAreaID] [int] NULL CONSTRAINT [FK_TrashGeneratingUnit4326_OnlandVisualTrashAssessmentArea_OnlandVisualTrashAssessmentAreaID] FOREIGN KEY REFERENCES [dbo].[OnlandVisualTrashAssessmentArea] ([OnlandVisualTrashAssessmentAreaID]),
	[LandUseBlockID] [int] NULL CONSTRAINT [FK_TrashGeneratingUnit4326_LandUseBlock_LandUseBlockID] FOREIGN KEY REFERENCES [dbo].[LandUseBlock] ([LandUseBlockID]),
	[TrashGeneratingUnit4326Geometry] [geometry] NOT NULL,
	[LastUpdateDate] [datetime] NULL CONSTRAINT [DF_TrashGeneratingUnit4326_LastUpdateDate]  DEFAULT (getdate()),
	[DelineationID] [int] NULL,
	[WaterQualityManagementPlanID] [int] NULL CONSTRAINT [FK_TrashGeneratingUnit4326_WaterQualityManagementPlan_WaterQualityManagementPlanID] FOREIGN KEY REFERENCES [dbo].[WaterQualityManagementPlan] ([WaterQualityManagementPlanID]),
	[TrashGeneratingUnitID] [int] NULL CONSTRAINT [FK_TrashGeneratingUnit4326_TrashGeneratingUnit_TrashGeneratingUnitID] FOREIGN KEY REFERENCES [dbo].[TrashGeneratingUnit] ([TrashGeneratingUnitID]),
	-- NPT-1165: what a zoomed-out map tile needs to know about a shape, stored so the tile read compares
	-- plain numbers instead of asking SQL Server to measure every shape each time: its area, its bounding
	-- box and its first corner, all in degrees (EPSG:4326). They are null while the shape is one SQL Server
	-- calls invalid (measuring such a shape throws), and are filled in when it is repaired.
	[MapShapeArea] AS (CASE WHEN [TrashGeneratingUnit4326Geometry].STIsValid() = 1 THEN [TrashGeneratingUnit4326Geometry].STArea() END) PERSISTED,
	[MapShapeMinX] AS (CASE WHEN [TrashGeneratingUnit4326Geometry].STIsValid() = 1 THEN [TrashGeneratingUnit4326Geometry].STEnvelope().STPointN(1).STX END) PERSISTED,
	[MapShapeMinY] AS (CASE WHEN [TrashGeneratingUnit4326Geometry].STIsValid() = 1 THEN [TrashGeneratingUnit4326Geometry].STEnvelope().STPointN(1).STY END) PERSISTED,
	[MapShapeMaxX] AS (CASE WHEN [TrashGeneratingUnit4326Geometry].STIsValid() = 1 THEN [TrashGeneratingUnit4326Geometry].STEnvelope().STPointN(3).STX END) PERSISTED,
	[MapShapeMaxY] AS (CASE WHEN [TrashGeneratingUnit4326Geometry].STIsValid() = 1 THEN [TrashGeneratingUnit4326Geometry].STEnvelope().STPointN(3).STY END) PERSISTED,
	[MapShapeCornerX] AS (CASE WHEN [TrashGeneratingUnit4326Geometry].STIsValid() = 1 THEN [TrashGeneratingUnit4326Geometry].STPointN(1).STX END) PERSISTED,
	[MapShapeCornerY] AS (CASE WHEN [TrashGeneratingUnit4326Geometry].STIsValid() = 1 THEN [TrashGeneratingUnit4326Geometry].STPointN(1).STY END) PERSISTED,
	-- NPT-1097: whether the shape is a polygon or multipolygon, the only units vTrashGeneratingUnitLoadStatistic
	-- counts. Stored so the view filters on a bit instead of reading every shape. 0 while the shape is invalid.
	-- Written as SQL Server stores it (CONVERT, the IN spelled out as ORs), or every deploy rebuilds the column.
	[IsPolygonal] AS (CONVERT([bit], CASE WHEN [TrashGeneratingUnit4326Geometry].STIsValid() = 1 AND ([TrashGeneratingUnit4326Geometry].STGeometryType() = 'MULTIPOLYGON' OR [TrashGeneratingUnit4326Geometry].STGeometryType() = 'POLYGON') THEN 1 ELSE 0 END)) PERSISTED
)
GO

CREATE SPATIAL INDEX [SPATIAL_TrashGeneratingUnit4326_TrashGeneratingUnit4326Geometry] ON [dbo].[TrashGeneratingUnit4326]
(
	[TrashGeneratingUnit4326Geometry]
)USING  GEOMETRY_AUTO_GRID 
WITH (BOUNDING_BOX =(-119, 33, -117, 34),
CELLS_PER_OBJECT = 8, PAD_INDEX = OFF, STATISTICS_NORECOMPUTE = OFF, SORT_IN_TEMPDB = OFF, DROP_EXISTING = OFF, ONLINE = OFF, ALLOW_ROW_LOCKS = ON, ALLOW_PAGE_LOCKS = ON)
GO

-- NPT-1097: lets vTrashGeneratingUnitLoadStatistic join and apply its polygon filter without scanning the table's
-- in-row geometry.
CREATE NONCLUSTERED INDEX [IX_TrashGeneratingUnit4326_TrashGeneratingUnitID] ON [dbo].[TrashGeneratingUnit4326]
(
	[TrashGeneratingUnitID] ASC
)
INCLUDE ([IsPolygonal])
GO