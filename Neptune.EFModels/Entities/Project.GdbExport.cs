using Microsoft.EntityFrameworkCore;
using Neptune.Common.GeoSpatial;
using Neptune.Common.Services.GDAL;
using NetTopologySuite.Features;
using NetTopologySuite.Geometries;

namespace Neptune.EFModels.Entities;

/// <summary>
/// NPT-1165: the two spatial downloads on the project list, the delineations and the location points of the
/// Treatment BMPs that belong to planning projects, as File Geodatabases built by the GDAL API. They carry
/// the fields the shapefile downloads they replace did, in the same projection as the other File
/// Geodatabase exports, and only for the projects the caller's project list shows.
/// </summary>
public static class ProjectGdbExport
{
    public static readonly string[] DelineationAttributeNames = ["DelineationID", "TreatmentBMPID", "TreatmentBMPName", "ProjectName"];
    public static readonly string[] LocationAttributeNames = ["TreatmentBMPID", "TreatmentBMPName", "ProjectName"];

    // OGR infers each field's type from the GeoJSON it is given, so an export with no rows would have no
    // fields at all. Every export leads with this typed row, and the GDAL API drops it with SchemaRowFilter:
    // a caller with no project BMPs gets the full schema and no features.
    public const int SchemaRowID = -1;
    public static readonly string SchemaRowFilter = $"TreatmentBMPID <> {SchemaRowID}";

    public class DelineationRow
    {
        public int DelineationID { get; set; }
        public int TreatmentBMPID { get; set; }
        public string TreatmentBMPName { get; set; } = null!;
        public string ProjectName { get; set; } = null!;
        public Geometry Geometry { get; set; } = null!;
    }

    public class LocationRow
    {
        public int TreatmentBMPID { get; set; }
        public string TreatmentBMPName { get; set; } = null!;
        public string ProjectName { get; set; } = null!;
        public Geometry Geometry { get; set; } = null!;
    }

    /// <summary>The delineations of the given projects' Treatment BMPs, in the database's own projection.</summary>
    public static IQueryable<DelineationRow> DelineationRowsQuery(NeptuneDbContext dbContext, ICollection<int> projectIDs)
    {
        return dbContext.Delineations.AsNoTracking()
            .Where(x => x.TreatmentBMP.ProjectID != null && projectIDs.Contains(x.TreatmentBMP.ProjectID.Value))
            .OrderBy(x => x.TreatmentBMP.Project!.ProjectName).ThenBy(x => x.TreatmentBMP.TreatmentBMPName)
            .Select(x => new DelineationRow
            {
                DelineationID = x.DelineationID,
                TreatmentBMPID = x.TreatmentBMPID,
                TreatmentBMPName = x.TreatmentBMP.TreatmentBMPName,
                ProjectName = x.TreatmentBMP.Project!.ProjectName,
                Geometry = x.DelineationGeometry,
            });
    }

    /// <summary>The given projects' Treatment BMPs that have a location, in the database's own projection.</summary>
    public static IQueryable<LocationRow> LocationRowsQuery(NeptuneDbContext dbContext, ICollection<int> projectIDs)
    {
        return dbContext.TreatmentBMPs.AsNoTracking()
            .Where(x => x.ProjectID != null && projectIDs.Contains(x.ProjectID.Value) && x.LocationPoint != null)
            .OrderBy(x => x.Project!.ProjectName).ThenBy(x => x.TreatmentBMPName)
            .Select(x => new LocationRow
            {
                TreatmentBMPID = x.TreatmentBMPID,
                TreatmentBMPName = x.TreatmentBMPName,
                ProjectName = x.Project!.ProjectName,
                Geometry = x.LocationPoint!,
            });
    }

    /// <summary>The exported features, led by the schema row. Apart from the GDAL step so it can be tested without it.</summary>
    public static FeatureCollection ToFeatureCollection(IEnumerable<DelineationRow> rows)
    {
        var featureCollection = new FeatureCollection
        {
            new Feature(null, new AttributesTable
            {
                { "DelineationID", SchemaRowID },
                { "TreatmentBMPID", SchemaRowID },
                { "TreatmentBMPName", "" },
                { "ProjectName", "" },
            }),
        };
        foreach (var row in rows)
        {
            featureCollection.Add(new Feature(RepairedForExport(row.Geometry), new AttributesTable
            {
                { "DelineationID", row.DelineationID },
                { "TreatmentBMPID", row.TreatmentBMPID },
                { "TreatmentBMPName", row.TreatmentBMPName },
                { "ProjectName", row.ProjectName },
            }));
        }
        return featureCollection;
    }

