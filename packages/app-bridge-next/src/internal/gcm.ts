import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { EnvelopeIntegrityError } from '../storage/envelope/errors';

const IV_LENGTH = 12;
const TAG_LENGTH = 16;

/** AES-256-GCM with additional authenticated data; the output is iv | tag | ciphertext. */
export function sealGcm(key: Uint8Array, plaintext: Uint8Array, aad: Uint8Array): Buffer {
	const iv = randomBytes(IV_LENGTH);
	const cipher = createCipheriv('aes-256-gcm', key, iv);
	cipher.setAAD(aad);
	const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);

	return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

/** Opens `sealGcm` output; any failure (bad tag, truncated value) is an `EnvelopeIntegrityError`. */
export function openGcm(key: Uint8Array, sealed: Buffer, aad: Uint8Array): Buffer {
	try {
		const iv = sealed.subarray(0, IV_LENGTH);
		const tag = sealed.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH);
		const ciphertext = sealed.subarray(IV_LENGTH + TAG_LENGTH);
		const decipher = createDecipheriv('aes-256-gcm', key, iv);
		decipher.setAAD(aad);
		decipher.setAuthTag(tag);

		return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
	} catch {
		throw new EnvelopeIntegrityError('The stored value failed authentication');
	}
}

/** The context in a stable order, so the same pairs always give the same bytes. */
export function contextBytes(context: Record<string, string>): Buffer {
	const sorted = Object.keys(context)
		.sort()
		.map((key) => [key, context[key]]);

	return Buffer.from(JSON.stringify(sorted), 'utf8');
}
