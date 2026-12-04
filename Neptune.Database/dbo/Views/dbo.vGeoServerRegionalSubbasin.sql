Create View dbo.vGeoServerRegionalSubbasin As
Select
	RegionalSubbasinID,
	OCSurveyCatchmentID,
	OCSurveyDownstreamCatchmentID,
	DrainID,
	Watershed,
	CatchmentGeometry4326 as CatchmentGeometry,
	CatchmentGeometry.STArea() * 2471054 as Area
from dbo.RegionalSubbasin
-- NPT-1165: leave out SQL-invalid shapes, as vGeoServerDelineation does. A spatial test against one
-- (STIntersects, STArea) throws error 24144 and fails the whole read, not just that row.
where CatchmentGeometry4326.STIsValid() = 1
GO