    /// <summary>
    /// A stored delineation can be a shape that crosses itself (NPT-1115). The download this replaces
    /// repaired such a shape as it read it, so this one does too: a valid polygon passes through as it is,
    /// an invalid one is exported repaired. A shape that cannot be repaired into a polygon is exported as
    /// stored, so no record is ever left out.
    /// </summary>
    private static Geometry RepairedForExport(Geometry geometry)
    {
        return PolygonalGeometryRepair.Repair(geometry).Geometry ?? geometry;
    }

    /// <summary>The exported features, led by the schema row. Apart from the GDAL step so it can be tested without it.</summary>
    public static FeatureCollection ToFeatureCollection(IEnumerable<LocationRow> rows)
    {
        var featureCollection = new FeatureCollection
        {
            new Feature(null, new AttributesTable
            {
                { "TreatmentBMPID", SchemaRowID },
                { "TreatmentBMPName", "" },
                { "ProjectName", "" },
            }),
        };
        foreach (var row in rows)
        {
            featureCollection.Add(new Feature(row.Geometry, new AttributesTable
            {
                { "TreatmentBMPID", row.TreatmentBMPID },
                { "TreatmentBMPName", row.TreatmentBMPName },
                { "ProjectName", row.ProjectName },
            }));
        }
        return featureCollection;
    }

    public static async Task<(byte[] Bytes, string FileName)> BuildDelineationGdbExportAsync(NeptuneDbContext dbContext, GDALAPIService gdalApiService, ICollection<int> projectIDs)
    {
        var rows = await DelineationRowsQuery(dbContext, projectIDs).ToListAsync();
        return await BuildGdbExportAsync(gdalApiService, DelineationGdbInput(ToFeatureCollection(rows)), "project-bmp-delineations-export");
    }

    public static async Task<(byte[] Bytes, string FileName)> BuildLocationGdbExportAsync(NeptuneDbContext dbContext, GDALAPIService gdalApiService, ICollection<int> projectIDs)
    {
        var rows = await LocationRowsQuery(dbContext, projectIDs).ToListAsync();
        return await BuildGdbExportAsync(gdalApiService, LocationGdbInput(ToFeatureCollection(rows)), "project-bmp-locations-export");
    }

    /// <summary>What the GDAL API is asked to write for the delineations. Apart from the request so a test can hand it to GDAL directly.</summary>
    public static GdbInput DelineationGdbInput(FeatureCollection featureCollection)
    {
        // The GDAL API keeps letters and digits in a feature class name and turns spaces into underscores.
        return GdbInputFor(featureCollection, "project bmp delineations", "POLYGON");
    }

    /// <summary>What the GDAL API is asked to write for the location points. Apart from the request so a test can hand it to GDAL directly.</summary>
    public static GdbInput LocationGdbInput(FeatureCollection featureCollection)
    {
        return GdbInputFor(featureCollection, "project bmp locations", "POINT");
    }

    private static GdbInput GdbInputFor(FeatureCollection featureCollection, string layerName, string geometryTypeName)
    {
        return new GdbInput
        {
            FileContents = GeoJsonSerializer.SerializeToByteArray(featureCollection, GeoJsonSerializer.DefaultSerializerOptions),
            LayerName = layerName,
            CoordinateSystemID = Proj4NetHelper.NAD_83_HARN_CA_ZONE_VI_SRID,
            GeometryTypeName = geometryTypeName,
            Where = SchemaRowFilter,
        };
    }

    private static async Task<(byte[] Bytes, string FileName)> BuildGdbExportAsync(GDALAPIService gdalApiService, GdbInput gdbInput, string gdbName)
    {
        var bytes = await gdalApiService.Ogr2OgrInputToGdbAsZip(new GdbInputsToGdbRequestDto
        {
            GdbInputs = new List<GdbInput> { gdbInput },
            GdbName = gdbName,
        });
        return (bytes, $"{gdbName}.zip");
    }
}
