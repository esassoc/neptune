using System.Text.RegularExpressions;
using Ganss.Xss;

namespace Neptune.Common;

/// <summary>
/// Cleans admin-authored rich text before it is saved: custom rich text (NeptunePage content) and field
/// definitions, the two HTML columns edited with the TinyMCE editor.
///
/// The Angular app renders custom rich text with Angular's own sanitizer bypassed (so formatting survives).
/// The client runs DOMPurify before every bypass too; this keeps scripts, event handlers and script-bearing
/// URLs out of the database in the first place, which also covers readers that never pass through the
/// client (API consumers).
///
/// Configuration, relative to the library defaults (which already drop script, iframe, object, on*
/// attributes and javascript: URLs):
///   - form controls (form, input, button, select, option, textarea and friends) are removed. The
///     defaults keep them, and a form posting elsewhere is a phishing tool on a public page;
///   - inline CSS is limited to the properties the TinyMCE editor writes (alignment, indentation, underline,
///     table and image sizing and placement, table borders, cell padding and cell shading), so stored content
///     cannot position itself over the page. Keep the list in step with ALLOWED_CSS_PROPERTIES in
///     Neptune.Web's sanitize-html.ts;
///   - `class` is kept only as `language-*` on <c>pre</c> and <c>code</c> (syntax highlighting in pasted code
///     blocks). Any other class is dropped: the app's stylesheets give some class names fixed positioning and
///     a high z-index, so an arbitrary class would undo the inline-CSS limit. The TinyMCE config sets no class
///     lists, so the editor writes no other classes;
///   - `target`, `rel` and `colwidth` are kept for the editor's links and tables, and a link with any
///     target gets rel="noopener noreferrer";
///   - `id`, `name` and `srcset` are removed: app styles target some ids, both id and name can shadow
///     document properties, and srcset is a URL list;
///   - `mailto:` and `tel:` links are allowed;
///   - `data:` URLs are refused everywhere EXCEPT a base64 raster image (png, jpeg, gif, webp) in an
///     <c>img</c>, because the rich-text editor embeds inserted images that way. SVG is excluded: it
///     can carry script. A data: URL in a link, a frame or a stylesheet is always removed.
///
/// One configured instance is shared: HtmlSanitizer is thread-safe once configured.
/// </summary>
public static class RichTextSanitizer
{
    private static readonly Regex InlineRasterImage = new(
        @"^\s*data:image/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=\s]+$",
        RegexOptions.IgnoreCase | RegexOptions.Compiled | RegexOptions.CultureInvariant);

    /// <summary>
    /// The inline CSS properties the TinyMCE editor writes: alignment, indentation, underline, table and image sizing and
    /// placement, table borders, table-cell padding and table-cell shading. Nothing that positions or layers content
    /// (position, top, z-index, ...). The sanitizer expands shorthands such as text-decoration and padding, so the longhands are listed.
    /// </summary>
    private static readonly string[] EditorCssProperties =
    [
        "text-align", "text-decoration", "text-decoration-line", "text-decoration-style",
        "text-decoration-color", "width", "min-width", "height", "padding", "padding-top", "padding-right", "padding-bottom",
        "padding-left", "margin-left", "margin-right", "float", "display",
        // Table borders and spacing. The sanitizer expands border shorthands into per-side longhands before
        // checking them, so those are listed too; otherwise every CSS border is dropped on save.
        "border-spacing", "border-top-width", "border-right-width", "border-bottom-width", "border-left-width",
        "border-top-style", "border-right-style", "border-bottom-style", "border-left-style",
        "border-top-color", "border-right-color", "border-bottom-color", "border-left-color",
        "vertical-align", "border-collapse", "border-width", "border-style", "border-color", "background-color"
    ];

    private static readonly Regex AllowedClass = new(
        @"^language-[a-z0-9_+-]+$", RegexOptions.IgnoreCase | RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private static readonly HtmlSanitizer Sanitizer = Create();

    /// <summary>
    /// Returns <paramref name="html"/> with anything that can run script removed. Null, empty and
    /// whitespace-only input is returned unchanged.
    /// </summary>
    public static string? Sanitize(string? html)
    {
        return string.IsNullOrWhiteSpace(html) ? html : Sanitizer.Sanitize(html);
    }

    private static HtmlSanitizer Create()
    {
        var sanitizer = new HtmlSanitizer();

        foreach (var tag in new[] { "form", "input", "button", "select", "option", "optgroup", "textarea", "label", "fieldset", "legend" })
        {
            sanitizer.AllowedTags.Remove(tag);
        }

        sanitizer.AllowedCssProperties.Clear();
        foreach (var property in EditorCssProperties)
        {
            sanitizer.AllowedCssProperties.Add(property);
        }

        foreach (var attribute in new[] { "class", "target", "rel", "colwidth" })
        {
            sanitizer.AllowedAttributes.Add(attribute);
        }

        // id and name: the app's global styles target some ids, and both can shadow document properties. srcset: a list of URLs, harder to police than src. The editor writes none.
        foreach (var attribute in new[] { "id", "name", "srcset" })
        {
            sanitizer.AllowedAttributes.Remove(attribute);
        }

        foreach (var scheme in new[] { "mailto", "tel", "data" })
        {
            sanitizer.AllowedSchemes.Add(scheme);
        }

        // "data" is allowed above only so this filter gets to decide: an inline raster image in an
        // <img> survives, every other data: URL is dropped.
        sanitizer.FilterUrl += (_, e) =>
        {
            if (IsDataUrl(e.OriginalUrl) && !IsInlineRasterImage(e.Tag?.TagName, e.OriginalUrl))
            {
                e.SanitizedUrl = null;
            }
        };

        sanitizer.PostProcessNode += (_, e) =>
        {
            if (e.Node is not AngleSharp.Dom.IElement element)
            {
                return;
            }

            var classes = element.GetAttribute("class");
            if (classes != null)
            {
                var kept = IsCodeElement(element.TagName)
                    ? classes.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).Where(c => AllowedClass.IsMatch(c)).ToArray()
                    : [];
                if (kept.Length > 0)
                {
                    element.SetAttribute("class", string.Join(' ', kept));
                }
                else
                {
                    element.RemoveAttribute("class");
                }
            }

            if (element.HasAttribute("target"))
            {
                element.SetAttribute("rel", "noopener noreferrer");
            }
        };

        return sanitizer;
    }

    /// <summary>The elements a <c>language-*</c> class may sit on: TinyMCE's codesample writes it on pre, other editors on code.</summary>
    private static bool IsCodeElement(string tagName)
    {
        return string.Equals(tagName, "PRE", StringComparison.OrdinalIgnoreCase)
               || string.Equals(tagName, "CODE", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsDataUrl(string? url)
    {
        return url != null && url.TrimStart().StartsWith("data:", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsInlineRasterImage(string? tagName, string? url)
    {
        return string.Equals(tagName, "IMG", StringComparison.OrdinalIgnoreCase)
               && url != null
               && InlineRasterImage.IsMatch(url);
    }
}
