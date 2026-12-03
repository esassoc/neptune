import { DomSanitizer, SafeHtml, SafeResourceUrl } from "@angular/platform-browser";
import DOMPurify from "dompurify";

/**
 * The one place that turns stored or user-supplied HTML into `SafeHtml`.
 *
 * Custom rich text and the confirm modal's message (the `trustHtml` pipe) are rendered with Angular's
 * sanitizer bypassed, so that inline styles, code-block classes and links survive. Bypassing it also bypasses
 * its protection, so every bypass of HTML that came from the database or a user goes through DOMPurify first: formatting is kept, and scripts, event handlers,
 * `javascript:` URLs and non-image `data:` URLs are dropped. The API sanitizes on save as well
 * (RichTextSanitizer); this covers content saved before that, and anything that reaches the client
 * another way.
 *
 * Calling `bypassSecurityTrust*` anywhere else is a lint error (see eslint.sanitizer-rule.js).
 */
const purifier = DOMPurify(window);

// Inline CSS: keep only what the TinyMCE editor writes (alignment, indentation, underline, table and image sizing and
// placement, table borders, table-cell padding and shading; see tiny-mce-helpers.ts for its plugins and toolbar).
// Keep in step with RichTextSanitizer.EditorCssProperties on the API. Anything else
// in a style attribute (position: fixed, a page-sized z-index, ...) could lay stored content over the page.
const ALLOWED_CSS_PROPERTIES = [
    "text-align",
    // Underline: TinyMCE writes <span style="text-decoration: underline;"> for Ctrl+U and keeps it in pasted content.
    "text-decoration",
    "width",
    "min-width",
    "height",
    // TinyMCE's table dialog writes cell padding as the shorthand. A longhand is dropped when the shorthand that
    // covers it is kept (below), so "padding: 8px" comes out as written rather than as five declarations.
    "padding",
    "padding-top",
    "padding-right",
    "padding-bottom",
    "padding-left",
    "margin-left",
    "margin-right",
    "float",
    "display",
    "vertical-align",
    "border-spacing",
    "border-collapse",
    "border-width",
    "border-style",
    "border-color",
    "background-color",
];
// Classes: the app's own stylesheets style plenty of class names (a spinner overlay is position: absolute with a
// high z-index), so an arbitrary class would undo the inline-CSS limit below. Only `language-*` on code blocks is
// kept, for syntax highlighting (TinyMCE's codesample puts it on the <pre>, other editors on the <code>); the TinyMCE
// config sets no class lists. Every other class token is dropped.
const ALLOWED_CLASS = /^language-[a-z0-9_+-]+$/i;
const CODE_ELEMENTS = ["PRE", "CODE"];

// data: URLs: only a base64 raster image in an <img src>, the same rule as the server's RichTextSanitizer.
// DOMPurify on its own allows any data: URL on media elements.
const INLINE_RASTER_IMAGE = /^\s*data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i;
// Only URL-valued attributes are checked for data: URLs, so alt or title text that happens to start with
// "data:" is left alone. srcset is forbidden outright (below): it holds a list of URLs, and DOMPurify only
// checks the first one.
const URL_ATTRIBUTES = new Set(["src", "href", "xlink:href", "action", "formaction", "poster", "background", "cite", "longdesc", "data"]);

purifier.addHook("uponSanitizeAttribute", (node, data) => {
    if (data.attrName === "class") {
        const kept = CODE_ELEMENTS.includes(node.nodeName) ? data.attrValue.split(/\s+/).filter((token) => ALLOWED_CLASS.test(token)) : [];
        if (kept.length) {
            data.attrValue = kept.join(" ");
        } else {
            data.keepAttr = false;
        }
        return;
    }
    if (URL_ATTRIBUTES.has(data.attrName) && /^\s*data:/i.test(data.attrValue) && !(node.nodeName === "IMG" && data.attrName === "src" && INLINE_RASTER_IMAGE.test(data.attrValue))) {
        data.keepAttr = false;
        return;
    }
    if (data.attrName !== "style") {
        return;
    }
    const probe = document.createElement("span");
    probe.setAttribute("style", data.attrValue);
    const allowed = ALLOWED_CSS_PROPERTIES.map((property) => [property, probe.style.getPropertyValue(property)]).filter(
        ([, value]) => value && !/url\s*\(|expression\s*\(/i.test(value)
    );
    const kept = allowed
        .filter(([property]) => !allowed.some(([shorthand]) => property.startsWith(`${shorthand}-`)))
        .map(([property, value]) => `${property}: ${value};`)
        .join(" ");
    if (kept) {
        data.attrValue = kept;
    } else {
        data.keepAttr = false;
    }
});

// target is allowed for links, so any link with a target (_blank in any case, or a named window) gets
// rel="noopener noreferrer": without it the opened page can navigate this one through window.opener.
purifier.addHook("afterSanitizeAttributes", (node) => {
    if (node instanceof Element && node.hasAttribute("target")) {
        node.setAttribute("rel", "noopener noreferrer");
    }
});

const PURIFY_CONFIG = {
    ADD_ATTR: ["target"],
    // DOMPurify keeps these by default. None is something the rich-text editor produces, and each lets
    // content restyle the page or collect input (a fake sign-in form on a public page, say).
    FORBID_TAGS: ["style", "form", "input", "button", "select", "option", "textarea", "dialog"],
    // id and name: the app's global styles target some ids, and both can shadow document properties. The editor writes neither. srcset: see URL_ATTRIBUTES above.
    FORBID_ATTR: ["id", "name", "srcset"],
    // dialog (above): an open <dialog> lays itself over the page. data-* attributes: the editor doesn't write them
    // and the server strips them, but Bootstrap's data API acts on them (data-bs-dismiss can remove an element).
    ALLOW_DATA_ATTR: false,
};

/** Returns `html` with anything that can run script removed. Null and undefined become "". */
export function sanitizeHtml(html: string | null | undefined): string {
    if (!html) {
        return "";
    }
    return purifier.sanitize(html, PURIFY_CONFIG);
}

/** Sanitizes `html` with DOMPurify, then marks the result trusted for an `[innerHTML]` binding. */
export function trustSanitizedHtml(domSanitizer: DomSanitizer, html: string | null | undefined): SafeHtml {
    return domSanitizer.bypassSecurityTrustHtml(sanitizeHtml(html));
}

// http(s) URLs, and app-relative paths ("/..." but not the protocol-relative "//...").
const SAFE_RESOURCE_URL = /^(https?:\/\/|\/(?!\/))/i;

/**
 * Marks `url` trusted for a resource-URL binding (an iframe's `[src]`) if it is an http(s) URL or an app-relative
 * path. Anything else (`javascript:`, `data:`, a relative path that could resolve elsewhere) becomes about:blank, so
 * a stored URL can never run script in the frame.
 */
export function trustResourceUrl(domSanitizer: DomSanitizer, url: string | null | undefined): SafeResourceUrl {
    const trimmed = (url ?? "").trim();
    return domSanitizer.bypassSecurityTrustResourceUrl(SAFE_RESOURCE_URL.test(trimmed) ? trimmed : "about:blank");
}
