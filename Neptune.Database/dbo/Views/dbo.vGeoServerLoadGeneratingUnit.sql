create view  dbo.vGeoServerLoadGeneratingUnit
as
select
	LoadGeneratingUnitID,
	[LoadGeneratingUnitGeometry4326],
	[ModelBasinID],
    [RegionalSubbasinID],
	[DelineationID],
	[WaterQualityManagementPlanID],
	[IsEmptyResponseFromHRUService],
	[DateHRURequested],
	-- NPT-1165: the shape's stored area, bounding box and first corner, for zoomed-out map tiles.
	[MapShapeArea], [MapShapeMinX], [MapShapeMinY], [MapShapeMaxX], [MapShapeMaxY], [MapShapeCornerX], [MapShapeCornerY]
from dbo.LoadGeneratingUnit
GO
