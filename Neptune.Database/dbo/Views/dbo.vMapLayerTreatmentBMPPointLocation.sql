-- NPT-1165: the locations of BMPs that belong to a project, with the fields the GeoServer layer
-- TreatmentBMPPointLocation served. Not drawn on any map: published only, through the external API's OGC
-- endpoints (Neptune.MapLayers/Layers/NeptuneOgcCollections.cs). StormwaterJurisdictionID is the project's,
-- which limits each API key to its person's jurisdictions; it is not published.
create view dbo.vMapLayerTreatmentBMPPointLocation as
select
	t.TreatmentBMPID as PrimaryKey,
	t.LocationPoint4326 as LocationPoint,
	t.TreatmentBMPName,
	p.ProjectName,
	p.StormwaterJurisdictionID
from dbo.TreatmentBMP t
	join dbo.Project p on t.ProjectID = p.ProjectID
GO
