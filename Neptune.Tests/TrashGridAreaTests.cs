using System;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Neptune.Common;
using Neptune.EFModels.Entities;
using Neptune.Models.DataTransferObjects;

namespace Neptune.Tests
{
    /// <summary>
    /// NPT-1097: the Trash Analysis Areas and Land Use Blocks grids read stored areas (persisted AreaSquareMeters and
    /// IsPolygonal columns) and a one-pass OVTA aggregate instead of measuring shapes and re-ranking assessments on
    /// every request. These check the faster paths still give the values the old ones did. Integration tests against
    /// the local DB; read-only, and they need the NPT-1097 schema deployed there.
    /// </summary>
    [TestClass]
    public class TrashGridAreaTests
    {
        private NeptuneDbContext _dbContext = null!;

        [TestInitialize]
        public void Setup()
        {
            var optionsBuilder = new DbContextOptionsBuilder<NeptuneDbContext>();
            optionsBuilder.UseSqlServer(
                TestDatabase.ConnectionString,
                x =>
                {
                    x.CommandTimeout((int)TimeSpan.FromMinutes(3).TotalSeconds);
                    x.UseNetTopologySuite();
                });
            _dbContext = new NeptuneDbContext(optionsBuilder.Options);
        }

        [TestCleanup]
        public void Cleanup()
        {
            _dbContext.Dispose();
        }

