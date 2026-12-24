import { parseWebhook, WebhookVerificationError, type AnyWebhookPayload } from '@opencals/admin-sdk';
import type { NonceStore } from '../storage/types';
import type { WebhookDelivery, WebhookHandler } from '../webhooks/types';
import { describeError } from './describe-error';
import { json } from './json';
import { MAX_WEBHOOK_BODY_BYTES, readLimitedBody } from './read-limited-body';

/** A handled delivery id is remembered this long; Opencals retries for about a day. */
const DEDUPE_TTL_SECONDS = 3 * 24 * 3600;

export interface ReceiveWebhookOptions {
	/** The app's signing secrets: the current one, plus the previous one while rotating. */
	secrets: readonly string[];
	nonces: NonceStore;
	dedupeTtlSeconds?: number;
	/** Does the work for a verified, new delivery. Throwing answers 500, so Opencals retries. */
	handle: WebhookHandler;
	log?: (message: string, fields: Record<string, unknown>) => void;
}

/**
 * Receives an Opencals webhook: refuses a body over 1 MB with 413, verifies the HMAC over the raw bytes with the SDK
 * (current or previous secret) before reading anything else, skips a delivery already handled, runs `handle`, and
 * remembers the delivery only once that succeeded, so a failure is retried by Opencals. Two concurrent deliveries of
 * one event may both run `handle`: delivery is at least once.
 */
export async function receiveWebhook(request: Request, options: ReceiveWebhookOptions): Promise<Response> {
	const rawBody = await readLimitedBody(request, MAX_WEBHOOK_BODY_BYTES);

	if (!rawBody) {
		return json(413, { error: 'payload_too_large' });
	}

	let payload: AnyWebhookPayload;

	try {
		payload = parseWebhook(rawBody, request.headers, options.secrets);
	} catch (error) {
		if (error instanceof WebhookVerificationError) {
			return json(401, { error: 'invalid_signature' });
		}

		throw error;
	}

	const delivery = readDelivery(request.headers, payload);
	const dedupeKey = `webhook#${delivery.deliveryId}`;

	if (await options.nonces.has(dedupeKey)) {
		return json(200, { ok: true, duplicate: true });
	}

	try {
		await options.handle(payload, delivery);
	} catch (error) {
		options.log?.('webhook_failed', {
			topic: payload.topic,
			deliveryId: delivery.deliveryId,
			...describeError(error),
		});
		return json(500, { error: 'temporarily_unavailable' });
	}

	await options.nonces.claim(dedupeKey, options.dedupeTtlSeconds ?? DEDUPE_TTL_SECONDS);

	return json(200, { ok: true });
}

/**
 * The delivery's identity. Only the body is signed, so the event id, topic and store come from it. One event goes to
 * every connected member, so the receiving connection is part of the id; for a member subscription it comes from the
 * header, which at worst makes a replayed body redo another member's work with that member's own access.
 */
function readDelivery(headers: Headers, payload: AnyWebhookPayload): WebhookDelivery {
	const connectionId = signedConnectionId(payload) ?? headers.get('x-opencals-connection-id');

	return {
		deliveryId: `${payload.id}:${payload.topic}:${connectionId ?? 'store'}`,
		connectionId,
		userId: headers.get('x-opencals-user-id'),
		storeId: payload.storeId ?? null,
	};
}

function signedConnectionId(payload: AnyWebhookPayload): string | null {
	if (payload.topic !== 'app/connection_revoked') {
		return null;
	}
	const data = payload.data as { connectionId?: unknown };
	return typeof data.connectionId === 'string' ? data.connectionId : null;
}
