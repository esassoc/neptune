using System;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Neptune.Common;

namespace Neptune.Tests;

/// <summary>
/// Pins the RichTextSanitizer configuration: what must be removed (script, event handlers, script URLs,
/// non-image data: URLs) and what the rich-text editor produces that must survive (formatting, code-block
/// classes, link targets, tables, inline raster images).
/// </summary>
[TestClass]
public class RichTextSanitizerTests
{
    [TestMethod]
    public void KeepsCssTableBorders()
    {
        var result = RichTextSanitizer.Sanitize(
            "<table style=\"border: 1px solid #000; border-spacing: 2px\"><tbody><tr>" +
            "<td style=\"border-width: 1px; border-style: dashed; border-color: red\">c</td></tr></tbody></table>");

        Assert.IsTrue(result.Contains("border-spacing"), result);
        Assert.IsTrue(result.Contains("solid"), result);
        Assert.IsTrue(result.Contains("dashed"), result);
    }

    [TestMethod]
    public void RemovesDialog()
    {
        var result = RichTextSanitizer.Sanitize("<dialog open style=\"width: 100vw; height: 100vh\">x</dialog><p>ok</p>");

        Assert.IsFalse(result.Contains("dialog"), result);
        Assert.IsTrue(result.Contains("<p>ok</p>"), result);
    }

    [TestMethod]
    public void RemovesScriptTags()
    {
        var result = RichTextSanitizer.Sanitize("<p>Hello</p><script>alert(1)</script>");

        Assert.AreEqual("<p>Hello</p>", result);
    }

    [TestMethod]
    public void RemovesEventHandlerAttributes()
    {
        var result = RichTextSanitizer.Sanitize("<img src=\"https://example.com/x.png\" onerror=\"alert(1)\"><p onclick=\"alert(2)\">Hi</p>");

        Assert.DoesNotContain("onerror", result);
        Assert.DoesNotContain("onclick", result);
        Assert.Contains("https://example.com/x.png", result);
        Assert.Contains("Hi", result);
    }

