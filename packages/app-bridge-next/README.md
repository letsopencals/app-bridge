# @opencals/app-bridge-next

The Next.js layer of an app embedded in the Opencals dashboard. You set up five small files once and configure
them; after that you only write pages, server actions and components. The package handles the frame headers, the
session token, Admin API tokens, webhooks and OAuth consent popups for you.

It is built on [`@opencals/app-bridge`](https://github.com/letsopencals/app-bridge/tree/main/packages/app-bridge#readme)
(the session token and the dashboard messages) and
[`@opencals/admin-sdk`](https://github.com/letsopencals/admin-sdk) (the Admin API client).

Next.js 16 (App Router), React 19, Node 20 or later. ESM only. MIT licensed.

## Install

```bash
npx create-next-app@latest my-app --ts --app --no-src-dir
cd my-app
npm install @opencals/app-bridge-next @opencals/app-bridge server-only
```

`@opencals/app-bridge` is a peer dependency: the app installs it itself, so there is exactly one copy.

You also need an app in your organization's developer settings in the Opencals dashboard. It gives you the client id
and secret. Set the app's URL there to where your app runs.

## Set up once

The first four files below and a page make a working app. Copy them and configure them. Each starts with the same comment line, so anyone reading the app can tell
them apart from the app's own code.

`opencals.server.ts`: the one config file.

```ts title="opencals.server.ts"
// Opencals platform wiring: configure, don't edit.
import 'server-only';
import { createOpencalsApp } from '@opencals/app-bridge-next';
import { memoryStorage } from '@opencals/app-bridge-next/storage/memory';

export const opencals = createOpencalsApp({
	appHandle: 'my-app',
	access: { personal: true },
	storage: memoryStorage({ key: 'my-app' }),
});
```

`proxy.ts`:

```ts title="proxy.ts"
// Opencals platform wiring: configure, don't edit.
import { opencals } from './opencals.server';

export const proxy = opencals.proxy;

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
```

`next.config.ts`:

```ts title="next.config.ts"
// Opencals platform wiring: configure, don't edit.
import { withOpencals } from '@opencals/app-bridge-next/config';

export default withOpencals({});
```

When you develop through a public tunnel, set `APP_BASE_URL` to the tunnel's address (`APP_BASE_URL=https://my-tunnel.example.com npm run dev`). `withOpencals` then lets the dashboard load the dev server's scripts through it. It isn't needed for `localhost` or in production.

`app/layout.tsx`:

```tsx title="app/layout.tsx"
// Opencals platform wiring: configure, don't edit.
import { OpencalsHead } from '@opencals/app-bridge-next/head';
import { OpencalsProvider } from '@opencals/app-bridge-next/react';
import type { ReactNode } from 'react';
import { opencals } from '../opencals.server';

export default function RootLayout({ children }: { children: ReactNode }) {
	return (
		<html lang="en">
			<head>
				<OpencalsHead app={opencals} />
			</head>
			<body>
				<OpencalsProvider>{children}</OpencalsProvider>
			</body>
		</html>
	);
}
```

`app/api/webhooks/route.ts` (only if the app subscribes to webhooks):

```ts
// Opencals platform wiring: configure, don't edit.
import { opencals } from '../../../opencals.server';
import { onAppointmentConfirmed } from '../../../lib/webhooks/appointment-confirmed';

export const POST = opencals.webhooks({ 'appointments/confirmed': onAppointmentConfirmed });
```

`app/api/compliance/route.ts` (the compliance URL):

```ts
// Opencals platform wiring: configure, don't edit.
import { opencals } from '../../../opencals.server';
import { eraseStore } from '../../../lib/webhooks/erase-store';

export const POST = opencals.compliance(eraseStore);
```

`i18n/request.ts` (only if the app is translated, with [next-intl](https://next-intl.dev); see
[Languages](#languages)):

```ts
// Opencals platform wiring: configure, don't edit.
import { getRequestConfig } from 'next-intl/server';
import { opencals } from '../opencals.server';

export default getRequestConfig(async ({ locale: asked }) => {
	const locale = asked ? opencals.locale.match(asked) : await opencals.locale();

	return { locale, messages: (await import(`../messages/${locale}.json`)).default, timeZone: 'UTC' };
});
```

Then set the environment (see [Configuration](#configuration)):

```bash
OPENCALS_API_URL=https://api.opencals.com
OPENCALS_DASHBOARD_URL=https://app.opencals.com
OPENCALS_CLIENT_ID=...
OPENCALS_CLIENT_SECRET=...
OPENCALS_TOKEN_KEY=...          # openssl rand -base64 32
OPENCALS_WEBHOOK_SECRET=...     # if the app has webhooks
```

Start the app and open it from the dashboard. Opened on its own it only says to open it from there.

## Your pages

A page reads the session and calls the Admin API:

`app/page.tsx`:

```tsx title="app/page.tsx"
import { OpencalsSessionRefresh } from '@opencals/app-bridge-next/react';
import { opencals } from '../opencals.server';

export default async function Home() {
	const auth = await opencals.authenticate.optional();

	if (!auth) {
		return <OpencalsSessionRefresh />;
	}

	const member = await auth.admin.member();

	if (!member.ok) {
		return <p>You don't have access to this app.</p>;
	}

	const { data: store } = await member.client.store.get();

	return <h1>{store.name}</h1>;
}
```

A server action checks the session and the input. `parse` is any function that returns the input or throws; zod's
`.parse` fits.

```ts
// actions/notes.ts
'use server';

import { z } from 'zod';
import { opencals } from '../opencals.server';

const input = z.object({ appointmentId: z.string(), note: z.string().max(500) });

export const saveNote = opencals.action(input.parse, async ({ session, admin }, { appointmentId, note }) => {
	const member = await admin.member();
	// ...
	return { ok: true as const };
});
```

A client component calls it through `useOpencalsAction`, which gets a fresh session token and calls once more when
the token expired in flight (outside the dashboard, where no fresh token comes, the call rejects):

```tsx
// components/note-form.tsx
'use client';

import { useOpencalsAction } from '@opencals/app-bridge-next/react';
import { saveNote } from '../actions/notes';

export function NoteForm({ appointmentId }: { appointmentId: string }) {
	const save = useOpencalsAction(saveNote);

	return (
		<form action={async (form) => void (await save({ appointmentId, note: String(form.get('note')) }))}>
			<textarea name="note" />
			<button type="submit">Save</button>
		</form>
	);
}
```

Webhook handlers live in your own code:

```ts
// lib/webhooks/appointment-confirmed.ts
import type { TopicHandler } from '@opencals/app-bridge-next';

export const onAppointmentConfirmed: TopicHandler<'appointments/confirmed'> = async (payload, delivery) => {
	// Delivery is at least once: make this idempotent.
};
```

`<OpencalsProvider>` keeps the dashboard and the app in step: the dashboard's back and forward buttons move the app's
router, each of the app's own route changes moves the dashboard's address bar (as a replace), and the `dark` class
on `<html>` follows the dashboard's colour scheme so `dark:` styles apply (`darkClass={false}` turns that off). Give
it `navMenu={[{ label: 'Rules', path: '/rules' }]}` for links under the app in the dashboard sidebar.

The dashboard UI hooks (`useToast`, `useTitleBar`, `useConfirm`, `useHostContext`, ...) come from
`@opencals/app-bridge/react` and work anywhere inside `<OpencalsProvider>`.

## Dashboard extensions

An extension is a small page of your app that the dashboard shows on one of its own pages, framed and bound to the
record the page shows. A **block** is a card in the page's sidebar; an **action** is an item under the app's name in
the page's More actions menu, and opens a dialog. You declare them on your app's page in the developer settings of
your organization, one entry each: a `handle`, a `target`, a `title` (the dashboard draws it, with your logo) and the
`path` of the page in your app. A saved declaration shows in every store with the app installed, on its next page
view, to members whose level opens the app and only when the app holds the record's view key (`appointments.view`,
`orders.view` or `customers.view`).

| Target                       | Where                                          |
| ---------------------------- | ---------------------------------------------- |
| `appointment.details.block`  | a card on the appointment page                 |
| `order.details.block`        | a card on the order page                       |
| `customer.details.block`     | a card on the customer page                    |
| `appointment.details.action` | More actions on the appointment page, a dialog |
| `order.details.action`       | More actions on the order page, a dialog       |
| `customer.details.action`    | More actions on the customer page, a dialog    |

The dashboard opens an extension with a session token minted for it: it carries the target and the record, and lives
60 seconds like any session token. Full pages and extensions never accept each other's tokens: `authenticate()`,
`authenticate.optional()` and `action()` refuse an extension token, and `authenticate.extension()` and
`action.extension()` refuse any token of another target, a full-page one included. The record id reaches your code
only from that token, as `extension.selected.id`; never read one from the query, the body or an action's input.
Admin API tokens are unchanged: they are exchanged and kept per store and member, never per record, so blocks on many
pages share them.

Keep the extension routes in a route group of their own, with this layout. The root layout's `<OpencalsProvider>`
sends no route changes and no `navMenu` in an extension frame, so they share it with the full pages:

```tsx
// app/(extensions)/layout.tsx
import { OpencalsExtensionLayout } from '@opencals/app-bridge-next/react';
import type { ReactNode } from 'react';

export default function ExtensionsLayout({ children }: { children: ReactNode }) {
	return <OpencalsExtensionLayout>{children}</OpencalsExtensionLayout>;
}
```

A block page:

```tsx
// app/(extensions)/extensions/appointment-note/page.tsx
import { ExtensionBlock, OpencalsOpenInApp } from '@opencals/app-bridge-next/react';
import { opencals } from '../../../../opencals.server';

export default async function AppointmentNoteBlock() {
	const auth = await opencals.authenticate.extension('appointment.details.block');

	if (!auth.ok) {
		return <OpencalsOpenInApp reason={auth.reason} />;
	}

	const note = await readNote(auth.session.storeId, auth.extension.selected.id);

	return (
		<ExtensionBlock hidden={!note} summary="No note for this booking">
			<p>{note}</p>
		</ExtensionBlock>
	);
}
```

Its server actions use `action.extension`, with the page's target:

```ts
// actions/appointment-note.ts
'use server';

export const saveAppointmentNote = opencals.action.extension(
	'appointment.details.block',
	parseNoteInput,
	async ({ session, extension }, { text }) => {
		await writeNote(session.storeId, extension.selected.id, text);
		return { ok: true as const };
	},
);
```

An action page is the same with an `.action` target. When it is done, it closes its dialog with
`useExtension()?.close({ refresh: true })`: the dashboard closes it, refreshes the page and reloads your blocks on it.

- **Size.** The dashboard sizes the frame to the element marked `data-opencals-extension`, which
  `OpencalsExtensionLayout`, `ExtensionBlock` and `OpencalsOpenInApp` set (the outermost one is measured). A block is
  48 to 300 px high, then "Show more" raises it to 600 px, past which it scrolls inside; a dialog is 120 px to 80% of
  the window high, 560 px wide (720 px with `size: 'large'` in the declaration). Use padding rather than margins on the
  outer element, and no viewport-height rules (`min-h-screen`, `h-dvh`), or the frame grows to its maximum. The
  card pads the frame 12 px; `ExtensionBlock` and `OpencalsOpenInApp` add 4 px, which lines the content up with the
  card's heading and leaves room for focus rings, so add no padding of your own around a block's content.
- **Hidden.** `<ExtensionBlock hidden>` (or `useExtensionHidden(hidden)`), for a record the block has nothing for:
  the dashboard shows nothing at all for the block, and the frame stays loaded, so it can show itself again.
  `summary` is still accepted and sent, for compatibility, but the dashboard no longer shows it.
- **What an extension can send.** `ready`, session tokens, sizes, toasts (shown as "<App>: message"), `open` in a new
  tab only, and `openApp(path)` to open the app's full page. Actions can also `close`. The title bar, sidebar links,
  navigation, redirects, confirm dialogs and the loading bar are full-page only and are dropped.
- **A refused token.** `<OpencalsOpenInApp />` shows a message and an "Open in app" button that opens the app's full
  page. It never refreshes for a refused token: the dashboard would mint the same kind, so it would only be refused
  again. A missing one is different: a frame reloaded on its own has lost its first load's token, so with
  `reason="missing"` the state asks the dashboard for a token once and loads the document again with it (`id_token`
  in the query, `ext=1` kept). Once per document; a refusal after that stays as it is.
  `<OpencalsSessionRefresh />` shows it too when a full page is opened in an extension frame.
- **Older dashboards** don't show extensions at all; the routes are never loaded, and full pages work as before.

## Languages

The dashboard opens the app in the member's language (`?locale=de` on the first load) and reloads it when the member
switches language. `opencals.locale()` answers that language in pages, server actions and route handlers alike, as one
of the `locales` you configured, or English for any other:

```ts
export const opencals = createOpencalsApp({
	appHandle: 'my-app',
	access: { personal: true },
	storage: memoryStorage({ key: 'my-app' }),
	locales: DASHBOARD_LOCALES, // or ['en', 'de'], the languages you have messages for
});
```

The language travels without a cookie (the app runs in a third-party frame): the proxy hands the first load's
`locale` to the page, and `<OpencalsHead>` writes a second script after the session-token one that adds an
`x-opencals-locale` header to the app's own requests (client navigations, server actions, route fetches); the proxy
hands that on in the same internal header. A reload of the frame alone carries neither, so the script keeps the language in the frame's
`sessionStorage` and loads such a page again with `?locale=` added. A value that isn't a language tag is dropped; one the app has no messages
for falls back to English.

Feed it to next-intl in `i18n/request.ts` (above) and wrap the app in next-intl's `NextIntlClientProvider` in the
root layout, with `<html lang={locale}>`. Format dates and times with next-intl's formatter, naming the store's time
zone in each call.

A page or route that answers in a language its request doesn't carry (a consent popup's pages, in the language its
flow started in) runs inside `opencals.locale.within(locale, fn)`. `createOAuthPopup` does that for you when given
`locale: opencals.locale` and `texts: (locale) => ...`.

## Reference

### Subpaths

| Import                                       | Runs in                 | Exports                                                                                                                                                                                    |
| -------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@opencals/app-bridge-next`                  | server                  | `createOpencalsApp`, `DASHBOARD_LOCALES`, `OpencalsConfigError`, `TokenExchangeRetryableError`, and every type below                                                                       |
| `@opencals/app-bridge-next/head`             | server components       | `OpencalsHead`                                                                                                                                                                             |
| `@opencals/app-bridge-next/react`            | client (`'use client'`) | `OpencalsProvider`, `OpencalsSessionRefresh`, `useOpencalsAction`, `useOAuthPopup`, `OpencalsExtensionLayout`, `ExtensionBlock`, `OpencalsOpenInApp`, `useExtension`, `useExtensionHidden` |
| `@opencals/app-bridge-next/proxy`            | `proxy.ts`              | `createOpencalsProxy` (what `opencals.proxy` is made with)                                                                                                                                 |
| `@opencals/app-bridge-next/oauth-popup`      | server                  | `createOAuthPopup`, `oauthPopupPage`                                                                                                                                                       |
| `@opencals/app-bridge-next/storage/memory`   | server                  | `memoryStorage`, `MemoryNonceStore`, `MemoryTokenRecordStore`, `MemoryOAuthStateStore`                                                                                                     |
| `@opencals/app-bridge-next/storage/envelope` | server                  | `EnvelopeCipher`, `LocalDataKeyProvider`, `EnvelopeIntegrityError`                                                                                                                         |
| `@opencals/app-bridge-next/webhooks`         | server                  | `webhookRoute`, `complianceRoute`: the webhook routes as plain `Request` to `Response` handlers, for a server without Next.js                                                              |
| `@opencals/app-bridge-next/config`           | `next.config.ts`        | `withOpencals`                                                                                                                                                                             |
| `@opencals/app-bridge-next/testing`          | tests                   | `sessionFromVerifiedClaims`, `createTestTokens`, `runAction`, `memberTokenKey`, `storeTokenKey`                                                                                            |

### Configuration

`createOpencalsApp(config)` reads nothing when it is called. Each setting is read and checked once, at its first
use, so importing `opencals.server.ts` never fails a build. A missing or invalid value throws an
`OpencalsConfigError` whose message (and `variable`) names what to set. A route handler that fails on one logs `<route>_failed` with
that `variable`, never a value.

| Option                          | Environment                                                   | Needed                                                                                                           |
| ------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `appHandle`                     |                                                               | always. Lower-case letters, digits and hyphens; namespaces token keys and the encryption context                 |
| `apiUrl`                        | `OPENCALS_API_URL`                                            | always. The issuer, JWKS (`/oauth/jwks`), token endpoint (`/oauth/token`) and Admin API base are derived from it |
| `dashboardUrl`                  | `OPENCALS_DASHBOARD_URL`                                      | always; in development your local dashboard's origin. A bare https origin (http only on localhost)               |
| `clientId`                      | `OPENCALS_CLIENT_ID`                                          | always: the audience of session tokens                                                                           |
| `clientSecret`                  | `OPENCALS_CLIENT_SECRET`                                      | for Admin API access                                                                                             |
| `cipher`                        | `OPENCALS_TOKEN_KEY`                                          | for Admin API access in production: 32 bytes, base64 or hex. Elsewhere a random key per server                   |
| `webhookSecrets`                | `OPENCALS_WEBHOOK_SECRET`, `OPENCALS_WEBHOOK_SECRET_PREVIOUS` | for `webhooks()` and `compliance()`                                                                              |
| `issuer`, `jwksUrl`, `tokenUrl` | `OPENCALS_ISSUER`, `OPENCALS_JWKS_URL`, `OPENCALS_TOKEN_URL`  | overrides only                                                                                                   |
| `access`                        |                                                               | `{ personal?, store? }`: which Admin API tokens the app uses                                                     |
| `storage`                       |                                                               | `{ tokens, nonces }`; `memoryStorage({ key })` for development                                                   |
| `locales`                       |                                                               | the languages the app has messages for (`DASHBOARD_LOCALES`, or a list); default English only                    |
| `log`                           |                                                               | `(level, message, fields)`; default one JSON line per event. Fields hold ids and codes, never tokens             |

`storage` and `cipher` also take a function, called once at first use, for storage whose settings (table names,
a key id) come from an environment that `next build` doesn't have. `clientSecret` and `webhookSecrets` also take a
function, sync or async, for secrets kept in a secrets manager. It runs at the secret's first use; its result is
kept for the life of the server, and a read that fails is tried again on the next use.

### `opencals.proxy`

Sets `Content-Security-Policy: frame-ancestors <dashboard>` and `Referrer-Policy: no-referrer` on every response.
On a GET with `id_token` in the query (the dashboard's first load of a page) it hands the token on to
`authenticate()` in an internal request header. It sets that header on every request, to an empty value when there
is no token, so a copy the request came with never reaches the page (a host such as OpenNext lays the proxy's
headers over the incoming ones and never deletes one). It leaves the URL alone (the head script removes the token from the address bar) and never verifies anything: Next
can't tell page loads from RSC requests there, so verification happens where data is read. Without
`OPENCALS_DASHBOARD_URL` nothing can be framed safely, so every request answers a plain-text 500 naming the
variable to set, and the error is logged as `proxy_failed` with that variable.

It hands the member's language on the same way, in another internal header set on every request: the first load's
`locale` query value, else the `x-opencals-locale` header the head script adds, when it is a language tag (empty
otherwise).

### `opencals.locale()`

The member's language for the current request, as one of `locales` (exact, then by base language: `de-AT` is `de`,
`nb` is `no`), else English. `opencals.locale.match(tag)` applies the same rule to a tag from elsewhere, and
`opencals.locale.within(tag, fn)` runs `fn` with `opencals.locale()` answering that tag. Inside `runAction` it answers
the test's `locale`.

### `opencals.authenticate()`, `authenticate.optional()` and `authenticate.extension(target)`

Read the request's session token (the `Authorization: Bearer` header the head script adds, else the token the
proxy handed on), verify it, and answer `{ session, admin }`. One verification per server render: a layout and
its page share it. `authenticate()` and `authenticate.optional()` refuse a token minted for an extension.

- `authenticate.optional()` answers `null` without a valid session. Pages use it and render
  `<OpencalsSessionRefresh />` for `null`: a reloaded page has no token in its URL, so the component asks the
  server again with `router.refresh()`, which carries a fresh token. Outside the dashboard it shows its children
  ("Open this app from your Opencals dashboard." by default).
- `authenticate()` is for route handlers: without a valid session it calls Next's `unauthorized()` (`withOpencals`
  turns on `experimental.authInterrupts`), and the route answers 401, which the head script retries once with a
  fresh token. Pages use `authenticate.optional()` instead: in a page `unauthorized()` renders `app/unauthorized.tsx`,
  which `router.refresh()` can't leave (Next resets that boundary only on a path change).
- `authenticate.optional({ source: 'bearer' })` reads the `Authorization: Bearer` header only. Use it for a route
  only the frame's script calls, such as the consent popup's status poll (`readSession` of `createOAuthPopup`).
- `authenticate.extension(target, options?)` is for extension pages: it answers
  `{ ok: true, session, admin, extension: { target, handle, selected: { id } } }` for a valid token minted for an
  extension of exactly `target`, else `{ ok: false, reason }`, for which the page renders
  `<OpencalsOpenInApp reason={auth.reason} />`. `reason` is `missing` when the request carried no session token,
  `refused` when it carried one that didn't verify or wasn't minted for `target`. It takes the same `source` option.

`session` holds `storeId`, `userId`, `level` (`personal`, `store` or `manage`), `sid`, `expiresAt` and the verified
`claims`. The raw token is never on it.

### `admin`

`admin.member()` and `admin.store()` answer `{ ok: true, client }` with an Admin SDK client, or a `NoAccess` result
(`{ ok: false, reason: 'no_access', error }`, where `error` is `invalid_grant`, `unauthorized_client` or
`level_too_low`). Nothing is exchanged until one is called. Tokens are exchanged once and kept, encrypted, in
`storage.tokens` until they expire; a call the Admin API answers 401 gets a fresh token and is sent once more.
Exchanges are rate limited: `TokenExchangeRetryableError` means Opencals asked the app to slow down.

`opencals.tokens` gives the same tokens outside a request (`getMemberToken`, `withMemberToken`, ...) and
`forgetStore(storeId)` for `shop/redact`.

### `opencals.action(parse, fn)`, `opencals.action(fn)` and `opencals.action.extension(target, parse?, fn)`

The action reads only the `Authorization: Bearer` header. `action` refuses a token minted for an extension;
`action.extension` refuses any token but one minted for an extension of `target`, and gives `fn` the record as
`extension.selected.id`, from the token. A missing or refused token answers
`{ ok: false, error: 'unauthorized' }` without parsing; input that `parse` throws on answers
`{ ok: false, error: 'invalid_input' }` without the parser's message. Otherwise it answers what `fn` returns. Errors
`fn` throws are not caught; Next hides their message from the client in production.

### `opencals.webhooks(handlers)` and `opencals.compliance(handler)`

`POST` route handlers. A body over 1 MB answers 413 unread. The signature over the raw body is checked first, with the current and previous secret; a
bad one answers 401 before the body is parsed or storage is touched. A delivery already handled answers 200 without
running the handler again; a handler that throws answers 500, and Opencals retries. Delivery is at least once (two
concurrent deliveries of one event can both run), so handlers must be idempotent. `webhooks` takes handlers by
topic or one function for every topic; a topic without a handler is acknowledged and logged.

### `createOAuthPopup` and `useOAuthPopup`

Consent with a third-party provider (Google, Zoom, ...) from inside the frame, in a popup. `createOAuthPopup({
provider, providerName, providerOrigin, appUrl, states, readSession, authorizeUrl, exchangeCode, onLinked, log })`
gives `start(session, subject)` for your server action and four route handlers:

| Route                                 | Handler        |
| ------------------------------------- | -------------- |
| `GET /<provider>/connect`             | `connect`      |
| `POST /api/<provider>/consent-start`  | `consentStart` |
| `GET` your provider's redirect URI    | `callback`     |
| `POST /api/<provider>/consent-status` | `status`       |

The frame opens the popup in the click, hands it a one-time secret in `window.name`, and polls `status`; the popup
goes on to the provider only with that secret, and the callback is accepted only from the browser it set a
`__Host-ocal_<provider>_flow` cookie in. `exchangeCode({ state, flow, code, error })` is yours: check the flow's
subject, exchange the code, keep the tokens, and answer `{ status: 'connected', page }` or
`{ status: 'failed', reason, page, httpStatus? }`. On the client, `useOAuthPopup({ start, statusPath, onConnected })`
answers `{ status, start, reopen }`. `oauthPopupPage(text, status, frame?)` answers a page in the popup's look, for
your own answers inside the popup (such as when the app can't load what its popup routes need); `frame` gives its
language and its Close button's words.

With `locale: opencals.locale`, `start` keeps the member's language with the flow (`flow.locale`, for `exchangeCode`'s
pages) and puts it on the connect link. `texts` may then be a function of that language, answering the popup's own
pages and Close button in it; a callback with an unknown state gets `null` and English.

### Storage

`AppStorage` is `{ tokens: TokenRecordStore, nonces: NonceStore }`; popups take an `OAuthStateStore`. Implement
these interfaces over your database for production; the memory stores lose everything on restart and aren't shared
between servers. Pass `memoryStorage` a `key` (the app's handle) in the app: Next loads `opencals.server.ts` once
per bundle, and the key makes every bundle of one server use the same storage. Without a key each call makes a new
one, as tests want. With `NODE_ENV=production` it logs one warning (`memory_storage_in_production`) per
server. Token records hold only ciphertext: the default cipher is AES-256-GCM envelopes under
`OPENCALS_TOKEN_KEY`, and `EnvelopeCipher` takes any `DataKeyProvider` (such as a KMS).

### `withOpencals(nextConfig, options?)`

Turns on `experimental.authInterrupts` and turns off incoming request logging (the first document's URL carries a
session token). When an `@opencals/*` package is linked from another folder instead of installed, it also widens the
Turbopack and tracing root to hold it and resolves React from the app.

### Testing

`@opencals/app-bridge-next/testing` helps test the app's own code without a dashboard:

- `sessionFromVerifiedClaims(claims, token)`: a session as if `token` had been verified with `claims`.
- `createTestTokens({ appHandle, records, exchange, now? })`: the token store `opencals.tokens` is made with, with
  the Opencals token endpoint replaced by `exchange` and the clock by `now`. Token stores over one `records` act as
  several servers of one app.
- `runAction(action, input, { session, locale? })`: calls an `opencals.action` as that session, outside Next (for an
  `action.extension`, give the session's claims an `ext: { tgt, h, rid }`). The
  action skips reading the request's token; the input is parsed as a client's would be, and `opencals.locale()`
  answers `locale` (default English).
- `memberTokenKey(appHandle, storeId, userId)` and `storeTokenKey(appHandle, storeId)`: where tokens are kept, to
  seed or inspect `storage.tokens`.

### Imports of `next/*`

The package imports `next/server.js`, `next/navigation.js` and `next/headers.js` by file name, so its entries also load
in plain Node (tests and scripts); `next` has no exports map. Next's bundlers treat both spellings as the same module.

## Versions

`@opencals/app-bridge` and `@opencals/app-bridge-next` are released together and always have the same version, so
install and update both at once. While the version is 0.x, a minor release (0.1 to 0.2) may change or remove an API,
and a patch release (0.1.0 to 0.1.1) may not. The [changelog](./CHANGELOG.md) says what changed and what to do.

The messages between an app and the dashboard have a version of their own, which package releases don't change. An
app built with an older release keeps working in a newer dashboard, and the other way round.

## Contributing

The source is in the [app-bridge repository](https://github.com/letsopencals/app-bridge), whose README explains how
to build and test it. Report a problem in its [issues](https://github.com/letsopencals/app-bridge/issues).
