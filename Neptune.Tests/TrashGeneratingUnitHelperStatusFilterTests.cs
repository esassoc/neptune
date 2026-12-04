using System.Collections.Generic;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Neptune.API.Helpers;
using Neptune.EFModels.Entities;

namespace Neptune.Tests
{
    /// <summary>
    /// Covers the NPT-1051 Status filter on the trash result calculation path: only Active WQMPs
    /// contribute trash-capture credit. A TGU joined to a Draft (or Inactive) WQMP must behave as
    /// if it had no WQMP association — the legal record gate is independent of data completeness.
    /// </summary>
    [TestClass]
    public class TrashGeneratingUnitHelperStatusFilterTests
    {
        private static TrashGeneratingUnitHelper.TrashCaptureRow TguWithWqmpStatus(int? statusID, int trashCaptureStatusTypeID)
        {
            return new TrashGeneratingUnitHelper.TrashCaptureRow(0, null, null, statusID, trashCaptureStatusTypeID);
        }

        [TestMethod]
        public void IsFullTrashCapture_ActiveWqmpWithFullCapture_True()
        {
            var tgu = TguWithWqmpStatus((int)WaterQualityManagementPlanStatusEnum.Active, (int)TrashCaptureStatusTypeEnum.Full);
            Assert.IsTrue(tgu.IsFullTrashCapture());
        }

        [TestMethod]
        public void IsFullTrashCapture_DraftWqmpWithFullCapture_False()
        {
            var tgu = TguWithWqmpStatus((int)WaterQualityManagementPlanStatusEnum.Draft, (int)TrashCaptureStatusTypeEnum.Full);
            Assert.IsFalse(tgu.IsFullTrashCapture());
        }

        [TestMethod]
        public void IsFullTrashCapture_InactiveWqmpWithFullCapture_False()
        {
            var tgu = TguWithWqmpStatus((int)WaterQualityManagementPlanStatusEnum.Inactive, (int)TrashCaptureStatusTypeEnum.Full);
            Assert.IsFalse(tgu.IsFullTrashCapture());
        }

        [TestMethod]
        public void IsFullTrashCapture_NullStatusWqmpWithFullCapture_False()
        {
            var tgu = TguWithWqmpStatus(null, (int)TrashCaptureStatusTypeEnum.Full);
            Assert.IsFalse(tgu.IsFullTrashCapture());
        }

        [TestMethod]
        public void IsFullTrashCapture_NoWqmpAndNoDelineation_False()
        {
            var tgu = new TrashGeneratingUnitHelper.TrashCaptureRow(0, null, null, null, null);
            Assert.IsFalse(tgu.IsFullTrashCapture());
        }

        // NPT-1167: the Area-Based acreage sums, now computed from projected rows.
        [TestMethod]
        public void Acreage_SplitsFullPartialAndPluAlu()
        {
            const int alu = (int)PriorityLandUseTypeEnum.ALU;
            var full = (int)TrashCaptureStatusTypeEnum.Full;
            var partial = (int)TrashCaptureStatusTypeEnum.Partial;
            var active = (int)WaterQualityManagementPlanStatusEnum.Active;
            var draft = (int)WaterQualityManagementPlanStatusEnum.Draft;
            var rows = new List<TrashGeneratingUnitHelper.TrashCaptureRow>
            {
                new(4046.8564224, 1, full, null, null),          // PLU, full by BMP: 1 acre
                new(8093.7128448, 1, null, active, partial),     // PLU, partial by active WQMP: 2 acres
                new(4046.8564224, 1, null, draft, full),         // PLU, draft WQMP gets no credit
                new(12140.5692672, alu, partial, null, null),    // ALU, partial by BMP: 3 acres
                new(4046.8564224, alu, partial, active, full),   // ALU, BMP partial but WQMP full: full wins, 1 acre
                new(4046.8564224, null, full, null, null),       // no priority type counts as PLU
            };

            Assert.AreEqual(2d, rows.FullTrashCaptureAcreage(true), 0.0001);
            Assert.AreEqual(2d, rows.PartialTrashCaptureAcreage(true), 0.0001);
            Assert.AreEqual(1d, rows.FullTrashCaptureAcreage(false), 0.0001);
            Assert.AreEqual(3d, rows.PartialTrashCaptureAcreage(false), 0.0001);
        }
    }
}
