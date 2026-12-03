// @ts-check
// HTML from the database or a user reaches the DOM only through DOMPurify. src/app/shared/helpers/sanitize-html.ts
// is the one place that may mark HTML trusted; anywhere else, a bypass needs an eslint-disable comment that says why
// the markup is not stored or user-entered (the map legend swatches are the one today).
// Shared by .eslintrc.js (full lint, ng lint) and eslint.sanitizer.config.js (the CI gate, which runs only this rule).
/** @type {import("eslint").Linter.Config} */
module.exports = {
    files: ["src/**/*.ts"],
    ignores: ["src/app/shared/helpers/sanitize-html.ts"],
    rules: {
        "no-restricted-syntax": [
            "error",
            // DomSanitizer.bypassSecurityTrust* (dot, string key, template-literal key, destructuring), and Angular's
            // private ɵbypassSanitizationTrust* exports from @angular/core, which do the same without a DomSanitizer.
            ...[
                "MemberExpression[property.name=/^bypassSecurityTrust/]",
                "MemberExpression[property.value=/^bypassSecurityTrust/]",
                "MemberExpression > TemplateLiteral.property[quasis.0.value.cooked=/^bypassSecurityTrust/]",
                "ObjectPattern > Property[key.name=/^bypassSecurityTrust/]",
                "ObjectPattern > Property[key.value=/^bypassSecurityTrust/]",
                "ImportSpecifier[imported.name=/bypassSanitizationTrust/]",
                "MemberExpression[property.name=/bypassSanitizationTrust/]",
                "MemberExpression[property.value=/bypassSanitizationTrust/]",
                "MemberExpression > TemplateLiteral.property[quasis.0.value.cooked=/bypassSanitizationTrust/]",
                "ObjectPattern > Property[key.name=/bypassSanitizationTrust/]",
            ].map((selector) => ({
                selector,
                message:
                    "Don't call DomSanitizer.bypassSecurityTrust* or ɵbypassSanitizationTrust*. Use the `trustHtml` pipe or " +
                    "trustSanitizedHtml() from src/app/shared/helpers/sanitize-html.ts, which run DOMPurify first (trustResourceUrl() " +
                    "there for an iframe src).",
            })),
        ],
    },
};
