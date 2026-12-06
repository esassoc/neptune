Create view dbo.vGeoServerTrashGeneratingUnit as

Select
	statistic.TrashGeneratingUnitID,
	statistic.TreatmentBMPID,
	statistic.TreatmentBMPName,
	statistic.TrashGeneratingUnitGeometry,
	statistic.StormwaterJurisdictionID,
	statistic.OrganizationID,
	statistic.OrganizationName,
	statistic.PriorityLandUseTypeDisplayName,
	statistic.PriorityLandUseTypeID,
	statistic.CurrentLoadingRate,
	statistic.ProgressLoadingRate,
	statistic.LoadingRateDelta,
	statistic.LandUseBlockID,
	statistic.TrashCaptureStatus,
	statistic.TrashCaptureStatusSortOrder,
	statistic.AssessmentScore,
	statistic.IsPriorityLandUse, -- ALUs are not PLUs
	-- NPT-1165: the shape's stored area, bounding box and first corner, for zoomed-out map tiles.
	shape.MapShapeArea, shape.MapShapeMinX, shape.MapShapeMinY, shape.MapShapeMaxX, shape.MapShapeMaxY, shape.MapShapeCornerX, shape.MapShapeCornerY
from dbo.vTrashGeneratingUnitLoadStatistic statistic
-- The statistics view reads each unit's shape from this table; the stored measurements sit beside it.
join dbo.TrashGeneratingUnit4326 shape on statistic.TrashGeneratingUnitID = shape.TrashGeneratingUnitID

GO