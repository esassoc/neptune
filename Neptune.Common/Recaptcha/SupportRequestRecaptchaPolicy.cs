namespace Neptune.Common.Recaptcha;

public enum SupportRequestRecaptchaCheck
{
    /// <summary>The caller is signed in, so no token is needed.</summary>
    NotRequired,

    /// <summary>The caller is anonymous and sent a token: verify it before accepting the request.</summary>
    Validate,

    /// <summary>The caller is anonymous and sent no token: reject the request.</summary>
    RejectMissingToken,

    /// <summary>The caller is anonymous, but this environment has no reCAPTCHA keys to check them with.</summary>
    NotConfigured,
}

/// <summary>
/// Whether a support request has to pass reCAPTCHA. Anonymous callers always do. Missing configuration refuses the
/// request; it used to skip the check, which let anyone send scripted text to the support inbox.
/// </summary>
public static class SupportRequestRecaptchaPolicy
{
    public static SupportRequestRecaptchaCheck Decide(bool callerIsSignedIn, string? token, GoogleRecaptchaV3Config? config)
    {
        if (callerIsSignedIn)
        {
            return SupportRequestRecaptchaCheck.NotRequired;
        }

        // Checked before the token: with no site key the form can't get a token, so a missing token would hide this.
        if (config is not { IsConfigured: true })
        {
            return SupportRequestRecaptchaCheck.NotConfigured;
        }

        return string.IsNullOrWhiteSpace(token)
            ? SupportRequestRecaptchaCheck.RejectMissingToken
            : SupportRequestRecaptchaCheck.Validate;
    }
}
