import type { AnyWebhookPayload, ComplianceTopic, WebhookPayload, WebhookTopic } from '@opencals/admin-sdk';

/** A Next.js route handler: `export const POST = opencals.webhooks(...)`. */
export type RouteHandler = (request: Request) => Promise<Response>;

/** What identifies a delivery, besides its payload. */
export interface WebhookDelivery {
	/**
	 * One per event and receiving connection, built from the signed body (event id and topic) and the connection:
	 * the same for every retry and for a replay of the same body, whatever its delivery headers say.
	 */
	deliveryId: string;
	/** The member's connection: from the signed body for `app/connection_revoked`, else from the delivery header. */
	connectionId: string | null;
	/** The member the delivery is for, from the delivery header, when it is for one member. */
	userId: string | null;
	/** The store, from the signed body only. */
	storeId: string | null;
}

/**
 * Handles one topic's verified, new deliveries. Throwing answers 500, so Opencals retries; delivery is at least
 * once, so a handler must be idempotent.
 */
export type TopicHandler<T extends WebhookTopic> = (
	payload: WebhookPayload<T>,
	delivery: WebhookDelivery,
) => Promise<void>;

/** Handlers by topic. A delivery of a topic without a handler is acknowledged and logged. */
export type WebhookHandlers = { [T in WebhookTopic]?: TopicHandler<T> };

/** One handler for every topic, for apps that route deliveries themselves. */
export type WebhookHandler = (payload: AnyWebhookPayload, delivery: WebhookDelivery) => Promise<void>;

/** A `shop/redact` or `customers/redact` payload. */
export type CompliancePayload = { [T in ComplianceTopic]: WebhookPayload<T> }[ComplianceTopic];

/**
 * Erases what the app keeps for the store (`shop/redact`) or customer (`customers/redact`). Throwing answers 500, so
 * Opencals retries; it must be idempotent.
 */
export type ComplianceHandler = (payload: CompliancePayload, delivery: WebhookDelivery) => Promise<void>;
