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

/// <summary>
/// NPT-1147: each jurisdiction's Simple Assessment and Simple Maintenance forms. Admin-only for now;
/// the endpoint inspectors will read the published form from comes with the Simple workflow (NPT-1150).
/// </summary>
[ApiController]
[Route("jurisdictions/{jurisdictionID}/simple-visit-forms/{simpleVisitFormTypeID}")]
public class SimpleVisitFormController(NeptuneDbContext dbContext, ILogger<SimpleVisitFormController> logger, IOptions<NeptuneConfiguration> neptuneConfiguration)
    : SitkaController<SimpleVisitFormController>(dbContext, logger, neptuneConfiguration)
{
    [HttpGet("versions")]
    [AdminFeature]
    [EntityNotFound(typeof(StormwaterJurisdiction), "jurisdictionID")]
    public async Task<ActionResult<List<SimpleVisitFormSimpleDto>>> ListVersions([FromRoute] int jurisdictionID, [FromRoute] int simpleVisitFormTypeID)
    {
        if (!SimpleVisitForms.IsFormType(simpleVisitFormTypeID))
        {
            return NotFound();
        }

        var versions = await SimpleVisitForms.ListVersionsAsync(DbContext, jurisdictionID, simpleVisitFormTypeID);
        return Ok(versions);
    }

    [HttpGet("versions/{simpleVisitFormID}")]
    [AdminFeature]
    [EntityNotFound(typeof(StormwaterJurisdiction), "jurisdictionID")]
    public async Task<ActionResult<SimpleVisitFormDto>> GetVersion([FromRoute] int jurisdictionID, [FromRoute] int simpleVisitFormTypeID, [FromRoute] int simpleVisitFormID)
    {
        var form = await SimpleVisitForms.GetByIDAsync(DbContext, jurisdictionID, simpleVisitFormTypeID, simpleVisitFormID);
        if (form == null)
        {
            return NotFound();
        }

        return Ok(form);
    }

    /// <summary>The form Simple visits use: the newest published version, or the default form when nothing is published.</summary>
    [HttpGet("published")]
    [AdminFeature]
    [EntityNotFound(typeof(StormwaterJurisdiction), "jurisdictionID")]
    public async Task<ActionResult<SimpleVisitFormDto>> GetPublished([FromRoute] int jurisdictionID, [FromRoute] int simpleVisitFormTypeID)
    {
        if (!SimpleVisitForms.IsFormType(simpleVisitFormTypeID))
        {
            return NotFound();
        }

        var form = await SimpleVisitForms.GetPublishedAsync(DbContext, jurisdictionID, simpleVisitFormTypeID);
        return Ok(form);
    }

    /// <summary>The draft, or null (204) when there isn't one.</summary>
    [HttpGet("draft")]
    [AdminFeature]
    [EntityNotFound(typeof(StormwaterJurisdiction), "jurisdictionID")]
    public async Task<ActionResult<SimpleVisitFormDto?>> GetDraft([FromRoute] int jurisdictionID, [FromRoute] int simpleVisitFormTypeID)
    {
        if (!SimpleVisitForms.IsFormType(simpleVisitFormTypeID))
        {
            return NotFound();
        }

        var draft = await SimpleVisitForms.GetDraftAsync(DbContext, jurisdictionID, simpleVisitFormTypeID);
        return Ok(draft);
    }

    /// <summary>Creates the draft or overwrites it. Published versions are never changed.</summary>
    [HttpPut("draft")]
    [AdminFeature]
    [EntityNotFound(typeof(StormwaterJurisdiction), "jurisdictionID")]
    public async Task<ActionResult<SimpleVisitFormDto>> UpsertDraft([FromRoute] int jurisdictionID, [FromRoute] int simpleVisitFormTypeID, [FromBody] SimpleVisitFormUpsertDto upsertDto)
    {
        if (!SimpleVisitForms.IsFormType(simpleVisitFormTypeID))
        {
            return NotFound();
        }

        var errors = await SimpleVisitForms.ValidateDraftAsync(DbContext, jurisdictionID, simpleVisitFormTypeID, upsertDto);
        errors.ForEach(x => ModelState.AddModelError(x.Type, x.Message));
        if (!ModelState.IsValid)
        {
            return BadRequest(ModelState);
        }

        var draft = await SimpleVisitForms.UpsertDraftAsync(DbContext, jurisdictionID, simpleVisitFormTypeID, upsertDto, CallingUser.PersonID);
        return Ok(draft);
    }

    [HttpPost("draft/publish")]
    [AdminFeature]
    [EntityNotFound(typeof(StormwaterJurisdiction), "jurisdictionID")]
    public async Task<ActionResult<SimpleVisitFormDto>> PublishDraft([FromRoute] int jurisdictionID, [FromRoute] int simpleVisitFormTypeID)
    {
        if (!SimpleVisitForms.IsFormType(simpleVisitFormTypeID))
        {
            return NotFound();
        }

        var errors = await SimpleVisitForms.ValidatePublishAsync(DbContext, jurisdictionID, simpleVisitFormTypeID);
        errors.ForEach(x => ModelState.AddModelError(x.Type, x.Message));
        if (!ModelState.IsValid)
        {
            return BadRequest(ModelState);
        }

        var published = await SimpleVisitForms.PublishAsync(DbContext, jurisdictionID, simpleVisitFormTypeID, CallingUser.PersonID);
        return Ok(published);
    }

    [HttpDelete("draft")]
    [AdminFeature]
    [EntityNotFound(typeof(StormwaterJurisdiction), "jurisdictionID")]
    public async Task<IActionResult> DeleteDraft([FromRoute] int jurisdictionID, [FromRoute] int simpleVisitFormTypeID)
    {
        if (!SimpleVisitForms.IsFormType(simpleVisitFormTypeID))
        {
            return NotFound();
        }

        var deleted = await SimpleVisitForms.DeleteDraftAsync(DbContext, jurisdictionID, simpleVisitFormTypeID);
        if (!deleted)
        {
            return NotFound();
        }

        return NoContent();
    }
}
