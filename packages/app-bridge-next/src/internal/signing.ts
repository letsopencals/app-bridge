import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Compares two strings in constant time for equal lengths; unequal lengths still hash both so timing reveals little. */
export function safeEqual(a: string, b: string): boolean {
	const left = Buffer.from(a, 'utf8');
	const right = Buffer.from(b, 'utf8');

	if (left.length !== right.length) {
		timingSafeEqual(left, left);
		return false;
	}

	return timingSafeEqual(left, right);
}

/** URL-safe random value: OAuth states, popup secrets, cookie values. */
export function randomToken(bytes = 32): string {
	return randomBytes(bytes).toString('base64url');
}

/** The key a value is stored under when the store must not hold the value itself (OAuth states). */
export function sha256Base64Url(value: string): string {
	return createHash('sha256').update(value).digest('base64url');
}
