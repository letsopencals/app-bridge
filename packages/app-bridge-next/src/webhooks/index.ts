/**
 * The webhook and compliance routes on their own, for an app whose server isn't Next.js: fetch-style handlers, the
 * same ones `opencals.webhooks()` and `opencals.compliance()` answer with.
 */
export { complianceRoute, webhookRoute, type WebhookRouteOptions } from '../internal/webhook-routes';
export type {
	ComplianceHandler,
	CompliancePayload,
	RouteHandler,
	TopicHandler,
	WebhookDelivery,
	WebhookHandler,
	WebhookHandlers,
} from './types';