    [TestMethod]
    public void RemovesJavascriptUrls()
    {
        var result = RichTextSanitizer.Sanitize("<a href=\"javascript:alert(1)\">click</a>");

        Assert.DoesNotContain("javascript", result, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("click", result);
    }

    [TestMethod]
    public void RemovesIframesAndObjects()
    {
        var result = RichTextSanitizer.Sanitize("<iframe src=\"https://example.com\"></iframe><object data=\"x.swf\"></object><p>ok</p>");

        Assert.AreEqual("<p>ok</p>", result);
    }

    [TestMethod]
    public void RemovesFormControls()
    {
        var result = RichTextSanitizer.Sanitize(
            "<form action=\"https://example.com/collect\"><label>Password</label><input name=\"p\"><select><option>a</option></select><textarea></textarea><button>Sign in</button></form><p>ok</p>");

        Assert.AreEqual("<p>ok</p>", result);
    }

    [TestMethod]
    public void KeepsOnlyEditorCssProperties()
    {
        var result = RichTextSanitizer.Sanitize(
            "<p style=\"position: fixed; top: 0; z-index: 2147483647; text-align: center\">x</p><td style=\"min-width: 25px; background: red\">y</td>");

        Assert.DoesNotContain("position", result);
        Assert.DoesNotContain("z-index", result);
        Assert.DoesNotContain("background", result);
        Assert.Contains("text-align: center", result);
    }

    [TestMethod]
    public void KeepsTinyMceTableAndImageStyles()
    {
        const string html =
            "<p style=\"padding-left: 40px\">indented</p>" +
            "<table style=\"border-collapse: collapse; width: 100%\" border=\"1\"><tbody><tr><td style=\"width: 50%\">a</td></tr></tbody></table>" +
            "<img style=\"display: block; margin-left: auto; margin-right: auto\" src=\"https://example.com/x.png\">";

        var result = RichTextSanitizer.Sanitize(html);

        Assert.AreEqual(html, result);
    }

    [TestMethod]
    [DataRow("<a href=\"data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==\">x</a>")]
    [DataRow("<a href=\"data:image/png;base64,iVBORw0KGgo=\">x</a>")]
    [DataRow("<img src=\"data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+\">")]
    [DataRow("<img src=\"data:text/html,<script>alert(1)</script>\">")]
    public void RemovesDataUrlsThatAreNotInlineRasterImages(string html)
    {
        var result = RichTextSanitizer.Sanitize(html);

        Assert.DoesNotContain("data:", result, StringComparison.OrdinalIgnoreCase);
    }

    [TestMethod]
    public void KeepsInlineRasterImages()
    {
        const string src = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

        var result = RichTextSanitizer.Sanitize($"<img src=\"{src}\" alt=\"pixel\">");

        Assert.Contains(src, result);
    }

    [TestMethod]
    public void KeepsInlineRasterImagesLongerThanTheUriLimit()
    {
        // System.Uri refuses strings over 65,519 characters; the rich-text editor's pasted images are often larger.
        var src = "data:image/jpeg;base64," + new string('A', 70_000);

        var result = RichTextSanitizer.Sanitize($"<img src=\"{src}\">");

        Assert.Contains(src, result);
    }

    [TestMethod]
    public void KeepsEditorFormatting()
    {
        const string html =
            "<h2>Title</h2>" +
            "<p style=\"text-align: center\"><strong>bold</strong> <em>italic</em> <s>strike</s></p>" +
            "<ul><li>one</li></ul><ol><li>two</li></ol>" +
            "<blockquote><p>quote</p></blockquote>" +
            "<pre><code class=\"language-csharp\">var x = 1;</code></pre>" +
            "<table><tbody><tr><th colspan=\"2\">h</th></tr><tr><td>a</td><td>b</td></tr></tbody></table>";

        var result = RichTextSanitizer.Sanitize(html);

        Assert.AreEqual(html, result);
    }

    [TestMethod]
    public void KeepsLinksWithTargetAndMailto()
    {
        const string html =
            "<p><a href=\"https://example.com/\" target=\"_blank\" rel=\"noopener noreferrer\">site</a> " +
            "<a href=\"mailto:help@example.com\">mail</a></p>";

        var result = RichTextSanitizer.Sanitize(html);

        Assert.AreEqual(html, result);
    }

    [TestMethod]
    [DataRow("<a href=\"https://example.com/\" target=\"_BLANK\" rel=\"opener\">x</a>")]
    [DataRow("<a href=\"https://example.com/\" target=\"help\">x</a>")]
    public void AddsNoopenerToEveryTargetedLink(string html)
    {
        var result = RichTextSanitizer.Sanitize(html);

        Assert.Contains("rel=\"noopener noreferrer\"", result);
        Assert.DoesNotContain("\"opener\"", result);
    }

    [TestMethod]
    public void DropsClassesOtherThanCodeLanguage()
    {
        var result = RichTextSanitizer.Sanitize(
            "<a class=\"spinner-container\" href=\"https://example.com/\">Sign in</a>" +
            "<pre class=\"overlay language-sql\"><code class=\"language-sql modal-backdrop\">select 1</code></pre>" +
            "<p class=\"language-sql\">x</p>");

        Assert.AreEqual(
            "<a href=\"https://example.com/\">Sign in</a><pre class=\"language-sql\"><code class=\"language-sql\">select 1</code></pre><p>x</p>",
            result);
    }

    [TestMethod]
    public void KeepsTinyMceCodeSampleClass()
    {
        const string html = "<pre class=\"language-csharp\">var x = 1;</pre>";

        Assert.AreEqual(html, RichTextSanitizer.Sanitize(html));
    }

    [TestMethod]
    public void KeepsTinyMceUnderline()
    {
        var result = RichTextSanitizer.Sanitize("<p><span style=\"text-decoration: underline;\">text</span></p>");

        Assert.Contains("text-decoration", result);
        Assert.Contains("underline", result);
    }

    [TestMethod]
    public void KeepsTableCellShading()
    {
        const string html = "<table><tbody><tr><td style=\"background-color: rgba(236, 240, 241, 1)\">shaded</td></tr></tbody></table>";

        var result = RichTextSanitizer.Sanitize(html);

        Assert.Contains("background-color", result);
        Assert.Contains("shaded", result);
    }

    [TestMethod]
    public void KeepsTinyMceTableCellPadding()
    {
        const string html = "<table><tbody><tr><td style=\"padding: 8px\">padded</td></tr></tbody></table>";

        var result = RichTextSanitizer.Sanitize(html);

        Assert.AreEqual(html, result);
    }

    [TestMethod]
    public void DropsIdNameAndSrcset()
    {
        var result = RichTextSanitizer.Sanitize(
            "<div id=\"dropdown-host\"><a name=\"cookie\" href=\"https://example.com/\">x</a>" +
            "<img src=\"https://example.com/a.png\" srcset=\"https://example.com/a.png 1x, data:image/svg+xml;base64,PHN2Zy8+ 2x\" alt=\"a\"></div>");

        Assert.AreEqual("<div><a href=\"https://example.com/\">x</a><img src=\"https://example.com/a.png\" alt=\"a\"></div>", result);
    }

    [TestMethod]
    public void KeepsTextAttributesThatStartWithData()
    {
        var result = RichTextSanitizer.Sanitize("<img src=\"https://example.com/chart.png\" alt=\"Data: monthly rainfall\" title=\"data: 2026\">");

        Assert.Contains("alt=\"Data: monthly rainfall\"", result);
        Assert.Contains("title=\"data: 2026\"", result);
    }

    [TestMethod]
    [DataRow(null)]
    [DataRow("")]
    [DataRow("   ")]
    public void ReturnsBlankInputUnchanged(string html)
    {
        Assert.AreEqual(html, RichTextSanitizer.Sanitize(html));
    }

    [TestMethod]
    public void KeepsPlainTextReadable()
    {
        var result = RichTextSanitizer.Sanitize("My map won't load & I see an error");

        Assert.AreEqual("My map won't load &amp; I see an error", result);
    }
}
