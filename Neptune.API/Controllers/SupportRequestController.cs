using System;
using System.Net.Mail;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Neptune.API.Services;
using Neptune.Common.Email;
using Neptune.Common.Recaptcha;
using Neptune.EFModels.Entities;
using Neptune.Models.DataTransferObjects;

namespace Neptune.API.Controllers;

[ApiController]
[Route("support-requests")]
public class SupportRequestController(
    NeptuneDbContext dbContext,
    ILogger<SupportRequestController> logger,
    IOptions<NeptuneConfiguration> neptuneConfiguration,
    SitkaSmtpClientService sitkaSmtpClientService)
    : SitkaController<SupportRequestController>(dbContext, logger, neptuneConfiguration)
{
    [HttpGet("site-key")]
    [AllowAnonymous]
    public ActionResult<string> GetRecaptchaSiteKey()
    {
        // Public site key, safe to expose to anonymous callers; server still validates the token
        // against the secret on submit.
        return Ok(NeptuneConfiguration.GoogleRecaptchaV3Config?.SiteKey ?? string.Empty);
    }

    [HttpPost]
    [AllowAnonymous]
    public async Task<ActionResult<SupportRequestSubmissionResultDto>> Submit([FromBody] SupportRequestSubmissionDto submission)
    {
        if (submission == null
            || string.IsNullOrWhiteSpace(submission.Name)
            || string.IsNullOrWhiteSpace(submission.Email)
            || string.IsNullOrWhiteSpace(submission.Description)
            || !SupportRequestType.AllLookupDictionary.ContainsKey(submission.SupportRequestTypeID))
        {
            return BadRequest(new SupportRequestSubmissionResultDto { Success = false, Message = "Please fill out all required fields." });
        }

        // Validate email format server-side. The address ends up in the mail Reply-To header, so we don't
        // want to hand a malformed value (or a header-injection attempt) to MailAddress later.
        if (!MailAddress.TryCreate(submission.Email, out _))
        {
            return BadRequest(new SupportRequestSubmissionResultDto { Success = false, Message = "Please provide a valid email address." });
        }

        // Same limits as the form and dbo.SupportRequestLog, so an over-long value is a clear 400, not a failed save.
        if (submission.Name.Length > 200
            || submission.Email.Length > 256
            || submission.Organization?.Length > 500
            || submission.Phone?.Length > 50
            || submission.Description.Length > 2000)
        {
            return Failure(StatusCodes.Status400BadRequest, "One or more fields are too long. Please shorten your message and try again.");
        }

        // Anonymous users must pass reCAPTCHA; signed-in users skip it.
        var recaptchaConfig = NeptuneConfiguration.GoogleRecaptchaV3Config;
        switch (SupportRequestRecaptchaPolicy.Decide(User.Identity?.IsAuthenticated == true, submission.RecaptchaToken, recaptchaConfig))
        {
            case SupportRequestRecaptchaCheck.NotRequired:
                break;
            case SupportRequestRecaptchaCheck.NotConfigured:
                // Our fault, not the user's: log an error so monitoring picks it up.
                Logger.LogError("Anonymous support request refused: GoogleRecaptchaV3Config is not configured (SiteKey set: {SiteKeySet}, SecretKey set: {SecretKeySet}).",
                    !string.IsNullOrWhiteSpace(recaptchaConfig?.SiteKey), !string.IsNullOrWhiteSpace(recaptchaConfig?.SecretKey));
                return Failure(StatusCodes.Status500InternalServerError, "Support requests can't be sent while signed out right now. Please sign in, or try again later.");
            case SupportRequestRecaptchaCheck.RejectMissingToken:
                // The form sends a token whenever it thinks the user is signed out, so for a real user this means
                // their sign-in lapsed while the page was open.
                return Failure(StatusCodes.Status400BadRequest, "Your sign-in may have expired. Copy your message, refresh the page and try again.");
            case SupportRequestRecaptchaCheck.Validate:
                bool passed;
                try
                {
                    passed = await RecaptchaValidator.IsValidResponseAsync(recaptchaConfig, submission.RecaptchaToken);
                }
                catch (Exception ex)
                {
                    Logger.LogError(ex, "Anonymous support request refused: the reCAPTCHA check could not be completed");
                    passed = false;
                }
                if (!passed)
                {
                    return Failure(StatusCodes.Status400BadRequest, "We couldn't verify this request. Copy your message, refresh the page and try again.");
                }
                break;
        }

        // Pull the actual Person entity for the helper so it can populate from the user when not anonymous.
        Person? callerEntity = null;
        if (User.Identity?.IsAuthenticated == true && CallingUser.PersonID > 0)
        {
            callerEntity = await DbContext.People
                .Include(p => p.Organization)
                .FirstOrDefaultAsync(p => p.PersonID == CallingUser.PersonID);
        }

        var ipAddress = HttpContext.Connection.RemoteIpAddress?.ToString();
        var userAgent = HttpContext.Request.Headers.UserAgent.ToString();

        // Outside the try: if the save fails, the user must not be told their request was logged.
        var supportRequestLog = await SupportRequestLogs.LogAsync(DbContext, submission, callerEntity);

        try
        {
            await SupportRequestLogs.EmailAsync(
                DbContext,
                sitkaSmtpClientService,
                supportRequestLog,
                submission,
                callerEntity,
                ipAddress,
                userAgent,
                NeptuneConfiguration.DoNotReplyEmail);
        }
        catch (Exception ex)
        {
            Logger.LogError(ex, "Failed to send support request email");
            return Ok(new SupportRequestSubmissionResultDto
            {
                Success = false,
                Message = "Your support request was logged but we hit an error sending the email. Our team will follow up.",
            });
        }

        return Ok(new SupportRequestSubmissionResultDto { Success = true, Message = "Support request sent." });
    }

    private ObjectResult Failure(int statusCode, string message)
    {
        return StatusCode(statusCode, new SupportRequestSubmissionResultDto { Success = false, Message = message });
    }
}
