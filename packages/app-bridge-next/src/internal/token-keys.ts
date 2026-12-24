import type { TokenKind } from '@opencals/app-bridge/server';
import type { AppSession } from '../session/types';

/** Keys start with the app, so apps sharing a table never read each other's tokens. */
export function recordKey(app: string, session: AppSession, kind: TokenKind): string {
	return kind === 'personal'
		? memberTokenKey(app, session.storeId, session.userId)
		: storeTokenKey(app, session.storeId);
}

/** Where a member's exchanged token is kept. */
export function memberTokenKey(app: string, storeId: string, userId: string): string {
	return `${memberTokenKeyPrefix(app, storeId)}${userId}`;
}

/** What every member token key of one store starts with, so erasing the store (`shop/redact`) finds them all. */
export function memberTokenKeyPrefix(app: string, storeId: string): string {
	return `${app}#member#${storeId}#`;
}

/** Where the store's exchanged token is kept. */
export function storeTokenKey(app: string, storeId: string): string {
	return `${app}#store#${storeId}`;
}
