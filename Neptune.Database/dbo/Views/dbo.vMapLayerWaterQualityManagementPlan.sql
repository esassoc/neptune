Create View dbo.vMapLayerWaterQualityManagementPlan
as
Select
	w.WaterQualityManagementPlanID as PrimaryKey,
	w.WaterQualityManagementPlanID,
	wqmpb.Geometry4326 as WaterQualityManagementPlanGeometry,
	w.StormwaterJurisdictionID,
	som.OrganizationName as OrganizationName,
	ISNULL(Case
		when tcs.TrashCaptureStatusTypeDisplayName = 'Full' then 100
		when tcs.TrashCaptureStatusTypeDisplayName = 'None' or tcs.TrashCaptureStatusTypeDisplayName = 'Not Provided' then 0
		when w.TrashCaptureEffectiveness is Null then 0
		else w.TrashCaptureEffectiveness
	end, 0.0) as TrashCaptureEffectiveness,
	tcs.TrashCaptureStatusTypeDisplayName,
	tcs.TrashCaptureStatusTypeID,
	CONCAT('#',tcs.TrashCaptureStatusTypeColorCode) as TrashCaptureStatusTypeColorCode,
	-- NPT-1165: signed-out visitors see WQMPs by status, as each jurisdiction's public setting allows
	-- (the map endpoints' scope).
	w.WaterQualityManagementPlanStatusID
From
	dbo.WaterQualityManagementPlan w
    -- NPT-1165: a SQL-invalid boundary is treated as no boundary. A spatial test against one
    -- (STIntersects, STArea) throws error 24144 and fails the whole read, not just that row.
    left join dbo.WaterQualityManagementPlanBoundary wqmpb on w.WaterQualityManagementPlanID = wqmpb.WaterQualityManagementPlanID
        and wqmpb.Geometry4326.STIsValid() = 1
	join dbo.TrashCaptureStatusType tcs on w.TrashCaptureStatusTypeID = tcs.TrashCaptureStatusTypeID
	join dbo.vStormwaterJurisdictionOrganizationMapping som on w.StormwaterJurisdictionID = som.StormwaterJurisdictionID

GO
