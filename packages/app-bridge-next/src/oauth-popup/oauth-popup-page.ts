import { popupPage } from './popup-page';
import type { PopupFrameText, PopupPageText } from './types';

/**
 * A page in the popup's look, for an app's own answers inside the popup, such as when the app can't load what its
 * popup routes need. Like the popup's own pages, it is not cached; a 200 closes itself after a moment, and any other
 * status stays open with a Close button. `frame` gives the page's language and its Close button's words (default
 * English).
 */
export function oauthPopupPage(text: PopupPageText, status: number, frame?: PopupFrameText): Response {
	return popupPage(text, status, frame);
}
