import { Injectable } from "@angular/core";
import { HttpInterceptor, HttpRequest, HttpErrorResponse, HttpHandler, HttpEvent, HttpResponse, HttpContextToken } from "@angular/common/http";

import { Observable, EMPTY, throwError, of } from "rxjs";
import { catchError } from "rxjs/operators";
import { Router } from "@angular/router";
import { AlertService } from "../services/alert.service";
import { AlertContext } from "../models/enums/alert-context.enum";
import { Alert } from "../models/alert";

// NPT-734: set on a request whose caller shows 400 / mutation-403 messages itself (e.g. inside a modal),
// so the interceptor doesn't also push them as page alerts behind the modal, where they linger after it closes.
// NPT-1147: such a caller also gets a mutation's 404 back (the record was removed by someone else) and stays on its page.
// Usage: service.call(dto, "body", false, { context: new HttpContext().set(HANDLES_ERRORS_INLINE, true) })
export const HANDLES_ERRORS_INLINE = new HttpContextToken<boolean>(() => false);

// NPT-1164: set on a background request the user did not start (e.g. the version poll). A failure is passed
// straight back to the caller: no redirect and no alert, so a failed poll can't pull the user off their page.
// Usage: service.call("body", false, { context: new HttpContext().set(BACKGROUND_REQUEST, true) })
export const BACKGROUND_REQUEST = new HttpContextToken<boolean>(() => false);

@Injectable()
export class HttpErrorInterceptor implements HttpInterceptor {
    constructor(
        private router: Router,
        private alertService: AlertService
    ) {}
    intercept(request: HttpRequest<any>, next: HttpHandler): Observable<HttpEvent<any>> {
        return next.handle(request).pipe(
            catchError((error: HttpErrorResponse) => {
                if (request.context.get(BACKGROUND_REQUEST)) {
                    return throwError(() => error);
                }
                if (error.error instanceof Error) {
                    // A client-side or network error occurred. Handle it accordingly.
                    console.error("An error occurred:", error.error.message);
                } else {
                    // The backend returned an unsuccessful response code.
                    // The response body may contain clues as to what went wrong,
                    console.error(`Backend returned code ${error.status}, body was: ${error.error}`);

                    // If the backend indicates a missing refresh token, log which request triggered it.
                    try {
                        if (typeof error.error === "string" && error.error.indexOf("missing_refresh_token") !== -1) {
                            // eslint-disable-next-line no-console
                            console.error("[HttpErrorInterceptor] Request triggered missing_refresh_token", {
                                method: request.method,
                                url: request.urlWithParams,
                            });
                            // eslint-disable-next-line no-console
                            console.error("[HttpErrorInterceptor] Full HttpErrorResponse:", error);
                        }
                    } catch (e) {}

                    if (error instanceof HttpErrorResponse) {
                        const handlesErrorsInline = request.context.get(HANDLES_ERRORS_INLINE);
                        if (error.status == 400 && !handlesErrorsInline) {
                            if (!error.error) {
                                return throwError(() => error);
                            }

                            const formatValue = (val: unknown): string =>
                                Array.isArray(val) ? (val as string[]).join("<br/>") : String(val);

                            if (error.error.errors) {
                                for (const key of Object.keys(error.error.errors)) {
                                    this.alertService.pushAlert(new Alert(formatValue(error.error.errors[key]), AlertContext.Danger));
                                }
                            } else if (typeof error.error === "string") {
                                this.alertService.pushAlert(new Alert(error.error, AlertContext.Danger));
                            } else {
                                // Dictionary of messages — each value may be a string or a string[]
                                for (const key of Object.keys(error.error)) {
                                    this.alertService.pushAlert(new Alert(formatValue(error.error[key]), AlertContext.Danger));
                                }
                            }
                        }
                        if (error.status == 401) {
                            this.router.navigateByUrl("/unauthenticated", { replaceUrl: false }).then((x) => {
                                if (typeof error.error === "string") {
                                    this.alertService.pushAlert(new Alert(error.error, AlertContext.Danger));
                                }
                            });
                        }
                        if (error.status == 403) {
                            // NPT-1104: a 403 on a mutation (save/delete) should not eject the user from
                            // the page they are on — surface it inline like a validation failure instead.
                            // Page-level data denials (GETs) keep the hard redirect.
                            if (request.method !== "GET") {
                                if (handlesErrorsInline) {
                                    return throwError(() => error);
                                }
                                const message = typeof error.error === "string" && error.error ? error.error : "You are not authorized to perform this action.";
                                this.alertService.pushAlert(new Alert(message, AlertContext.Danger));
                            } else {
                                this.router.navigateByUrl("/subscription-insufficient", { replaceUrl: false }).then((x) => {
                                    if (typeof error.error === "string") {
                                        this.alertService.pushAlert(new Alert(error.error, AlertContext.Danger));
                                    }
                                });
                            }
                        }
                        if (error.status == 404) {
                            // Bare 404s from EntityNotFoundMiddleware have no response body, so
                            // error.error is null. Coerce to "" before .includes() so the
                            // user-create login-callback flow detection doesn't TypeError out
                            // and silently swallow the redirect to /not-found.
                            const body = typeof error.error === "string" ? error.error : "";
                            if (handlesErrorsInline && request.method !== "GET") {
                                // The caller says so on its own page; a redirect would take the user away from it (and from an open modal).
                                return throwError(() => error);
                            } else if (body.includes("User with GUID ")) {
                                // we want the login-callback to create the user to trigger so we just let it pass through and have authentication-service handle it
                                return throwError(() => error);
                            } else {
                                this.router.navigateByUrl("/not-found", { replaceUrl: false }).then((x) => {
                                    if (typeof error.error === "string") {
                                        this.alertService.pushAlert(new Alert(error.error, AlertContext.Danger));
                                    }
                                });
                            }
                        }
                    }
                }

                // If you want to return a new response:
                //return of(new HttpResponse({body: [{name: "Default value..."}]}));

                // If you want to return nothing:
                //return EMPTY;

                // Otherwise pass it on to the upper level and let them take care of it:
                return throwError(() => error);
            })
        );
    }
}
