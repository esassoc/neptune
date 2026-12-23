create procedure dbo.pParcelStagingMakeValid
as
begin
    -- NPT-1165: the parcel sync repairs every shape in C# before staging it, but the geometry library and
    -- SQL Server don't agree on every shape. One that SQL Server calls invalid makes any spatial test
    -- that reaches it (STIntersects, STArea) throw error 24144, which fails a whole map read, not just
    -- that parcel. So the staged shapes are checked again here, before they are swapped into the live
    -- tables, and the few that fail are repaired. Each statement returns the number of shapes it repaired.

    update dbo.ParcelStaging set [Geometry] = [Geometry].MakeValid() where [Geometry].STIsValid() = 0
    update dbo.ParcelStaging set Geometry4326 = Geometry4326.MakeValid() where Geometry4326.STIsValid() = 0
end

GO
