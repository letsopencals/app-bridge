# @opencals/app-bridge

Connects an app embedded in the Opencals dashboard to the dashboard around it. The dashboard opens the app in a
frame with a short-lived session token. This package verifies that token on the app's server, attaches it to the
app's own requests, and passes messages (toasts, navigation, the title bar, confirm dialogs) between the app and
the dashboard.

It works with any framework. For a Next.js app, start with
[`@opencals/app-bridge-next`](https://github.com/letsopencals/app-bridge/tree/main/packages/app-bridge-next#readme),
which builds the whole setup on top of this package.

ESM only, Node 20 or later. MIT licensed.

## Install

```bash
npm install @opencals/app-bridge
```

`react` 18 or later is needed only for `@opencals/app-bridge/react`.

You also need an app in your organization's developer settings in the Opencals dashboard. It gives you the client id
the example below uses. Set the app's URL there to where your app runs.

## A minimal app

The example uses Next.js 16 with nothing but this package, to show the four things every embedded app does. Another
framework needs the same four in its own form. Start from a new project (`npx create-next-app@latest my-app --ts
--app --no-src-dir`) and add these files.

1. Let only the dashboard frame the app. `next.config.ts`:

```ts title="next.config.ts"
import { frameHeaders } from '@opencals/app-bridge/server';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
	// The first page's URL carries a session token, so requests must not be logged.
	logging: { incomingRequests: false },
	async headers() {
		const headers = frameHeaders(process.env.OPENCALS_DASHBOARD_URL!);

		return [{ source: '/:path*', headers: Object.entries(headers).map(([key, value]) => ({ key, value })) }];
	},
};

export default nextConfig;
```

2. Put the head script first in `<head>`, and wrap the app in the provider. `app/layout.tsx`:

```tsx title="app/layout.tsx"
import { AppBridgeProvider } from '@opencals/app-bridge/react';
import { bridgeHeadScript } from '@opencals/app-bridge/script';
import type { ReactNode } from 'react';

const headScript = bridgeHeadScript({ dashboardOrigin: process.env.OPENCALS_DASHBOARD_URL! });

export default function RootLayout({ children }: { children: ReactNode }) {
	return (
		// The provider writes the dashboard's theme onto <html>.
		<html lang="en" suppressHydrationWarning>
			<head>
				<script dangerouslySetInnerHTML={{ __html: headScript }} />
			</head>
			<body>
				<AppBridgeProvider>{children}</AppBridgeProvider>
			</body>
		</html>
	);
}
```

3. Verify the session token on every request. `app/page.tsx`:

```tsx title="app/page.tsx"
import { getSession } from '@opencals/app-bridge/server';
import { headers } from 'next/headers';
import { SaveButton } from './save-button';

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
	const session = await getSession({
		jwksUrl: process.env.OPENCALS_JWKS_URL!,
		issuer: process.env.OPENCALS_ISSUER!,
		audience: process.env.OPENCALS_CLIENT_ID!,
		headers: await headers(),
		searchParams: new URLSearchParams(await searchParams),
	});

	if (!session) {
		return <p>Open this app from your Opencals dashboard.</p>;
	}

	return (
		<main>
			<h1>Store {session.dest}</h1>
			<SaveButton />
		</main>
	);
}
```

4. Talk to the dashboard with the hooks. `app/save-button.tsx`:

```tsx title="app/save-button.tsx"
'use client';

import { useToast } from '@opencals/app-bridge/react';

export function SaveButton() {
	const toast = useToast();

	return <button onClick={() => toast('Saved', 'success')}>Save</button>;
}
```

Set the environment, then open the app from the dashboard. Setting `OPENCALS_DASHBOARD_URL` is needed for
`next build` too:

```bash
OPENCALS_DASHBOARD_URL=https://app.opencals.com
OPENCALS_ISSUER=https://api.opencals.com
OPENCALS_JWKS_URL=https://api.opencals.com/oauth/jwks
OPENCALS_CLIENT_ID=...
```

A reload of the frame has no token in its URL, so this page asks the member to open the app again. A real app has the
browser fetch the page's data once more, which carries a fresh token; `@opencals/app-bridge-next` does that for you.

## Subpaths

| Import | Runs in | Used by | What it gives you |
|---|---|---|---|
| `@opencals/app-bridge/script` | the app's server, inlined first in `<head>` | apps | `bridgeHeadScript({ dashboardOrigin })`: the frame runtime |
| `@opencals/app-bridge/react` | the app's browser code (`'use client'`) | apps | `<AppBridgeProvider>` and hooks |
| `@opencals/app-bridge/server` | the app's server (no React, no framework) | apps | `verifySessionToken`, `getSession`, `readSessionToken`, `exchangeToken`, `frameHeaders`, their errors |
| `@opencals/app-bridge/protocol` | both sides | apps and the dashboard | message types, `BRIDGE_SOURCE`, `BRIDGE_VERSION`, `isBridgeMessage`, `parseHostToApp`, extension targets |
| `@opencals/app-bridge/host` | the dashboard | the dashboard | `parseAppToHost`, `parseExtensionToHost`, `openAppPath`, `dashboardPathFromRedirect`, `normalisedPath` |

## Security model

- **Origins are checked on both sides.** The app posts only to `window.parent` at the dashboard origin from its
  own server config, and accepts only messages from that window and origin. The dashboard accepts a message only
  from the app's frame and origin, and replies only to that origin. The `host` query parameter is never trusted.
- **Session tokens are short-lived and stay out of URLs.** A token is a 60-second ES256 JWS bound to the app
  (`aud`) and the store (`dest`). The head script removes it from the address bar before any other script runs and
  keeps it in memory. It is sent only to the app's own origin, as `Authorization: Bearer`.
- **The server verifies every request.** Signature from the Opencals JWKS, issuer, audience, type, expiry and a
  lifetime of at most 300 seconds. Admin API calls use a separate token from `exchangeToken`, which needs the
  app's client secret, so a leaked session token alone can't call the API.
- **The dashboard validates what the app asks for.** `parseAppToHost` rebuilds each message from its declared
  fields only, and refuses unsafe paths and URLs, redirects outside the dashboard or into another app.

## Host side (the dashboard)

```ts
import { parseAppToHost } from '@opencals/app-bridge/host';
import { BRIDGE_SOURCE, BRIDGE_VERSION } from '@opencals/app-bridge/protocol';

window.addEventListener('message', (event) => {
	if (event.source !== frame.contentWindow || event.origin !== appOrigin) return;
	const message = parseAppToHost(event.data);
	if (!message) return;
	if (message.type === 'toast') showToast(message.payload!.message, message.payload!.kind);
});

frame.contentWindow?.postMessage({ source: BRIDGE_SOURCE, v: BRIDGE_VERSION, type: 'context', payload: context }, appOrigin);
```

## How a request is authenticated

1. The dashboard opens the app at `<app_url><path>?id_token=<token>&store=<id>&locale=<locale>&host=<origin>`.
   The token's claims are `iss`, `aud` (your client id), `sub` (user id), `dest` (store id), `lvl` (`personal`,
   `store` or `manage`), `sid`, `jti`, `iat`, `nbf` and `exp`; its `typ` header is `opencals-session+jwt`.
