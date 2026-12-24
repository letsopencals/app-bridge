import type { AppSession } from '../session/types';

/** What a test gave the code running now: the session, and the member's language when the test named one. */
export interface GivenRequest {
	session: AppSession;
	locale?: string;
}

/** Reads what a test gave the code running now. */
export type GivenRequestReader = () => GivenRequest | undefined;

/** Set only by the testing entry, when a test imports it; null in an app, so a request checks no more than this. */
let readGivenRequest: GivenRequestReader | null = null;

/** Lets `runAction` (in `./testing`) hand an action its session. Called once, when the testing entry loads. */
export function installGivenRequestReader(read: GivenRequestReader): void {
	readGivenRequest = read;
}

/** What a test gave the code running now; always undefined outside tests. */
export function givenRequest(): GivenRequest | undefined {
	return readGivenRequest?.();
}
