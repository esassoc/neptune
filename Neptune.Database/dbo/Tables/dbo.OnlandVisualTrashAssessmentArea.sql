CREATE TABLE [dbo].[OnlandVisualTrashAssessmentArea](
	[OnlandVisualTrashAssessmentAreaID] [int] IDENTITY(1,1) NOT NULL CONSTRAINT [PK_OnlandVisualTrashAssessmentArea_OnlandVisualTrashAssessmentAreaID] PRIMARY KEY,
	[OnlandVisualTrashAssessmentAreaName] [varchar](100),
	[StormwaterJurisdictionID] [int] NOT NULL CONSTRAINT [FK_OnlandVisualTrashAssessmentArea_StormwaterJurisdiction_StormwaterJurisdictionID] FOREIGN KEY REFERENCES [dbo].[StormwaterJurisdiction] ([StormwaterJurisdictionID]),
	[OnlandVisualTrashAssessmentAreaGeometry] [geometry] NOT NULL,
	[OnlandVisualTrashAssessmentBaselineScoreID] [int] NULL CONSTRAINT [FK_OnlandVisualTrashAssessmentArea_OnlandVisualTrashAssessmentScore_OnlandVisualTrashAssessmentBaselineScoreID_OnlandVisualTrash] FOREIGN KEY REFERENCES [dbo].[OnlandVisualTrashAssessmentScore] ([OnlandVisualTrashAssessmentScoreID]),
	[AssessmentAreaDescription] [varchar](500) NULL,
	[TransectLine] [geometry] NULL,
	[OnlandVisualTrashAssessmentProgressScoreID] [int] NULL CONSTRAINT [FK_OnlandVisualTrashAssessmentArea_OnlandVisualTrashAssessmentScore_OnlandVisualTrashAssessmentProgressScoreID_OnlandVisualTrash] FOREIGN KEY REFERENCES [dbo].[OnlandVisualTrashAssessmentScore] ([OnlandVisualTrashAssessmentScoreID]),
	[OnlandVisualTrashAssessmentAreaGeometry4326] [geometry] NULL,
	[TransectLine4326] [geometry] NULL,
	-- NPT-1165: what a zoomed-out map tile needs to know about a shape, stored so the tile read compares
	-- plain numbers instead of asking SQL Server to measure every shape each time: its area, its bounding
	-- box and its first corner, all in degrees (EPSG:4326). They are null while the shape is one SQL Server
	-- calls invalid (measuring such a shape throws), and are filled in when it is repaired.
	[MapShapeArea] AS (CASE WHEN [OnlandVisualTrashAssessmentAreaGeometry4326].STIsValid() = 1 THEN [OnlandVisualTrashAssessmentAreaGeometry4326].STArea() END) PERSISTED,
	[MapShapeMinX] AS (CASE WHEN [OnlandVisualTrashAssessmentAreaGeometry4326].STIsValid() = 1 THEN [OnlandVisualTrashAssessmentAreaGeometry4326].STEnvelope().STPointN(1).STX END) PERSISTED,
	[MapShapeMinY] AS (CASE WHEN [OnlandVisualTrashAssessmentAreaGeometry4326].STIsValid() = 1 THEN [OnlandVisualTrashAssessmentAreaGeometry4326].STEnvelope().STPointN(1).STY END) PERSISTED,
	[MapShapeMaxX] AS (CASE WHEN [OnlandVisualTrashAssessmentAreaGeometry4326].STIsValid() = 1 THEN [OnlandVisualTrashAssessmentAreaGeometry4326].STEnvelope().STPointN(3).STX END) PERSISTED,
	[MapShapeMaxY] AS (CASE WHEN [OnlandVisualTrashAssessmentAreaGeometry4326].STIsValid() = 1 THEN [OnlandVisualTrashAssessmentAreaGeometry4326].STEnvelope().STPointN(3).STY END) PERSISTED,
	[MapShapeCornerX] AS (CASE WHEN [OnlandVisualTrashAssessmentAreaGeometry4326].STIsValid() = 1 THEN [OnlandVisualTrashAssessmentAreaGeometry4326].STPointN(1).STX END) PERSISTED,
	[MapShapeCornerY] AS (CASE WHEN [OnlandVisualTrashAssessmentAreaGeometry4326].STIsValid() = 1 THEN [OnlandVisualTrashAssessmentAreaGeometry4326].STPointN(1).STY END) PERSISTED,
	CONSTRAINT [AK_OnlandVisualTrashAssessmentArea_OnlandVisualTrashAssessmentAreaName_StormwaterJurisdictionID] UNIQUE([OnlandVisualTrashAssessmentAreaName], [StormwaterJurisdictionID])
)
GO

create spatial index [SPATIAL_OnlandVisualTrashAssessmentArea_OnlandVisualTrashAssessmentAreaGeometry] on [dbo].[OnlandVisualTrashAssessmentArea]
(
	[OnlandVisualTrashAssessmentAreaGeometry]
)
with (BOUNDING_BOX=(1.8348e+006, 644073, 1.87062e+006, 690279))
GO

create spatial index [SPATIAL_OnlandVisualTrashAssessmentArea_OnlandVisualTrashAssessmentAreaGeometry4326] on [dbo].[OnlandVisualTrashAssessmentArea]
(
	[OnlandVisualTrashAssessmentAreaGeometry4326]
)
with (BOUNDING_BOX=(-119, 33, -117, 34))
GO

create spatial index [SPATIAL_OnlandVisualTrashAssessmentArea_TransectLine] on [dbo].[OnlandVisualTrashAssessmentArea]
(
	[TransectLine]
)
with (BOUNDING_BOX=(1.83482e+006, 644249, 1.87056e+006, 690269))
GO

create spatial index [SPATIAL_OnlandVisualTrashAssessmentArea_TransectLine4326] on [dbo].[OnlandVisualTrashAssessmentArea]
(
	[TransectLine4326]
)
with (BOUNDING_BOX=(-119, 33, -117, 34))
GO