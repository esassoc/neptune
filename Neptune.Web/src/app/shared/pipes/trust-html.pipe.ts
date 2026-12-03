import { Pipe, PipeTransform } from "@angular/core";
import { DomSanitizer, SafeHtml } from "@angular/platform-browser";
import { trustSanitizedHtml } from "src/app/shared/helpers/sanitize-html";

/**
 * Renders HTML with its formatting intact. The value goes through DOMPurify first (see
 * sanitize-html.ts), so script, event handlers and `javascript:` URLs never reach the DOM.
 */
@Pipe({
    name: "trustHtml",
})
export class TrustHtmlPipe implements PipeTransform {
    constructor(private sanitizer: DomSanitizer) {}

    transform(value: string | null | undefined): SafeHtml {
        return trustSanitizedHtml(this.sanitizer, value);
    }
}