2. The head script removes `id_token` from the address bar and keeps the token in memory.
3. Every same-origin `fetch` (Next.js RSC navigations and server actions included) gets
   `Authorization: Bearer <token>`. Within 10 s of expiry the script first asks the dashboard for a new token.
   A same-origin 401 is retried once with a fresh token, unless the app set its own `Authorization` or the body
   is a stream that can't be sent twice.
4. The server verifies the token (`getSession` reads the Bearer header first, then `id_token` on the first document
   load).

The dashboard origin in the head script and in `frameHeaders` must be a bare https origin (http only for
`localhost`, `127.0.0.1` or `[::1]`), with or without a trailing slash. Hosts may hold only letters, digits, dots
and hyphens, so `*`, `;` or spaces are refused rather than written into `frame-ancestors`.

`frameHeaders` returns `Content-Security-Policy: frame-ancestors <origin>` and `Referrer-Policy: no-referrer`;
without the second, Chromium leaks `id_token` in the Referer of the first page's chunk requests.

Because the script sets `Authorization` on every same-origin fetch, an embedded app can't sit behind HTTP Basic
auth: the Bearer header replaces the browser's Basic credentials. Protect a staging site another way, such as an
IP allowlist.

## Server API

`verifySessionToken(token, options)` and `getSession(options)` throw a `TypeError` when `jwksUrl`, `issuer` or
`audience` is empty, so a missing setting fails loudly instead of accepting tokens minted for other apps. Keys are
fetched from the JWKS once per URL and cached; the backend rotates keys under new `kid`s.

