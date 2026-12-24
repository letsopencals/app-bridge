import type { TokenRecordStore } from '../storage/types';
import { memberTokenKeyPrefix, storeTokenKey } from './token-keys';

/**
 * Deletes every token the app keeps for the store, member and store tokens alike, and answers how many. Member
 * tokens go by key prefix: a member who opened the app keeps a record whatever else the app stores about them.
 */
export async function forgetStore(records: TokenRecordStore, appHandle: string, storeId: string): Promise<number> {
	const storeKey = storeTokenKey(appHandle, storeId);
	const [members, storeToken] = await Promise.all([
		records.deleteByPrefix(memberTokenKeyPrefix(appHandle, storeId)),
		records.get(storeKey),
	]);
	await records.delete(storeKey);

	return members + (storeToken ? 1 : 0);
}
