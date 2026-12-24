import { COMPLIANCE_TOPICS, type AnyWebhookPayload } from '@opencals/admin-sdk';
import type { OpencalsLogger } from '../app/types';
import type { NonceStore } from '../storage/types';
import type {
	ComplianceHandler,
	CompliancePayload,
	RouteHandler,
	WebhookDelivery,
	WebhookHandler,
	WebhookHandlers,
} from '../webhooks/types';
import { guardedRoute } from './guarded-route';
import { receiveWebhook } from './receive-webhook';

export interface WebhookRouteOptions {
	secrets: () => Promise<readonly string[]>;
	/** Read on each delivery, so storage built at first use is built by the first delivery. */
	nonces: () => NonceStore;
	log: OpencalsLogger;
}

/**
 * `POST` handler for Opencals webhooks. The signature is checked on the raw body before anything else: a bad one
 * answers 401 without parsing the body or touching storage. A delivery already handled answers 200 without running
 * the handler again.
 */
export function webhookRoute(handlers: WebhookHandlers | WebhookHandler, options: WebhookRouteOptions): RouteHandler {
	const handle = typeof handlers === 'function' ? handlers : byTopic(handlers, options.log);

	return guardedRoute('webhook', options.log, (request) => receive(request, handle, options));
}

/**
 * `POST` handler for the compliance URL (`shop/redact`, `customers/redact`). Signed and de-duplicated like webhooks;
 * another topic sent here is acknowledged without calling the handler.
 */
export function complianceRoute(handler: ComplianceHandler, options: WebhookRouteOptions): RouteHandler {
	const handle: WebhookHandler = async (payload, delivery) => {
		if (!isCompliancePayload(payload)) {
			options.log('error', 'compliance_unexpected_topic', { topic: payload.topic });
			return;
		}

		await handler(payload, delivery);
	};

	return guardedRoute('compliance', options.log, (request) => receive(request, handle, options));
}

async function receive(request: Request, handle: WebhookHandler, options: WebhookRouteOptions): Promise<Response> {
	return receiveWebhook(request, {
		secrets: await options.secrets(),
		nonces: options.nonces(),
		handle,
		log: (message, fields) => options.log('error', message, fields),
	});
}

function byTopic(handlers: WebhookHandlers, log: OpencalsLogger): WebhookHandler {
	return async (payload: AnyWebhookPayload, delivery: WebhookDelivery) => {
		const handler = handlers[payload.topic] as WebhookHandler | undefined;

		if (!handler) {
			log('warn', 'webhook_unhandled_topic', { topic: payload.topic });
			return;
		}

		await handler(payload, delivery);
	};
}

function isCompliancePayload(payload: { topic: string }): payload is CompliancePayload {
	return (COMPLIANCE_TOPICS as readonly string[]).includes(payload.topic);
}