`verifySessionToken` throws `SessionTokenError` with a `code`:

| code | Meaning |
|---|---|
| `missing` | No token |
| `invalid` | Not a compact JWS, not ES256, bad signature, unknown `kid`, `nbf` in the future, a lifetime over 300 s, or a claim missing or malformed |
| `expired` | `exp` passed by more than the tolerance (10 s) |
| `wrong_audience` | `aud` is not your client id |
| `wrong_issuer` | `iss` is not the configured issuer |
| `wrong_type` | `typ` is not `opencals-session+jwt` |

`getSession` returns `null` for a missing or refused token and throws only when the JWKS can't be fetched. A
malformed Bearer header gets `null`; an `Authorization` header with another scheme is ignored.
`readSessionToken(headers, searchParams)` returns the token `getSession` would verify, by the same rules, without
verifying it: use it to get the raw token for `exchangeToken` after `getSession` accepted the request.

**Calling the Admin API.** Exchange the request's session token for a member (`personal`) or store token, cache
it and reuse it; exchanges are rate limited, so never exchange per request.

```ts
import { exchangeToken } from '@opencals/app-bridge/server';

const { accessToken, expiresIn } = await exchangeToken({
	tokenUrl: process.env.OPENCALS_TOKEN_URL!, // <api>/oauth/token
	clientId: process.env.OPENCALS_CLIENT_ID!,
	clientSecret: process.env.OPENCALS_CLIENT_SECRET!,
	subjectToken, // readSessionToken(headers, searchParams): the raw token getSession verified
	kind: 'store',
});
```

`tokenUrl` must be https (http only on a loopback host), and a redirect fails the request, so the client secret is
never sent on to another URL. `expiresIn` is the lifetime in seconds, or `null` when the token doesn't expire:
reuse it until the Admin API answers 401. A refusal throws `TokenExchangeError` with the OAuth `error`
(`invalid_grant`, `slow_down`, ...) and the HTTP `status` (0 when there was no response); a response without
`access_token`, or with an `expires_in` that isn't a positive number, throws with `error: 'invalid_response'`.

## Browser API

`window.__opencalsBridge` (set by the head script, frozen, typed when you import `./react` or `./script`):

- `dashboardOrigin`: the only origin messages go to or are accepted from.
- `getToken()`: the current token, renewed from the dashboard within 10 s of expiry. Expiry is timed from receipt
  (`exp - iat`), so a member's clock being off doesn't matter.
- `refreshToken()`: a new token whatever the current one's expiry.
- `extension`: only in an extension frame (`ext=1`); `setHidden(hidden)` (see Extensions).
- `fetch(input, init)`: the patched `window.fetch`. A same-origin 401 is retried once with a fresh token, unless
  the app set its own `Authorization` or the body is a `ReadableStream`; strings, `FormData`, `URLSearchParams`,
  blobs and `Request` objects are replayed. The retry includes POSTs and server actions, so answer 401 only when
  the session token itself is refused, and use 403 or another status for anything else.

