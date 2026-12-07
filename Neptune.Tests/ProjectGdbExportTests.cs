using System;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Neptune.API.Controllers;
using Neptune.API.Services.Authorization;
using Neptune.Common;
using Neptune.Common.GeoSpatial.Gdal;
using Neptune.Common.Services.GDAL;
using Neptune.EFModels.Entities;
using NetTopologySuite.Geometries;

namespace Neptune.Tests
{
    /// <summary>
    /// NPT-1165: the project list's two spatial downloads are File Geodatabases built by the GDAL API. They carry
    /// the fields the shapefile downloads they replace did, and cover only the given projects. The content tests
    /// target <see cref="ProjectGdbExport.ToFeatureCollection(System.Collections.Generic.IEnumerable{ProjectGdbExport.DelineationRow})"/>,
    /// and the Gdal_ tests hand what the GDAL API is sent to GDAL itself, in process; only the trip through blob
    /// storage and the GDAL API's own endpoint is left to an integration check.
    /// DB-backed tests read the local NeptuneDB (read-only) and are Inconclusive when the data isn't present.
    /// </summary>
    [TestClass]
    public class ProjectGdbExportTests
    {
        private static NeptuneDbContext GetDbContext()
        {
            var ob = new DbContextOptionsBuilder<NeptuneDbContext>();
            ob.UseSqlServer(TestDatabase.ConnectionString, x => { x.CommandTimeout(180); x.UseNetTopologySuite(); });
            return new NeptuneDbContext(ob.Options);
        }

        private static Polygon Square()
        {
            return new Polygon(new LinearRing(new[]
            {
                new Coordinate(0, 0),
                new Coordinate(100, 0),
                new Coordinate(100, 100),
                new Coordinate(0, 100),
                new Coordinate(0, 0),
            }));
        }

        private static ProjectGdbExport.DelineationRow DelineationRow(int treatmentBMPID = 44) => new()
        {
            DelineationID = 11,
            TreatmentBMPID = treatmentBMPID,
            TreatmentBMPName = "Basin 1",
            ProjectName = "Creek Retrofit",
            Geometry = Square(),
        };

        private static ProjectGdbExport.LocationRow LocationRow(int treatmentBMPID = 44) => new()
        {
            TreatmentBMPID = treatmentBMPID,
            TreatmentBMPName = "Basin 1",
            ProjectName = "Creek Retrofit",
            Geometry = new Point(50, 50),
        };

        [TestMethod]
        public void Delineations_CarryTheFieldsTheShapefileDid()
        {
            var row = DelineationRow();
            var fc = ProjectGdbExport.ToFeatureCollection(new[] { row });

            Assert.AreEqual(2, fc.Count, "Schema row + one delineation.");
            Assert.AreSame(row.Geometry, fc[1].Geometry);
            CollectionAssert.AreEquivalent(ProjectGdbExport.DelineationAttributeNames, fc[1].Attributes.GetNames());
            Assert.AreEqual(11, fc[1].Attributes["DelineationID"]);
            Assert.AreEqual(44, fc[1].Attributes["TreatmentBMPID"]);
            Assert.AreEqual("Basin 1", fc[1].Attributes["TreatmentBMPName"]);
            Assert.AreEqual("Creek Retrofit", fc[1].Attributes["ProjectName"]);
        }

        [TestMethod]
        public void Locations_CarryTheFieldsTheShapefileDid()
        {
            var row = LocationRow();
            var fc = ProjectGdbExport.ToFeatureCollection(new[] { row });

            Assert.AreEqual(2, fc.Count, "Schema row + one location.");
            Assert.AreSame(row.Geometry, fc[1].Geometry);
            CollectionAssert.AreEquivalent(ProjectGdbExport.LocationAttributeNames, fc[1].Attributes.GetNames());
            Assert.AreEqual(44, fc[1].Attributes["TreatmentBMPID"]);
            Assert.AreEqual("Basin 1", fc[1].Attributes["TreatmentBMPName"]);
            Assert.AreEqual("Creek Retrofit", fc[1].Attributes["ProjectName"]);
        }