        [TestMethod]
        public void StoredAreas_MatchTheMeasuredShapes()
        {
            var mismatches = ScalarInt(@"
                SELECT
                    (SELECT COUNT(*) FROM dbo.TrashGeneratingUnit
                        WHERE TrashGeneratingUnitGeometry.STIsValid() = 1 AND AreaSquareMeters <> TrashGeneratingUnitGeometry.STArea())
                  + (SELECT COUNT(*) FROM dbo.LandUseBlock
                        WHERE LandUseBlockGeometry.STIsValid() = 1 AND AreaSquareMeters <> LandUseBlockGeometry.STArea())
                  + (SELECT COUNT(*) FROM dbo.TrashGeneratingUnit4326
                        WHERE TrashGeneratingUnit4326Geometry.STIsValid() = 1
                          AND IsPolygonal <> CASE WHEN TrashGeneratingUnit4326Geometry.STGeometryType() IN ('POLYGON', 'MULTIPOLYGON') THEN 1 ELSE 0 END)
                    AS Value");

            Assert.AreEqual(0, mismatches);
        }

        [TestMethod]
        public void LoadStatistic_AssessmentColumns_MatchTheSeparatePerAreaQueries()
        {
            // The reference is the view's pre-NPT-1097 subqueries (most recent dated assessment with a score, then
            // the baseline and progress counts, each its own query), plus the same-day tie-break on ID.
            var mismatches = ScalarInt(@"
                WITH mostRecent AS (
                    SELECT q.OnlandVisualTrashAssessmentAreaID, q.CompletedDate, score.OnlandVisualTrashAssessmentScoreDisplayName
                    FROM (
                        SELECT ovta.OnlandVisualTrashAssessmentAreaID, ovta.OnlandVisualTrashAssessmentScoreID, ovta.CompletedDate,
                            ROW_NUMBER() OVER (PARTITION BY ovta.OnlandVisualTrashAssessmentAreaID ORDER BY ovta.CompletedDate DESC, ovta.OnlandVisualTrashAssessmentID DESC) AS RowNumber
                        FROM dbo.OnlandVisualTrashAssessment ovta
                        WHERE ovta.CompletedDate IS NOT NULL AND ovta.OnlandVisualTrashAssessmentStatusID = 2
                    ) q
                    JOIN dbo.OnlandVisualTrashAssessmentScore score ON score.OnlandVisualTrashAssessmentScoreID = q.OnlandVisualTrashAssessmentScoreID
                    WHERE q.RowNumber = 1
                ),
                baselineCount AS (
                    SELECT OnlandVisualTrashAssessmentAreaID, COUNT(*) AS N FROM dbo.OnlandVisualTrashAssessment
                    WHERE IsProgressAssessment = 0 AND OnlandVisualTrashAssessmentStatusID = 2 GROUP BY OnlandVisualTrashAssessmentAreaID
                ),
                progressCount AS (
                    SELECT OnlandVisualTrashAssessmentAreaID, COUNT(*) AS N FROM dbo.OnlandVisualTrashAssessment
                    WHERE IsProgressAssessment = 1 AND OnlandVisualTrashAssessmentStatusID = 2 GROUP BY OnlandVisualTrashAssessmentAreaID
                ),
                reference AS (
                    SELECT v.TrashGeneratingUnitID,
                        ISNULL(mr.OnlandVisualTrashAssessmentScoreDisplayName, 'NotProvided') AS AssessmentScore,
                        mr.CompletedDate AS MostRecentAssessmentDate,
                        bc.N AS CompletedBaselineAssessmentCount,
                        pc.N AS CompletedProgressAssessmentCount
                    FROM dbo.vTrashGeneratingUnitLoadStatistic v
                    LEFT JOIN mostRecent mr ON mr.OnlandVisualTrashAssessmentAreaID = v.OnlandVisualTrashAssessmentAreaID
                    LEFT JOIN baselineCount bc ON bc.OnlandVisualTrashAssessmentAreaID = v.OnlandVisualTrashAssessmentAreaID
                    LEFT JOIN progressCount pc ON pc.OnlandVisualTrashAssessmentAreaID = v.OnlandVisualTrashAssessmentAreaID
                ),
                actual AS (
                    SELECT TrashGeneratingUnitID, AssessmentScore, MostRecentAssessmentDate, CompletedBaselineAssessmentCount, CompletedProgressAssessmentCount
                    FROM dbo.vTrashGeneratingUnitLoadStatistic
                )
                SELECT
                    (SELECT COUNT(*) FROM (SELECT * FROM reference EXCEPT SELECT * FROM actual) x)
                  + (SELECT COUNT(*) FROM (SELECT * FROM actual EXCEPT SELECT * FROM reference) x)
                    AS Value");

            Assert.AreEqual(0, mismatches);
        }

        [TestMethod]
        public async Task LandUseBlockGrid_Areas_MatchTheMeasuredShapes()
        {
            var expected = _dbContext.Database.SqlQueryRaw<BlockAreas>(@"
                SELECT TOP 500 lub.LandUseBlockID, lub.LandUseBlockGeometry.STArea() AS Area,
                    ISNULL((SELECT SUM(tgu.TrashGeneratingUnitGeometry.STArea()) FROM dbo.TrashGeneratingUnit tgu WHERE tgu.LandUseBlockID = lub.LandUseBlockID), 0) AS TrashGeneratingArea
                FROM dbo.LandUseBlock lub
                WHERE EXISTS (SELECT 1 FROM dbo.TrashGeneratingUnit tgu WHERE tgu.LandUseBlockID = lub.LandUseBlockID)
                ORDER BY lub.LandUseBlockID")
                .ToList();
            if (expected.Count == 0)
            {
                Assert.Inconclusive("The local database needs land use blocks with Trash Generating Units.");
            }

            var admin = new PersonDto { PersonID = -1, RoleID = (int)RoleEnum.Admin };
            var rows = (await LandUseBlocks.ListForPersonAsync(_dbContext, admin)).ToDictionary(x => x.LandUseBlockID);

            foreach (var block in expected)
            {
                Assert.IsTrue(rows.TryGetValue(block.LandUseBlockID, out var row), $"Block {block.LandUseBlockID} is missing from the grid.");
                Assert.AreEqual(block.Area * Constants.SquareMetersToAcres, row.Area, 1e-9, $"Block Area of {block.LandUseBlockID}");
                Assert.AreEqual(block.TrashGeneratingArea * Constants.SquareMetersToAcres, row.TrashGeneratingArea, 1e-9, $"Trash Results Area of {block.LandUseBlockID}");
            }
        }

        private class BlockAreas
        {
            public int LandUseBlockID { get; set; }
            public double Area { get; set; }
            public double TrashGeneratingArea { get; set; }
        }

        private int ScalarInt(string sql) => _dbContext.Database.SqlQueryRaw<int>(sql).AsEnumerable().Single();
    }
}
