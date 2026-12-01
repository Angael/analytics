/** Error normalization, noise filtering and scrubbing shared by the client. Internal module. */
/** A normalized error, ready to send. */
export interface ErrorInfo {
    /** Error class name, e.g. `"TypeError"`. */
    type?: string;
    /** Error message (PII-scrubbed, max 1024 chars). */
    message: string;
    /** Stack trace (PII-scrubbed, max 16 KB). */
    stack?: string;
}
/** Turns anything that can be thrown or rejected into an {@link ErrorInfo}. */
export declare function normalizeError(e: unknown): ErrorInfo;
/** Whether the error is noise, or was thrown inside a browser extension (top stack frame). */
export declare function isNoise(e: ErrorInfo, ignore?: Array<string | RegExp>): boolean;
/** Removes the obvious PII and secrets that end up in error messages and URLs. */
export declare function scrub(s: string): string;
