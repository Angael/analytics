import type { ErrorInfo } from './errors';
import type { FeedbackOptions } from './index';
/** What the dialog hands back to the sender. */
export interface FeedbackSubmission {
    message: string;
    email?: string;
    screenshot?: Blob;
}
export interface ShowFeedbackOptions extends Omit<FeedbackOptions, 'error' | 'extra'> {
    /** Error to show (collapsed) as "technical details" in the dialog. */
    error?: ErrorInfo;
    /** Sends the report. Resolves `true` on success. */
    submit: (s: FeedbackSubmission) => Promise<boolean>;
}
/** Shows the dialog. Only one can be open at a time; a second call returns the first one's promise. */
export declare function showFeedback(o: ShowFeedbackOptions): Promise<boolean>;
/**
 * Screenshot of the visible viewport as a ≤720p (1280×720 box, either orientation) WebP, or JPEG where the
 * browser can't encode WebP (Safari). Password fields and `[data-minalytics-mask]` elements are blanked.
 */
export declare function capture(exclude?: Element): Promise<Blob>;
