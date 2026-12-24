import { memberTokenKey as recordKeyOfMember, storeTokenKey as recordKeyOfStore } from '../internal/token-keys';

/** Where the token store keeps a member's token: for tests that seed or inspect `storage.tokens`. */
export function memberTokenKey(appHandle: string, storeId: string, userId: string): string {
	return recordKeyOfMember(appHandle, storeId, userId);
}

/** Where the token store keeps a store's token: for tests that seed or inspect `storage.tokens`. */
export function storeTokenKey(appHandle: string, storeId: string): string {
	return recordKeyOfStore(appHandle, storeId);
}
