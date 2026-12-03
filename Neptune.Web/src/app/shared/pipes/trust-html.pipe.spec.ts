import { SecurityContext } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { DomSanitizer, SafeHtml } from "@angular/platform-browser";
import { escapeHtml } from "src/app/shared/helpers/html-escape";
import { sanitizeHtml, trustResourceUrl } from "src/app/shared/helpers/sanitize-html";
import { beforeEach, describe, expect, it } from "vitest";

import { TrustHtmlPipe } from "./trust-html.pipe";

describe("TrustHtmlPipe", () => {
    let domSanitizer: DomSanitizer;
    let pipe: TrustHtmlPipe;

    // Unwraps the SafeHtml the pipe returns: sanitize() hands back a bypass value's string untouched.
    const render = (html: string | null | undefined): string => domSanitizer.sanitize(SecurityContext.HTML, pipe.transform(html) as SafeHtml) ?? "";

    beforeEach(() => {
        domSanitizer = TestBed.inject(DomSanitizer);
        pipe = new TrustHtmlPipe(domSanitizer);
    });

    it("drops dialog elements", () => {
        expect(render(`<dialog open style="width: 100vw; height: 100vh">x</dialog><p>ok</p>`)).not.toContain("dialog");
    });

    it("drops data attributes", () => {
        expect(render(`<a href="#" data-bs-dismiss="alert" data-bs-target="body">x</a>`)).not.toContain("data-bs");
    });

    it("keeps CSS table borders and spacing", () => {
        const result = render(`<table style="border: 1px solid rgb(0, 0, 0); border-spacing: 2px;"><tbody><tr><td>c</td></tr></tbody></table>`);

        expect(result).toContain("border-spacing: 2px");
        expect(result).toContain("solid");
    });

    it("strips script tags", () => {
        expect(render("<p>Hello</p><script>alert(1)</script>")).toBe("<p>Hello</p>");
    });

    it("strips event handlers", () => {
        const result = render(`<img src="https://example.com/x.png" onerror="alert(1)"><p onclick="alert(2)">Hi</p>`);

        expect(result).not.toContain("onerror");
        expect(result).not.toContain("onclick");
        expect(result).toContain(`src="https://example.com/x.png"`);
    });

    it("strips javascript: URLs", () => {
        expect(render(`<a href="javascript:alert(1)">click</a>`)).toBe("<a>click</a>");
    });

    it("strips iframes, forms and style blocks", () => {
        const result = render(`<iframe src="https://example.com"></iframe><form action="https://example.com"><input name="password"></form><style>body{display:none}</style><p>ok</p>`);

        expect(result).toBe("<p>ok</p>");
    });

    it("keeps only the inline CSS the editor writes", () => {
        const result = render(`<a href="https://example.com/" style="position: fixed; top: 0; left: 0; width: 100vw; z-index: 2147483647">x</a><p style="background-image: url(https://example.com/x.png)">y</p>`);

        expect(result).toBe(`<a href="https://example.com/" style="width: 100vw;">x</a><p>y</p>`);
    });

    it("drops classes other than language-* on pre and code", () => {
        const result = render(
            `<a class="spinner-container" href="https://example.com/">x</a><pre class="overlay language-sql"><code class="language-sql modal-backdrop">select 1</code></pre><p class="language-sql">y</p>`,
        );

        expect(result).toBe(`<a href="https://example.com/">x</a><pre class="language-sql"><code class="language-sql">select 1</code></pre><p>y</p>`);
    });

    it("adds rel=noopener to any targeted link", () => {
        expect(render(`<a href="https://example.com/" target="_BLANK" rel="opener">x</a>`)).toBe(`<a href="https://example.com/" target="_BLANK" rel="noopener noreferrer">x</a>`);
        expect(render(`<a href="https://example.com/" target="help">x</a>`)).toBe(`<a href="https://example.com/" target="help" rel="noopener noreferrer">x</a>`);
    });

    it("keeps only raster data: images", () => {
        expect(render(`<img src="data:image/svg+xml;base64,PHN2Zz4=" alt="a">`)).toBe(`<img alt="a">`);
        expect(render(`<video src="data:video/mp4;base64,AAAA"></video>`)).toBe(`<video></video>`);
        expect(render(`<img src="data:image/webp;base64,UklGRg==">`)).toBe(`<img src="data:image/webp;base64,UklGRg==">`);
    });

    it("keeps table-cell padding", () => {
        const html = `<table><tbody><tr><td style="padding: 8px;">padded</td></tr></tbody></table>`;

        expect(render(html)).toBe(html);
    });

    it("drops id, name and srcset", () => {
        const result = render(
            `<div id="dropdown-host"><a name="cookie" href="https://example.com/">x</a>` +
                `<img src="https://example.com/a.png" srcset="https://example.com/a.png 1x, data:image/svg+xml;base64,PHN2Zy8+ 2x" alt="a"></div>`
        );

        expect(result).toBe(`<div><a href="https://example.com/">x</a><img src="https://example.com/a.png" alt="a"></div>`);
    });

    it("keeps text attributes that start with data:", () => {
        expect(render(`<img src="https://example.com/chart.png" alt="Data: monthly rainfall" title="data: 2026">`)).toBe(
            `<img src="https://example.com/chart.png" alt="Data: monthly rainfall" title="data: 2026">`
        );
    });

    it("keeps the underline TinyMCE writes", () => {
        const html = `<p><span style="text-decoration: underline;">underlined</span></p>`;

        expect(render(html)).toBe(html);
    });

    it("keeps table-cell shading", () => {
        const html = `<table><tbody><tr><td style="background-color: rgb(236, 240, 241);">shaded</td></tr></tbody></table>`;

        expect(render(html)).toBe(html);
    });

    it("keeps rich-text formatting", () => {
        const html =
            `<h2>Title</h2>` +
            `<p style="text-align: center;"><strong>bold</strong> <em>italic</em> <s>strike</s></p>` +
            `<p style="padding-left: 40px;">indented</p>` +
            `<ul><li>one</li></ul>` +
            `<blockquote><p>quote</p></blockquote>` +
            `<pre class="language-csharp"><code>var x = 1;</code></pre>` +
            `<table style="width: 100%; border-collapse: collapse;" border="1"><tbody><tr><td style="width: 50%;" colspan="2">cell</td></tr></tbody></table>` +
            `<img style="margin-left: auto; margin-right: auto; display: block;" src="data:image/png;base64,iVBORw0KGgo=" alt="pasted">`;

        expect(render(html)).toBe(html);
    });

    it("keeps links and adds rel=noopener to target=_blank", () => {
        const result = render(`<a href="https://example.com/" target="_blank">site</a> <a href="mailto:help@example.com">mail</a>`);

        expect(result).toBe(`<a href="https://example.com/" target="_blank" rel="noopener noreferrer">site</a> <a href="mailto:help@example.com">mail</a>`);
    });

    it("keeps the markup the confirm modal is written with", () => {
        const message =
            `<p>You are about to delete <strong>${escapeHtml("Q&A <draft>")}</strong>.</p><p>Are you sure you wish to proceed?</p>` +
            `<p>Before this project can be shared:</p><ul><li>one</li></ul>Refresh?<br><br>This can take a little while to run.`;

        expect(render(message)).toBe(message);
    });

    it("keeps an escaped value in a confirm message as text", () => {
        // funding-sources.component.ts writes its message this way: the name stays text, the entities stay entities.
        const message = `Are you sure you want to delete funding source '<strong>${escapeHtml("<b>late</b> & <img src=x onerror=alert(1)>")}</strong>'?`;

        expect(render(message)).toBe(message);
    });

    it("renders null and undefined as empty", () => {
        expect(render(null)).toBe("");
        expect(render(undefined)).toBe("");
    });
});

