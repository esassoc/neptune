using System.Collections.Generic;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Neptune.API.Controllers;
using Neptune.API.Services;
using Neptune.Common.Recaptcha;
using Neptune.EFModels.Entities;
using Neptune.Models.DataTransferObjects;

namespace Neptune.Tests;

/// <summary>
/// Signed-out support requests must pass reCAPTCHA, and missing configuration must refuse them, not skip the check.
/// </summary>
[TestClass]
public class SupportRequestRecaptchaTests
{
    private static GoogleRecaptchaV3Config Configured => new() { SiteKey = "site", SecretKey = "secret" };

    [TestMethod]
    [DataRow(null)]
    [DataRow("")]
    [DataRow("   ")]
    public void AnonymousCallerWithoutATokenIsRejected(string token)
    {
        Assert.AreEqual(SupportRequestRecaptchaCheck.RejectMissingToken, SupportRequestRecaptchaPolicy.Decide(false, token, Configured));
    }

    [TestMethod]
    public void AnonymousCallerWithATokenIsValidated()
    {
        Assert.AreEqual(SupportRequestRecaptchaCheck.Validate, SupportRequestRecaptchaPolicy.Decide(false, "token", Configured));
    }

    [TestMethod]
    public void SignedInCallerNeedsNoTokenOrConfiguration()
    {
        Assert.AreEqual(SupportRequestRecaptchaCheck.NotRequired, SupportRequestRecaptchaPolicy.Decide(true, null, Configured));
        Assert.AreEqual(SupportRequestRecaptchaCheck.NotRequired, SupportRequestRecaptchaPolicy.Decide(true, null, null));
    }

    [TestMethod]
    [DataRow(null, "secret")]
    [DataRow("site", null)]
    [DataRow("site", " ")]
    public void AMissingKeyIsNotConfiguredWithOrWithoutAToken(string siteKey, string secretKey)
    {
        var config = new GoogleRecaptchaV3Config { SiteKey = siteKey, SecretKey = secretKey };
        Assert.AreEqual(SupportRequestRecaptchaCheck.NotConfigured, SupportRequestRecaptchaPolicy.Decide(false, "token", config));
        Assert.AreEqual(SupportRequestRecaptchaCheck.NotConfigured, SupportRequestRecaptchaPolicy.Decide(false, null, config));
        Assert.AreEqual(SupportRequestRecaptchaCheck.NotConfigured, SupportRequestRecaptchaPolicy.Decide(false, null, null));
    }

    [TestMethod]
    [DataRow(true, 0.9, true)]
    [DataRow(true, 0.5, true)]
    [DataRow(true, 0.1, false)]
    [DataRow(false, 0.9, false)]
    public void ATokenNeedsBothSuccessAndAHighEnoughScore(bool success, double score, bool expected)
    {
        Assert.AreEqual(expected, RecaptchaValidator.Passes(new GoogleRecaptchaV3Response { Success = success, Score = score }, 0.5));
    }

    [TestMethod]
    public void NoAnswerFromGoogleDoesNotPass()
    {
        Assert.IsFalse(RecaptchaValidator.Passes(null, 0.5));
    }

    [TestMethod]
    public void KeyVaultKeysAloneAreEnoughConfiguration()
    {
        // Key Vault's "GoogleRecaptchaV3Config--SiteKey" reaches configuration as "GoogleRecaptchaV3Config:SiteKey".
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string>
        {
            { "GoogleRecaptchaV3Config:SiteKey", "site" },
            { "GoogleRecaptchaV3Config:SecretKey", "secret" },
        }).Build().Get<NeptuneConfiguration>();

        Assert.IsTrue(configuration.GoogleRecaptchaV3Config.IsConfigured);
        Assert.AreEqual(0.5, configuration.GoogleRecaptchaV3Config.ScoreThreshold);
    }

    [TestMethod]
    public async Task SubmitRefusesASignedOutCallerWhenRecaptchaIsNotConfigured()
    {
        await AssertRefused(null, Submission(), StatusCodes.Status500InternalServerError);
    }

    [TestMethod]
    public async Task SubmitRefusesASignedOutCallerWithoutAToken()
    {
        await AssertRefused(Configured, Submission(), StatusCodes.Status400BadRequest);
    }

    [TestMethod]
    public async Task SubmitRefusesValuesTheLogTableCannotHold()
    {
        // No reCAPTCHA configuration: a request that got past these checks would be a 500, not another 400.
        var tooLong = Submission();
        tooLong.Description = new string('x', 2001);
        await AssertRefused(null, tooLong, StatusCodes.Status400BadRequest);

        var unknownType = Submission();
        unknownType.SupportRequestTypeID = 9999;
        await AssertRefused(null, unknownType, StatusCodes.Status400BadRequest);
    }

    private static SupportRequestSubmissionDto Submission() => new()
    {
        Name = "Test Person",
        Email = "person@example.com",
        Description = "Help",
        SupportRequestTypeID = SupportRequestType.Other.SupportRequestTypeID,
    };

    // No database or mail service: a refused request must never get as far as either one.
    private static async Task AssertRefused(GoogleRecaptchaV3Config config, SupportRequestSubmissionDto submission, int expectedStatus)
    {
        var controller = new SupportRequestController(null, NullLogger<SupportRequestController>.Instance,
            Options.Create(new NeptuneConfiguration { GoogleRecaptchaV3Config = config }), null)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() },
        };

        var result = (await controller.Submit(submission)).Result as ObjectResult;

        Assert.IsNotNull(result);
        Assert.AreEqual(expectedStatus, result.StatusCode);
        Assert.IsFalse(((SupportRequestSubmissionResultDto)result.Value).Success);
    }
}
