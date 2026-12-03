import { HttpErrorResponse } from "@angular/common/http";

// NPT-1135: Data Hub / Delineation uploads and downloads return 403 for a jurisdiction the caller isn't assigned to.
// The pickers only list the caller's jurisdictions, so this is reached only when an assignment changes mid-session.
export const JURISDICTION_FORBIDDEN_MESSAGE = "You aren't assigned to the selected jurisdiction. Refresh the page to see the jurisdictions you can use.";
export const STAGED_JURISDICTION_FORBIDDEN_MESSAGE = "The staged upload includes a jurisdiction you aren't assigned to. Discard it and upload again.";

export const UPLOAD_SERVER_ERROR_MESSAGE =
    "The server hit an error processing this upload. Some changes may have been saved, so check the records before uploading again, and contact support if it keeps happening.";
export const UPLOAD_FORBIDDEN_MESSAGE = "You don't have permission to do this upload.";
export const UPLOAD_FORMAT_ERROR_MESSAGE = "Upload failed. Check the file format and try again.";

// Message for a failed Data Hub / delineation upload: a 403 gets forbiddenMessage (pass JURISDICTION_FORBIDDEN_MESSAGE
// for uploads that check the jurisdiction, otherwise it's a generic permission message), a 5xx says the server failed
// (so the user isn't sent off to fix a file that has nothing wrong with it), and anything else (400, unreadable file)
// keeps the file-format hint.
export function uploadErrorMessage(error: unknown, forbiddenMessage: string = UPLOAD_FORBIDDEN_MESSAGE): string {
    if (error instanceof HttpErrorResponse) {
        if (error.status === 403) return forbiddenMessage;
        if (error.status >= 500) return UPLOAD_SERVER_ERROR_MESSAGE;
    }
    return UPLOAD_FORMAT_ERROR_MESSAGE;
}

export function jurisdictionErrorMessage(error: unknown, fallback: string, forbiddenMessage: string = JURISDICTION_FORBIDDEN_MESSAGE): string {
    return error instanceof HttpErrorResponse && error.status === 403 ? forbiddenMessage : fallback;
}
