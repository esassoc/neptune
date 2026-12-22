namespace Neptune.Common.Recaptcha;

public class GoogleRecaptchaV3Config
{
    public string SiteKey { get; set; }
    public string SecretKey { get; set; }
    public string VerifyUrl { get; set; } = "https://www.google.com/recaptcha/api/siteverify";

    /// <summary>
    /// Lowest reCAPTCHA v3 score that counts as a person: 0.0 is very likely a bot, 1.0 very likely a person.
    /// 0.5 is Google's suggested starting point.
    /// </summary>
    public double ScoreThreshold { get; set; } = 0.5;

    /// <summary>
    /// The site key counts too: the support form gets it from the API, so without it no browser can send a token.
    /// </summary>
    public bool IsConfigured => !string.IsNullOrWhiteSpace(SiteKey)
                                && !string.IsNullOrWhiteSpace(SecretKey)
                                && !string.IsNullOrWhiteSpace(VerifyUrl);
}