Hooks (inside `<AppBridgeProvider>`; outside the dashboard frame they do nothing):

| Hook | Use |
|---|---|
| `useHostContext()` | `{ storeId, locale, timezone, currency, theme, dashboardOrigin, colorScheme?, extension? }`, or `null` until it arrives |
| `useToast()` | `toast('Saved', 'success')` |
| `useNavigate()` | `navigate('/rules/3', { replace })` tells the dashboard your path, so its URL and history follow |
| `useTitleBar(bar, onAction)` | Title, breadcrumbs, primary and secondary actions; `onAction(id)` on clicks. Cleared on unmount or when `bar` is `null` |
| `useNavMenu(items)` | Links under your app in the dashboard sidebar (`{ label, path }`, paths within your app) |
| `useConfirm()` | `await confirm({ title, message, confirmLabel?, destructive? })` gives a `boolean`: `false` if the component unmounts first or no answer comes within 5 minutes, and the dashboard dialog closes |
| `useAppBridge()` | `redirect('opencals://admin/appointments/<id>')`, `open(url, '_blank' \| '_top')`, `setLoading(on)` |
| `useExtension()` | In an extension frame: `{ target, handle, resourceId, close(options?), openApp(path?) }`; `null` elsewhere (see Extensions) |
| `useExtensionHidden(hidden)` | Removes a block from the page while `hidden` is true; its frame stays loaded |

The provider writes the host's theme tokens as CSS variables on `<html>` (turn it off with
`applyHostTheme={false}`). A new theme removes the variables the previous one set, and unmounting the provider
removes them all. It also sets `color-scheme` on `<html>` to the dashboard's: a browser paints a frame whose colour
scheme differs from the page around it on an opaque canvas. The frame itself is transparent, so an app shows the
dashboard's canvas unless it paints a background of its own.

## What the host accepts

`parseAppToHost` drops anything else:

- `navigate`, breadcrumb and nav-menu paths: absolute, normalised paths only; no `//`, backslashes, `.`/`..` or
  encoded slashes.
- `open`: absolute `http(s)` URLs without credentials.
- `redirect`: `opencals://admin/<dashboard path>` only, never under `/api/` (the dashboard's route handlers,
  sign-out among them), `/oauth/` (consent), `/auth/`, `/invite` or `/organizations/invite` (pages that accept or
  link something with one click). Neither `redirect` nor `nav-menu` can point under `/apps/`, so an app can't open
  another app. These checks ignore case and percent-encoding.
- `session-token` and `confirm` need an `id`; the reply carries the same `id`.
- `confirm-cancel` (with the `id` of an open `confirm`) closes the dashboard's dialog without an answer.
  `useConfirm` sends it when it gives up: on timeout or when the asking component unmounts.
- `title-bar` without a payload clears the title bar.

## Extensions

An extension is a small page of the app that the dashboard shows on one of its own pages: a **block** on an
appointment, order or customer page, or an **action** in that page's More actions menu, which opens in a dialog.
The app declares each one (`handle`, `target`, `title`, `path`) on its org app page. The dashboard opens the
declared path in a frame of its own, with the usual query plus `ext=1`, and with a session token bound to the record.

| Target | Kind |
|---|---|
| `appointment.details.block`, `order.details.block`, `customer.details.block` | block |
| `appointment.details.action`, `order.details.action`, `customer.details.action` | action |

**Which record.** The token carries `ext: { tgt, h, rid }`. `verifySessionToken` returns it as `ext`, and
`getSession` also returns it as `session.extension: { target, handle, resourceId }`. Trust only that: the browser's
`context.extension` is there for display and links. A malformed `ext` refuses the token, and a full-page token has
neither field.

