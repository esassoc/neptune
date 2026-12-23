using Neptune.MapLayers.Ogc;

namespace Neptune.MapLayers.Layers;

/// <summary>
/// What the external API's OGC endpoints publish beyond the map layers: the GeoServer layers that no map
/// draws, which outside GIS users still read, with the fields GeoServer served. Each view is granted to
/// the MapLayerReader role (Neptune.Database/Security/MapLayerReader.sql).
///
/// The two BMP collections hold the planning module's BMPs, those that belong to a project, and are named
/// for it. GeoServer called them TreatmentBMPDelineation and TreatmentBMPPointLocation. Each API key reads
/// only the BMPs of its person's jurisdictions' projects.
/// </summary>
public static class NeptuneOgcCollections
{
    /// <summary>The collections, for <see cref="OgcFeaturesOptions.Collections"/>.</summary>
    public static IReadOnlyList<OgcCollection> All { get; } =
    [
        new(
            Id: "PlanningTreatmentBMPDelineations",
            Title: "Planning Treatment BMP Delineations",
            View: "dbo.vMapLayerTreatmentBMPDelineation",
            IDColumn: "PrimaryKey",
            GeometryColumn: "DelineationGeometry",
            Attributes: ["PrimaryKey", "TreatmentBMPID", "TreatmentBMPName", "ProjectName"],
            // Delineation saves raise the Delineations layer's version, so the extent follows them.
            VersionKey: MapLayerKey.Delineations,
            // The project's jurisdiction, which is what the project list goes by.
            ScopeColumn: "StormwaterJurisdictionID"),

        new(
            Id: "PlanningTreatmentBMPPointLocations",
            Title: "Planning Treatment BMP Point Locations",
            View: "dbo.vMapLayerTreatmentBMPPointLocation",
            IDColumn: "PrimaryKey",
            GeometryColumn: "LocationPoint",
            Attributes: ["PrimaryKey", "TreatmentBMPName", "ProjectName"],
            ScopeColumn: "StormwaterJurisdictionID"),

        new(
            Id: "Watersheds",
            Title: "Watersheds",
            View: "dbo.vMapLayerWatershed",
            IDColumn: "WatershedID",
            GeometryColumn: "WatershedGeometry",
            Attributes: ["WatershedID", "WatershedName"]),

        new(
            Id: "MaskLayers",
            Title: "Mask Layers",
            View: "dbo.vMapLayerMaskLayer",
            IDColumn: "MaskLayerID",
            GeometryColumn: "MaskLayerGeometry",
            // The GeoServer layer had a shape and no fields.
            Attributes: []),
    ];

    /// <summary>
    /// NAD83 / California zone 6 (US survey feet), the County's state plane system, which outside users
    /// asked GeoServer for. The definition is Neptune.Common's (Proj4NetHelper).
    /// </summary>
    public static OgcCrs CaliforniaZone6Feet { get; } = OgcCrs.Epsg(2230, """
        PROJCS["NAD83 / California zone 6 (ftUS)",
            GEOGCS["NAD83",
                DATUM["North_American_Datum_1983",
                    SPHEROID["GRS 1980",6378137,298.257222101,
                        AUTHORITY["EPSG","7019"]],
                    TOWGS84[0,0,0,0,0,0,0],
                    AUTHORITY["EPSG","6269"]],
                PRIMEM["Greenwich",0,
                    AUTHORITY["EPSG","8901"]],
                UNIT["degree",0.0174532925199433,
                    AUTHORITY["EPSG","9122"]],
                AUTHORITY["EPSG","4269"]],
            PROJECTION["Lambert_Conformal_Conic_2SP"],
            PARAMETER["standard_parallel_1",33.88333333333333],
            PARAMETER["standard_parallel_2",32.78333333333333],
            PARAMETER["latitude_of_origin",32.16666666666666],
            PARAMETER["central_meridian",-116.25],
            PARAMETER["false_easting",6561666.667],
            PARAMETER["false_northing",1640416.667],
            UNIT["US survey foot",0.3048006096012192,
                AUTHORITY["EPSG","9003"]],
            AXIS["X",EAST],
            AXIS["Y",NORTH],
            AUTHORITY["EPSG","2230"]]
        """);
}
