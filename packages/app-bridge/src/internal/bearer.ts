/** Anything with a case-insensitive `get`, such as `Headers`. */
export interface HeaderSource {
	get(name: string): string | null;
}

/**
 * The token of an `Authorization: Bearer` header: undefined without a Bearer header (none, or another scheme such
 * as Basic in front of a staging site), null when the Bearer header is malformed.
 */
export function bearerToken(headers: HeaderSource): string | null | undefined {
	const value = headers.get('authorization');
	if (value === null || !/^Bearer(\s|$)/i.test(value)) return undefined;
	const match = /^Bearer[ \t]+(\S+)[ \t]*$/i.exec(value);
	return match ? match[1] : null;
}
