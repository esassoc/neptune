import { Pipe, PipeTransform } from "@angular/core";
import { DomSanitizer, SafeResourceUrl } from "@angular/platform-browser";
import { trustResourceUrl } from "src/app/shared/helpers/sanitize-html";

/** Trusts a URL for an iframe `[src]` only if it is http(s) or app-relative; anything else renders about:blank. */
@Pipe({
    name: "safeResourceUrl",
})
export class SafeResourceUrlPipe implements PipeTransform {
    constructor(private sanitizer: DomSanitizer) {}

    transform(value: string | null): SafeResourceUrl {
        return trustResourceUrl(this.sanitizer, value);
    }
}
