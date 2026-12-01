Create Procedure dbo.pDelineationMarkThoseThatHaveDiscrepancies
as
begin

	set nocount on
	set xact_abort on

	declare @toleranceInSquareMeters int
	select @toleranceInSquareMeters = 400

	-- The checks are worked out into temp tables first and applied in one short transaction at the
	-- end. A run that fails or times out leaves the previous flags and overlaps in place; it used to
	-- leave the flags cleared and the overlap table empty.

	-- the delineations this procedure checks: those on BMP types analyzed in the modeling module
	create table #CheckedDelineation
	(
		DelineationID int not null constraint PK_CheckedDelineation_DelineationID primary key,
		DelineationTypeID int not null,
		ProjectID int null,
		DelineationGeometry geometry not null
	)

	insert into #CheckedDelineation(DelineationID, DelineationTypeID, ProjectID, DelineationGeometry)
	select d.DelineationID, d.DelineationTypeID, tb.ProjectID, d.DelineationGeometry
	from dbo.Delineation d
	join dbo.TreatmentBMP tb on d.TreatmentBMPID = tb.TreatmentBMPID
	join dbo.TreatmentBMPType tbt on tb.TreatmentBMPTypeID = tbt.TreatmentBMPTypeID
	where tbt.IsAnalyzedInModelingModule = 1

	-- same bounding box as SPATIAL_Delineation_DelineationGeometry; the overlap check below joins this table to itself
	create spatial index SPATIAL_CheckedDelineation_DelineationGeometry on #CheckedDelineation(DelineationGeometry)
	using geometry_auto_grid
	with (bounding_box = (1.82886e+006, 638268, 1.88829e+006, 698744), cells_per_object = 8)

	create table #DelineationWithDiscrepancies
	(
		DelineationID int not null constraint PK_DelineationWithDiscrepancies_DelineationID primary key
	)

	-- Distributed delineations can only intersect one Regional Subbasin; flag those that have more than 1
	insert into #DelineationWithDiscrepancies(DelineationID)
	select DelineationID
	from
	(
		-- we are doing this inner view on purpose because sql query slows down significantly if we try to do the group by all at once
		select d.DelineationID, nc.RegionalSubbasinID
		from #CheckedDelineation d
		join dbo.RegionalSubbasin nc on d.DelineationGeometry.STIntersects(nc.CatchmentGeometry) = 1
		where d.DelineationTypeID = 2
	) intersections
	group by DelineationID having count(*) > 1

	-- Centralized delineations need to fully contain all the Regional Subbasins they intersect; flag those that have a tolerance of greater than 400 sq meters (0.1 acre)
	insert into #DelineationWithDiscrepancies(DelineationID)
	select d.DelineationID
	from #CheckedDelineation d
	join (
		select d.DelineationID, geometry::UnionAggregate(nc.CatchmentGeometry) as RegionalSubbasinsIntesectedByDelineationGeometry
		from #CheckedDelineation d
		-- STIntersects first so the spatial index narrows the pairs before the intersection areas are computed
		join dbo.RegionalSubbasin nc on d.DelineationGeometry.STIntersects(nc.CatchmentGeometry) = 1
			and d.DelineationGeometry.STIntersection(nc.CatchmentGeometry).STArea() > @toleranceInSquareMeters
		where d.DelineationTypeID = 1
		group by d.DelineationID
	) a on d.DelineationID = a.DelineationID
	where d.DelineationGeometry.STSymDifference(a.RegionalSubbasinsIntesectedByDelineationGeometry).STArea() > @toleranceInSquareMeters

	-- Distributed delineations that overlap one another
	create table #DelineationOverlap
	(
		DelineationID int not null,
		OverlappingDelineationID int not null,
		OverlappingGeometry geometry not null
	)

	insert into #DelineationOverlap(DelineationID, OverlappingDelineationID, OverlappingGeometry)
	select a.DelineationID, a.OverlappingDelineationID, a.OverlappingGeometry
	from
	(
		-- STIntersects first so the spatial index narrows the pairs; computing the intersection of every pair is what made this slow
		select d1.DelineationID, d2.DelineationID as OverlappingDelineationID, d1.DelineationGeometry.STIntersection(d2.DelineationGeometry) as OverlappingGeometry
		from #CheckedDelineation d1
		join #CheckedDelineation d2 on d1.DelineationGeometry.STIntersects(d2.DelineationGeometry) = 1
		where d1.DelineationTypeID = 2 and d2.DelineationTypeID = 2
			and d1.DelineationID != d2.DelineationID
			and
			(
				--Cover existing distributed delineations overlapping one another
				(d1.ProjectID is null and d2.ProjectID is null) or
				--Cover project delineations overlapping existing distributed delineations
				(d1.ProjectID is not null and d2.ProjectID is null) or
				--Cover project delineations overlapping other delineations within their project BUT NOT OTHER PROJECTS!!
				(d1.ProjectID = d2.ProjectID)
			)
	) a
	where a.OverlappingGeometry.STArea() > (@toleranceInSquareMeters / 2) -- tolerance here is even less, .05 acre

	begin transaction

		-- only the checked delineations are touched, and only the ones whose flag changes
		update d
		set d.HasDiscrepancies = case when dwd.DelineationID is null then 0 else 1 end
		from dbo.Delineation d
		join #CheckedDelineation cd on d.DelineationID = cd.DelineationID
		left join #DelineationWithDiscrepancies dwd on d.DelineationID = dwd.DelineationID
		where d.HasDiscrepancies != case when dwd.DelineationID is null then 0 else 1 end

		delete from dbo.DelineationOverlap

		-- the joins to Delineation leave out a delineation deleted while the checks were running
		insert into dbo.DelineationOverlap(DelineationOverlapID, DelineationID, OverlappingDelineationID, OverlappingGeometry)
		select row_number() over(order by do.DelineationID, do.OverlappingDelineationID) as DelineationOverlapID, do.DelineationID, do.OverlappingDelineationID, do.OverlappingGeometry
		from #DelineationOverlap do
		join dbo.Delineation d1 on do.DelineationID = d1.DelineationID
		join dbo.Delineation d2 on do.OverlappingDelineationID = d2.DelineationID

	commit transaction

end

GO
