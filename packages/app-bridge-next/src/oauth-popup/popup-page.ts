import type { PopupFrameText, PopupPageText } from './types';

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function escapeHtml(value: string): string {
	return value.replace(/[&<>"']/g, (character) => ESCAPES[character] ?? character);
}

/** A single-quoted JavaScript string literal that is safe inside an inline `<script>`. */
function jsString(value: string): string {
	const body = JSON.stringify(value).slice(1, -1).replace(/'/g, "\\'").replace(/</g, '\\u003c');

	return `'${body}'`;
}

/** How long the success page stays up before it closes itself. */
const SUCCESS_CLOSE_MS = 800;
/** The page's own words, in English, for a page given no others. */
export const ENGLISH_FRAME: Required<PopupFrameText> = {
	lang: 'en',
	close: 'Close',
	backToApp: 'Then go back to Opencals to try again.',
};

/**
 * The small page the popup ends on; the frame learns the outcome by polling, never through `window.opener`, which a
 * provider's cross-origin opener policy cuts. A 200 (connected) closes itself after a moment. Any other status stays
 * open, so the member can read why, with a focused Close button. Not cached, and the URL it answers (the provider's
 * code) is never sent on as a Referer (the proxy sets `Referrer-Policy: no-referrer`).
 */
export function popupPage(text: PopupPageText, status: number, frameText: PopupFrameText = {}): Response {
	const frame = { ...ENGLISH_FRAME, ...frameText };

	if (status === 200) {
		return page(text, status, frame.lang, `setTimeout(function(){window.close()},${SUCCESS_CLOSE_MS})`);
	}

	const closeButton = `<button type="button" id="close">${escapeHtml(frame.close)}</button><p class="hint">${escapeHtml(frame.backToApp)}</p>`;
	const script = `(function () {
var button = document.getElementById('close');
button.addEventListener('click', function () { window.close(); });
button.focus();
})();`;

	return page(text, status, frame.lang, script, closeButton);
}

/** Where the popup's first page sends the secret, and which provider URLs it may go on to. */
export interface HandoffTarget {
	consentStartPath: string;
	providerOrigin: string;
}

/**
 * The popup's first page: takes the one-time secret the frame wrote into `window.name`, clears it at once (so nothing
 * later in this window can read it), and exchanges it with `state` for the provider's consent URL. Without a secret,
 * or when the server refuses, it shows `expired` and goes nowhere.
 */
export function consentHandoffPage(
	handoff: PopupPageText,
	expired: PopupPageText,
	target: HandoffTarget,
	lang = ENGLISH_FRAME.lang,
): Response {
	const script = `(function () {
var secret = window.name; window.name = '';
var state = new URLSearchParams(location.search).get('state') || '';
function refused() {
document.querySelector('h1').textContent = ${jsString(expired.title)};
document.querySelector('p').textContent = ${jsString(expired.message)};
}
if (!secret) { refused(); return; }
fetch(${jsString(target.consentStartPath)}, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ state: state, secret: secret }) })
.then(function (response) { return response.ok ? response.json() : null; })
.then(function (body) {
if (body && typeof body.url === 'string' && body.url.indexOf(${jsString(`${target.providerOrigin}/`)}) === 0) { location.replace(body.url); } else { refused(); }
})
.catch(refused);
})();`;

	return page(handoff, 200, lang, script);
}

const STYLES = [
	':root{color-scheme:light dark}',
	'body{font-family:system-ui,-apple-system,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#fafafa;color:#18181b}',
	'main{max-width:360px;padding:24px;text-align:center}',
	'h1{font-size:18px;margin:0 0 8px}',
	'p{font-size:14px;color:#52525b;margin:0}',
	'button{margin-top:16px;padding:8px 16px;font:inherit;font-size:14px;border:1px solid #d4d4d8;border-radius:6px;background:#fff;color:#18181b;cursor:pointer}',
	'.hint{margin-top:12px;font-size:13px}',
	'@media (prefers-color-scheme:dark){body{background:#09090b;color:#fafafa}p{color:#a1a1aa}button{background:#18181b;border-color:#3f3f46;color:#fafafa}}',
].join('');

/**
 * The popup's page shell. It follows the system's light or dark scheme (`color-scheme` is declared before the styles,
 * so a dark browser never paints a white page first). `lang` is the page's language tag, `actions` trusted markup
 * placed under the message.
 */
function page(text: PopupPageText, status: number, lang: string, script: string, actions = ''): Response {
	const html = `<!doctype html>
<html lang="${escapeHtml(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(text.title)}</title>
<style>${STYLES}</style>
</head>
<body>
<main><h1>${escapeHtml(text.title)}</h1><p>${escapeHtml(text.message)}</p>${actions}</main>
<script>${script}</script>
</body>
</html>`;

	return new Response(html, {
		status,
		headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
	});
}
