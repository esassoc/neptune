Create View dbo.vGeoServerJurisdiction As
Select
	s.StormwaterJurisdictionID,
	s.OrganizationID,
	s.StateProvinceID,
	Geometry4326 as StormwaterJurisdictionGeometry
From dbo.StormwaterJurisdiction s
join dbo.StormwaterJurisdictionGeometry sg on s.StormwaterJurisdictionID = sg.StormwaterJurisdictionID
-- NPT-1165: leave out SQL-invalid shapes, as vGeoServerDelineation does. A spatial test against one
-- (STIntersects, STArea) throws error 24144 and fails the whole read, not just that row.
where sg.Geometry4326.STIsValid() = 1