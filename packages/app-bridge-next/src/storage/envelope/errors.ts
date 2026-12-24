/**
 * A stored blob that can never decrypt: it isn't an envelope, has an unknown version, or fails authentication (a
 * damaged value, or one bound to another context or key). Retrying won't help.
 */
export class EnvelopeIntegrityError extends Error {
	override readonly name = 'EnvelopeIntegrityError';
}
