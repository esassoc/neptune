using System.Collections.Generic;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Neptune.API.Services;
using Neptune.API.Services.Attributes;
using Neptune.API.Services.Authorization;
using Neptune.EFModels.Entities;
using Neptune.Models.DataTransferObjects;

namespace Neptune.API.Controllers;

/// <summary>NPT-1147: the picklists a jurisdiction's Simple Visit Forms offer for picklist fields. Admin-only.</summary>
[ApiController]
[Route("jurisdictions/{jurisdictionID}/simple-visit-picklists")]
public class SimpleVisitPicklistController(NeptuneDbContext dbContext, ILogger<SimpleVisitPicklistController> logger, IOptions<NeptuneConfiguration> neptuneConfiguration)
    : SitkaController<SimpleVisitPicklistController>(dbContext, logger, neptuneConfiguration)
{
    [HttpGet]
    [AdminFeature]
    [EntityNotFound(typeof(StormwaterJurisdiction), "jurisdictionID")]
    public async Task<ActionResult<List<SimpleVisitPicklistDto>>> List([FromRoute] int jurisdictionID)
    {
        var picklists = await SimpleVisitPicklists.ListAsync(DbContext, jurisdictionID);
        return Ok(picklists);
    }

    [HttpGet("{simpleVisitPicklistID}")]
    [AdminFeature]
    [EntityNotFound(typeof(StormwaterJurisdiction), "jurisdictionID")]
    public async Task<ActionResult<SimpleVisitPicklistDto>> Get([FromRoute] int jurisdictionID, [FromRoute] int simpleVisitPicklistID)
    {
        var picklist = await SimpleVisitPicklists.GetAsync(DbContext, jurisdictionID, simpleVisitPicklistID);
        if (picklist == null)
        {
            return NotFound();
        }

        return Ok(picklist);
    }

    [HttpPost]
    [AdminFeature]
    [EntityNotFound(typeof(StormwaterJurisdiction), "jurisdictionID")]
    public async Task<ActionResult<SimpleVisitPicklistDto>> Create([FromRoute] int jurisdictionID, [FromBody] SimpleVisitPicklistUpsertDto upsertDto)
    {
        var errors = await SimpleVisitPicklists.ValidateUpsertAsync(DbContext, jurisdictionID, null, upsertDto);
        errors.ForEach(x => ModelState.AddModelError(x.Type, x.Message));
        if (!ModelState.IsValid)
        {
            return BadRequest(ModelState);
        }

        var picklist = await SimpleVisitPicklists.CreateAsync(DbContext, jurisdictionID, upsertDto, CallingUser.PersonID);
        return Ok(picklist);
    }

    /// <summary>
    /// Renames the list and its choices, reorders them, adds new ones and makes them active or
    /// inactive. A choice's stored value never changes. A change reaches every form that uses the list.
    /// </summary>
    [HttpPut("{simpleVisitPicklistID}")]
    [AdminFeature]
    [EntityNotFound(typeof(StormwaterJurisdiction), "jurisdictionID")]
    public async Task<ActionResult<SimpleVisitPicklistDto>> Update([FromRoute] int jurisdictionID, [FromRoute] int simpleVisitPicklistID, [FromBody] SimpleVisitPicklistUpsertDto upsertDto)
    {
        // The list has to be this jurisdiction's: the route's jurisdiction is all the caller was checked against.
        if (!await SimpleVisitPicklists.IsInJurisdictionAsync(DbContext, jurisdictionID, simpleVisitPicklistID))
        {
            return NotFound();
        }

        var errors = await SimpleVisitPicklists.ValidateUpsertAsync(DbContext, jurisdictionID, simpleVisitPicklistID, upsertDto);
        errors.ForEach(x => ModelState.AddModelError(x.Type, x.Message));
        if (!ModelState.IsValid)
        {
            return BadRequest(ModelState);
        }

        var picklist = await SimpleVisitPicklists.UpdateAsync(DbContext, jurisdictionID, simpleVisitPicklistID, upsertDto, CallingUser.PersonID);
        return Ok(picklist);
    }

    [HttpDelete("{simpleVisitPicklistID}")]
    [AdminFeature]
    [EntityNotFound(typeof(StormwaterJurisdiction), "jurisdictionID")]
    public async Task<IActionResult> Delete([FromRoute] int jurisdictionID, [FromRoute] int simpleVisitPicklistID)
    {
        if (!await SimpleVisitPicklists.IsInJurisdictionAsync(DbContext, jurisdictionID, simpleVisitPicklistID))
        {
            return NotFound();
        }

        var errors = await SimpleVisitPicklists.ValidateDeleteAsync(DbContext, jurisdictionID, simpleVisitPicklistID);
        errors.ForEach(x => ModelState.AddModelError(x.Type, x.Message));
        if (!ModelState.IsValid)
        {
            return BadRequest(ModelState);
        }

        await SimpleVisitPicklists.DeleteAsync(DbContext, jurisdictionID, simpleVisitPicklistID);
        return NoContent();
    }
}
