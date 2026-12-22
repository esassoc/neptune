/*-----------------------------------------------------------------------
<copyright file="RecaptchaValidator.cs" company="Sitka Technology Group">
Copyright (c) Sitka Technology Group. All rights reserved.
<author>Sitka Technology Group</author>
</copyright>

<license>
This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU Affero General Public License <http://www.gnu.org/licenses/> for more details.

Source code is available upon request via <support@sitkatech.com>.
</license>
-----------------------------------------------------------------------*/

using System.Net.Http.Json;

namespace Neptune.Common.Recaptcha
{
    public static class RecaptchaValidator
    {
        private static readonly HttpClient HttpClient = new() { Timeout = TimeSpan.FromSeconds(15) };

        /// <summary>
        /// Asks Google whether a reCAPTCHA v3 token is genuine and scores high enough. Throws when Google can't be
        /// reached or its answer can't be read, so the caller can tell an outage from a rejected token.
        /// </summary>
        public static async Task<bool> IsValidResponseAsync(GoogleRecaptchaV3Config config, string token)
        {
            // Posted as a form, not a query string, so the secret can't end up in a logged URL.
            using var content = new FormUrlEncodedContent(new Dictionary<string, string>
            {
                { "secret", config.SecretKey },
                { "response", token },
            });
            using var httpResponse = await HttpClient.PostAsync(config.VerifyUrl, content);
            httpResponse.EnsureSuccessStatusCode();
            var response = await httpResponse.Content.ReadFromJsonAsync<GoogleRecaptchaV3Response>();
            return Passes(response, config.ScoreThreshold);
        }

        /// <summary>
        /// Success only means the token is genuine; v3 also gives genuine tokens to bots, with a low score.
        /// </summary>
        public static bool Passes(GoogleRecaptchaV3Response? response, double scoreThreshold)
        {
            return response is { Success: true } && response.Score >= scoreThreshold;
        }
    }
}