        // A square drawn corner to opposite corner, so its outline crosses itself at (50, 50): the kind of
        // shape a freehand draw leaves behind (NPT-1115).
        private static Polygon BowTie()
        {
            return new Polygon(new LinearRing(new[]
            {
                new Coordinate(0, 0),
                new Coordinate(100, 100),
                new Coordinate(100, 0),
                new Coordinate(0, 100),
                new Coordinate(0, 0),
            })) { SRID = 2771 };
        }

        [TestMethod]
        public void Delineations_AShapeThatCrossesItself_IsExportedRepaired()
        {
            // The download this replaces repaired an invalid delineation as it read it.
            var row = DelineationRow();
            row.Geometry = BowTie();
            Assert.IsFalse(row.Geometry.IsValid, "The test shape should be invalid to begin with.");

            var exported = ProjectGdbExport.ToFeatureCollection(new[] { row })[1].Geometry;

            Assert.IsTrue(exported.IsValid);
            Assert.IsTrue(exported is Polygon or MultiPolygon, $"Expected a polygon, got {exported.GeometryType}.");
            Assert.AreEqual(5000, exported.Area, 1e-6, "The two triangles of the bow tie, 2,500 each.");
            Assert.AreEqual(2771, exported.SRID);
        }

        [TestMethod]
        public void Gdal_WritesBothDownloads_WithTheirFields_AndWithoutTheSchemaRow()
        {
            using var workingDirectory = DisposableTempDirectory.MakeDisposableTempDirectoryEndingIn("-project-gdb");
            var root = Directory.CreateDirectory(workingDirectory.DirectoryInfo.FullName).FullName;
            var crossesItself = DelineationRow(45);
            crossesItself.Geometry = BowTie();

            var delineations = WriteGdb(root, "delineations",
                ProjectGdbExport.DelineationGdbInput(ProjectGdbExport.ToFeatureCollection(new[] { DelineationRow(44), crossesItself })));
            var locations = WriteGdb(root, "locations",
                ProjectGdbExport.LocationGdbInput(ProjectGdbExport.ToFeatureCollection(new[] { LocationRow(44), LocationRow(45) })));

            Assert.AreEqual("project_bmp_delineations", delineations.LayerName);
            Assert.AreEqual(2, delineations.FeatureCount, "Both delineations, the repaired one included, and no schema row.");
            CollectionAssert.AreEquivalent(ProjectGdbExport.DelineationAttributeNames.Select(x => x.ToLower()).ToList(), delineations.Columns);
            StringAssert.Contains(delineations.FeatureType, "Polygon");

            Assert.AreEqual("project_bmp_locations", locations.LayerName);
            Assert.AreEqual(2, locations.FeatureCount, "Both locations and no schema row.");
            CollectionAssert.AreEquivalent(ProjectGdbExport.LocationAttributeNames.Select(x => x.ToLower()).ToList(), locations.Columns);
            StringAssert.Contains(locations.FeatureType, "Point");
        }

        [TestMethod]
        public void Gdal_ACallerWithNoProjectBMPs_GetsEveryFieldAndNoFeatures()
        {
            using var workingDirectory = DisposableTempDirectory.MakeDisposableTempDirectoryEndingIn("-project-gdb");
            var root = Directory.CreateDirectory(workingDirectory.DirectoryInfo.FullName).FullName;

            var delineations = WriteGdb(root, "delineations",
                ProjectGdbExport.DelineationGdbInput(ProjectGdbExport.ToFeatureCollection(Array.Empty<ProjectGdbExport.DelineationRow>())));
            var locations = WriteGdb(root, "locations",
                ProjectGdbExport.LocationGdbInput(ProjectGdbExport.ToFeatureCollection(Array.Empty<ProjectGdbExport.LocationRow>())));

            Assert.AreEqual(0, delineations.FeatureCount);
            CollectionAssert.AreEquivalent(ProjectGdbExport.DelineationAttributeNames.Select(x => x.ToLower()).ToList(), delineations.Columns);
            Assert.AreEqual(0, locations.FeatureCount);
            CollectionAssert.AreEquivalent(ProjectGdbExport.LocationAttributeNames.Select(x => x.ToLower()).ToList(), locations.Columns);
        }