describe("sanitizeHtml", () => {
    it("drops data: URLs outside images", () => {
        expect(sanitizeHtml(`<a href="data:text/html,<script>alert(1)</script>">x</a>`)).toBe("<a>x</a>");
    });
});

describe("trustResourceUrl", () => {
    let domSanitizer: DomSanitizer;

    // Unwraps the SafeResourceUrl: sanitize() hands back a bypass value's string untouched.
    const trusted = (url: string | null | undefined): string => domSanitizer.sanitize(SecurityContext.RESOURCE_URL, trustResourceUrl(domSanitizer, url)) ?? "";

    beforeEach(() => {
        domSanitizer = TestBed.inject(DomSanitizer);
    });

    it("keeps http(s) URLs and app-relative paths", () => {
        expect(trusted("https://www.youtube.com/embed/abc123")).toBe("https://www.youtube.com/embed/abc123");
        expect(trusted("http://example.com/video")).toBe("http://example.com/video");
        expect(trusted("/assets/video.mp4")).toBe("/assets/video.mp4");
    });

    it("replaces script, data: and protocol-relative URLs with about:blank", () => {
        expect(trusted("javascript:alert(1)")).toBe("about:blank");
        expect(trusted(" JaVaScRiPt:alert(1)")).toBe("about:blank");
        expect(trusted("data:text/html,<script>alert(1)</script>")).toBe("about:blank");
        expect(trusted("//example.com/x")).toBe("about:blank");
        expect(trusted("")).toBe("about:blank");
        expect(trusted(null)).toBe("about:blank");
    });
});
