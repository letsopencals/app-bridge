import type { SessionClaims, SessionLevel } from '@opencals/app-bridge/server';

/** Who opened the app in the dashboard, from a verified session token. */
export interface AppSession {
	/** The store the app was opened in. */
	storeId: string;
	/** The member who opened it. */
	userId: string;
	/** The member's level on this app: `personal`, `store` or `manage`. */
	level: SessionLevel;
	/** Pseudonymous login id, stable for one dashboard login and this app. */
	sid: string;
	/** When the session token expires (epoch seconds). The head script fetches fresh ones; don't keep sessions. */
	expiresAt: number;
	/** The verified claims as the token carried them. */
	claims: SessionClaims;
}