        // Writes one export the way the GDAL API does once it has fetched the staged GeoJSON, and reads back
        // the feature class it made.
        private static FeatureClassInfo WriteGdb(string root, string name, GdbInput gdbInput)
        {
            var geoJsonPath = Path.Combine(root, $"{name}.json");
            File.WriteAllBytes(geoJsonPath, gdbInput.FileContents!);
            var gdbPath = Path.Combine(root, $"{name}.gdb");

            GdalVectorOperations.GeoJsonToFileGdb(geoJsonPath, gdbInput.CoordinateSystemID, gdbPath, gdbInput.LayerName, false,
                gdbInput.GeometryTypeName, gdbInput.Where);

            return GdalVectorOperations.ListFeatureClasses(gdbPath).Single();
        }

        [TestMethod]
        public void NoRows_EmitsOnlyTheSchemaRow_WithATypedValueForEveryField()
        {
            // OGR infers field types from the values, so an export with nothing in it still needs one row
            // carrying a value of the right type in every field.
            var delineations = ProjectGdbExport.ToFeatureCollection(Array.Empty<ProjectGdbExport.DelineationRow>());
            var locations = ProjectGdbExport.ToFeatureCollection(Array.Empty<ProjectGdbExport.LocationRow>());

            foreach (var (fc, names) in new[] { (delineations, ProjectGdbExport.DelineationAttributeNames), (locations, ProjectGdbExport.LocationAttributeNames) })
            {
                Assert.AreEqual(1, fc.Count);
                var schema = fc[0].Attributes;
                Assert.IsNull(fc[0].Geometry);
                CollectionAssert.AreEquivalent(names, schema.GetNames());
                Assert.AreEqual(ProjectGdbExport.SchemaRowID, schema["TreatmentBMPID"]);
                foreach (var name in names)
                {
                    Assert.IsInstanceOfType(schema[name], name.EndsWith("ID") ? typeof(int) : typeof(string), $"{name} is not typed as the real rows are.");
                }
            }
        }

        [TestMethod]
        public void SchemaRowFilter_DropsOnlyTheSchemaRow()
        {
            // The GDAL API passes SchemaRowFilter to ogr2ogr -where. Apply it here the way OGR reads it
            // ("<field> <> <integer>"), so a renamed field or a changed sentinel can't stop it removing the
            // schema row, or start it removing real rows.
            var match = System.Text.RegularExpressions.Regex.Match(ProjectGdbExport.SchemaRowFilter, @"^(\w+) <> (-?\d+)$");
            Assert.IsTrue(match.Success, $"Unexpected filter syntax: {ProjectGdbExport.SchemaRowFilter}");
            var field = match.Groups[1].Value;
            var excludedValue = int.Parse(match.Groups[2].Value);

            var delineations = ProjectGdbExport.ToFeatureCollection(new[] { DelineationRow(44), DelineationRow(45) });
            var locations = ProjectGdbExport.ToFeatureCollection(new[] { LocationRow(44), LocationRow(45) });

            foreach (var fc in new[] { delineations, locations })
            {
                Assert.IsTrue(fc.All(f => f.Attributes.Exists(field)), $"Every feature must carry the filter field {field}.");
                var kept = fc.Where(f => (int)f.Attributes[field] != excludedValue).ToList();
                Assert.AreEqual(fc.Count - 1, kept.Count, "The filter should remove exactly one feature.");
                Assert.IsTrue(kept.All(f => f.Geometry != null), "Only the null-geometry schema row should be removed.");
            }
        }