**Sizing.** With `ext=1` in the first load's URL, the head script does three things (later documents in the same
frame, after a form post, a redirect or a plain link, keep extension mode without `ext`; the head script marks the
frame's `window.name`):

- It makes `html` and `body` size to their content (`height:auto`, `min-height:0`, `body{display:flow-root}`).
- It measures down to the bottom of the element marked `data-opencals-extension` (anything above it and the body's
  bottom padding and margin count), or the body with its margins when there is none, and
  sends `resize { height }` once per animation frame. Because it measures the content and not `scrollHeight`, the
  frame shrinks as well as grows. It moves no element, so React's hydration of `<body>` is untouched.
- It keeps `html{overflow:hidden}` until the dashboard sends `extension-state { clamped: true }`. Content past the
  card's maximum height then scrolls inside the frame.

**Esc.** In an action's frame, Esc closes the dialog (a `close` without refresh), as it does outside the frame.
An Esc the app already handled (`event.preventDefault()`, as Radix popovers do), one that ends an IME
composition, or one pressed while the app has its own modal open (a `showModal()` dialog, or focus inside an
`aria-modal="true"` element) is left alone.

The head script is the only sender of `resize`, and every report carries the whole state:
`{ height, hidden?, summary? }`, where a missing `hidden` means shown. A block with nothing to show (no meeting for
this booking, say) should hide: call `useExtensionHidden(true)`, or without React
`window.__opencalsBridge.extension.setHidden(true)`. The dashboard then shows nothing of the block, not even its
heading, and it takes no space on the page. The frame stays loaded, so `useExtensionHidden(false)` shows the block
again. `summary` (the optional second argument) is kept for compatibility; the dashboard doesn't show it.

**React.** `useExtension()` returns `{ target, handle, resourceId, close(options?), openApp(path?) }`, or `null`
on a full page and until the context arrives.

- `close()` closes an action's dialog. `close({ refresh: true })` also refreshes the page's data and the app's
  blocks on it.
- `openApp('/meetings/42')` opens the app's full page at `/apps/<handle>/meetings/42`. With no path it opens the
  app's home.

**What an extension may send.** `parseExtensionToHost(message, kind)` accepts these from a block: `ready`,
`session-token`, `resize`, `toast`, `open` and `open-app`. An action may also send `close`. Everything else is
dropped: `title-bar`, `nav-menu`, `navigate`, `redirect`, `confirm`, `confirm-cancel` and `loading`. The parser
also applies these rules:

- `resize`: a negative or non-finite height drops the message, and the host clamps the rest. `hidden` is kept only
  when `true`. Control characters are removed from `summary` (which the dashboard doesn't show), and it is cut to
  60 characters.
- `close`: only a boolean `refresh` is kept, and no payload is fine.
- `open`: only `_blank`, so an extension can't navigate the dashboard's tab.
- `open-app`: the path must pass `normalisedPath`, or the message is dropped. `openAppPath(appHandle, path)` gives
  the dashboard path, which never leaves `/apps/<handle>`.

**Version skew.** The envelope stays `v: 1`. An older dashboard drops `resize`, `close` and `open-app` as unknown
types, and an older app drops `extension-state` and `context.extension`.

## Versions

`@opencals/app-bridge` and `@opencals/app-bridge-next` are released together and always have the same version, so
install and update both at once. While the version is 0.x, a minor release (0.1 to 0.2) may change or remove an API,
and a patch release (0.1.0 to 0.1.1) may not. The [changelog](./CHANGELOG.md) says what changed and what to do.

The messages between an app and the dashboard have a version of their own, which package releases don't change. An
app built with an older release keeps working in a newer dashboard, and the other way round.

## Contributing

The source is in the [app-bridge repository](https://github.com/letsopencals/app-bridge), whose README explains how
to build and test it. Report a problem in its [issues](https://github.com/letsopencals/app-bridge/issues).
