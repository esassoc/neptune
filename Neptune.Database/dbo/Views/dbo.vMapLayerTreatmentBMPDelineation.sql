-- NPT-1165: the delineations of BMPs that belong to a project, with the fields the GeoServer layer
-- TreatmentBMPDelineation served. Not drawn on any map: published only, through the external API's OGC
-- endpoints (Neptune.MapLayers/Layers/NeptuneOgcCollections.cs). StormwaterJurisdictionID is the project's,
-- which limits each API key to its person's jurisdictions; it is not published.
create view dbo.vMapLayerTreatmentBMPDelineation as
select
	d.DelineationID as PrimaryKey,
	-- Repaired on read, as the GeoServer layer was: a few hundred rows at most, so the cost is small.
	case when d.DelineationGeometry4326.STIsValid() = 1 then d.DelineationGeometry4326 else d.DelineationGeometry4326.MakeValid() end as DelineationGeometry,
	t.TreatmentBMPID,
	t.TreatmentBMPName,
	p.ProjectName,
	p.StormwaterJurisdictionID
from dbo.Delineation d
	join dbo.TreatmentBMP t on d.TreatmentBMPID = t.TreatmentBMPID
	join dbo.Project p on t.ProjectID = p.ProjectID
GO
