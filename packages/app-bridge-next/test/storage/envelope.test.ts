import { describe, expect, it } from 'vitest';
import { EnvelopeCipher, EnvelopeIntegrityError, LocalDataKeyProvider } from '../../src/storage/envelope';

const context = { app: 'test-app', store: 'store-1', field: 'opencals-store-token' };

describe('envelope encryption with a local key', () => {
	it('round-trips a token, and the same key in another process reads it', async () => {
		const key = Buffer.alloc(32, 3);
		const blob = await new EnvelopeCipher(new LocalDataKeyProvider(key)).encrypt('oca_secret', context);

		expect(blob).not.toContain('oca_secret');
		expect(await new EnvelopeCipher(new LocalDataKeyProvider(key)).decrypt(blob, context)).toBe('oca_secret');
	});

	it('refuses another context, another key and a damaged blob as an integrity error', async () => {
		const cipher = new EnvelopeCipher(new LocalDataKeyProvider(Buffer.alloc(32, 3)));
		const blob = await cipher.encrypt('oca_secret', context);

		await expect(cipher.decrypt(blob, { ...context, store: 'store-2' })).rejects.toBeInstanceOf(
			EnvelopeIntegrityError,
		);
		await expect(new EnvelopeCipher(new LocalDataKeyProvider()).decrypt(blob, context)).rejects.toBeInstanceOf(
			EnvelopeIntegrityError,
		);
		await expect(cipher.decrypt('{"v":2}', context)).rejects.toBeInstanceOf(EnvelopeIntegrityError);
	});

	it('refuses a master key that is not 32 bytes', () => {
		expect(() => new LocalDataKeyProvider(Buffer.alloc(16))).toThrow(TypeError);
	});
});
