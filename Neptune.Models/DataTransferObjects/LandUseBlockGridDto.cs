namespace Neptune.Models.DataTransferObjects;

// NPT-1097: one row per block, ~127K for an admin, so every field costs ~127K copies of its name and value. The land
// use and permit type names are left out (the grid looks them up from the IDs in the generated lookups), and so is
// the jurisdiction ID, which the grid never reads.
public class LandUseBlockGridDto
{
    public int LandUseBlockID { get; set; }
    public int? PriorityLandUseTypeID { get; set; }
    public string LandUseDescription { get; set; }
    public decimal? TrashGenerationRate { get; set; }
    public string LandUseForTGR { get; set; }
    public decimal? MedianHouseholdIncomeResidential { get; set; }
    public decimal? MedianHouseholdIncomeRetail { get; set; }
    public string StormwaterJurisdictionName { get; set; }
    public int PermitTypeID { get; set; }
    public double Area { get; set; }
    public double TrashGeneratingArea { get; set; }
}