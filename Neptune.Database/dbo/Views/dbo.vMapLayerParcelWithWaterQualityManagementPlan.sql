-- NPT-1165: the parcels a Water Quality Management Plan covers, for the map layer that shades them.
-- vGeoServerParcel holds the same count, but as a left join: asking it for "count above zero" counts the
-- plans of every parcel in the county before looking at where the map is. Joined this way a read starts
-- from the parcels in view.
create view dbo.vMapLayerParcelWithWaterQualityManagementPlan
as
select
	p.ParcelID,
	p.ParcelNumber,
	pg.Geometry4326 as ParcelGeometry,
	w.WQMPCount
from dbo.Parcel p
join dbo.ParcelGeometry pg on p.ParcelID = pg.ParcelID
join (select ParcelID, count(*) as WQMPCount from dbo.WaterQualityManagementPlanParcel group by ParcelID) w on p.ParcelID = w.ParcelID
GO
