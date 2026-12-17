-- NPT-1165: the delineations of BMPs that belong to a project, with the fields the GeoServer layer
-- TreatmentBMPDelineation served. Not drawn on any map: published only, through the external API's OGC
-- endpoints (Neptune.MapLayers/Layers/NeptuneOgcCollections.cs).
create view dbo.vMapLayerTreatmentBMPDelineation as
select
	d.DelineationID as PrimaryKey,
	-- Repaired on read, as the GeoServer layer was: a few hundred rows at most, so the cost is small.
	case when d.DelineationGeometry4326.STIsValid() = 1 then d.DelineationGeometry4326 else d.DelineationGeometry4326.MakeValid() end as DelineationGeometry,
	t.TreatmentBMPID,
	t.TreatmentBMPName,
	p.ProjectName
from dbo.Delineation d
	join dbo.TreatmentBMP t on d.TreatmentBMPID = t.TreatmentBMPID
	join dbo.Project p on t.ProjectID = p.ProjectID
GO