        [TestMethod]
        public async Task Queries_ReturnOnlyTheGivenProjectsBMPs_InTheDatabasesOwnProjection()
        {
            using var db = GetDbContext();
            var projectIDs = await db.Delineations.AsNoTracking()
                .Where(x => x.TreatmentBMP.ProjectID != null)
                .Select(x => x.TreatmentBMP.ProjectID!.Value).Distinct().OrderBy(x => x).Take(3).ToListAsync();
            if (projectIDs.Count == 0) { Assert.Inconclusive("No project BMP has a delineation in the local DB."); return; }

            var delineations = await ProjectGdbExport.DelineationRowsQuery(db, projectIDs).ToListAsync();
            var locations = await ProjectGdbExport.LocationRowsQuery(db, projectIDs).ToListAsync();

            var expectedDelineationIDs = await db.Delineations.AsNoTracking()
                .Where(x => x.TreatmentBMP.ProjectID != null && projectIDs.Contains(x.TreatmentBMP.ProjectID.Value)).Select(x => x.DelineationID).ToListAsync();
            var expectedTreatmentBMPIDs = await db.TreatmentBMPs.AsNoTracking()
                .Where(x => x.ProjectID != null && projectIDs.Contains(x.ProjectID.Value) && x.LocationPoint != null).Select(x => x.TreatmentBMPID).ToListAsync();

            CollectionAssert.AreEquivalent(expectedDelineationIDs, delineations.Select(x => x.DelineationID).ToList());
            CollectionAssert.AreEquivalent(expectedTreatmentBMPIDs, locations.Select(x => x.TreatmentBMPID).ToList());
            Assert.IsTrue(delineations.All(x => x.Geometry.SRID == 2771), "Every delineation should be in the database's own projection (2771).");
            Assert.IsTrue(locations.All(x => x.Geometry.SRID == 2771), "Every location should be in the database's own projection (2771).");
            Assert.IsTrue(delineations.All(x => !string.IsNullOrEmpty(x.ProjectName) && !string.IsNullOrEmpty(x.TreatmentBMPName)));
        }

        [TestMethod]
        public async Task Queries_LeaveOutBMPsThatBelongToNoProject()
        {
            using var db = GetDbContext();
            var inventoryDelineationCount = await db.Delineations.AsNoTracking().CountAsync(x => x.TreatmentBMP.ProjectID == null);
            if (inventoryDelineationCount == 0) { Assert.Inconclusive("No inventory delineation in the local DB."); return; }

            var everyProjectID = await db.Projects.AsNoTracking().Select(x => x.ProjectID).ToListAsync();
            var delineations = await ProjectGdbExport.DelineationRowsQuery(db, everyProjectID).ToListAsync();
            var projectDelineationCount = await db.Delineations.AsNoTracking().CountAsync(x => x.TreatmentBMP.ProjectID != null);

            Assert.AreEqual(projectDelineationCount, delineations.Count, "With every project asked for, the export is the project delineations and nothing else.");
        }

        [TestMethod]
        public async Task Queries_NoProjects_ReturnNothing()
        {
            using var db = GetDbContext();

            Assert.AreEqual(0, (await ProjectGdbExport.DelineationRowsQuery(db, Array.Empty<int>()).ToListAsync()).Count);
            Assert.AreEqual(0, (await ProjectGdbExport.LocationRowsQuery(db, Array.Empty<int>()).ToListAsync()).Count);
        }

        [TestMethod]
        public void Downloads_RequireJurisdictionEditFeature_AsTheProjectListDoes()
        {
            foreach (var name in new[]
                     {
                         nameof(ProjectController.DownloadTreatmentBMPDelineationsForProjectsAsGdb),
                         nameof(ProjectController.DownloadTreatmentBMPLocationsForProjectsAsGdb),
                         nameof(ProjectController.List),
                     })
            {
                var method = typeof(ProjectController).GetMethod(name, BindingFlags.Public | BindingFlags.Instance);
                Assert.IsNotNull(method, $"Expected {name} on ProjectController.");
                Assert.IsTrue(method.GetCustomAttributes(typeof(JurisdictionEditFeature), true).Any(), $"{name} must carry [JurisdictionEditFeature].");
            }
        }
    }
}
