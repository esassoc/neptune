// @ts-check
// CI gate for the bypassSecurityTrust* ban. Runs only that rule, so warnings or errors elsewhere in the full lint
// config neither block nor hide it. Run with: npm run lint:sanitizer (the web Dockerfile runs it before building).
// This is a flat config; the full lint (ng lint) still reads .eslintrc.js, which pulls in the same rule.
const tsParser = require("@typescript-eslint/parser");
const sanitizerRule = require("./eslint.sanitizer-rule");

/** @type {import("eslint").Linter.Config[]} */
module.exports = [
    {
        ignores: ["**/generated/**/*", "node_modules/**/*"],
    },
    {
        files: ["**/*.ts"],
        languageOptions: { parser: tsParser },
        // Disable directives name rules this gate doesn't load; reporting them here is noise.
        linterOptions: { reportUnusedDisableDirectives: "off" },
    },
    sanitizerRule,
];
