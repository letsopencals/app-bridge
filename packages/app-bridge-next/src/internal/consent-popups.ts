const POPUP_FEATURES = 'popup,width=520,height=680';

export type OpenWindow = (url: string, target: string, features: string) => Window | null;

/**
 * The consent popup of the current flow. A new start (the member clicked again) closes the popup an earlier start
 * opened, so only one provider window is left and it belongs to the flow being polled. Closing is best effort: once
 * the popup is on the provider, its opener policy may cut it off from this frame.
 */
export class ConsentPopups {
	private current: Window | null = null;

	constructor(private readonly openWindow: OpenWindow) {}

	/** A blank popup for a new flow (null when the browser blocked it); the previous flow's popup is closed. */
	open(): Window | null {
		this.closeQuietly(this.current);
		this.current = this.openWindow('about:blank', '_blank', POPUP_FEATURES);

		return this.current;
	}

	/**
	 * Whether the current popup was closed; false while there is none (a blocked popup not yet reopened). A provider
	 * that enforces a cross-origin opener policy cuts the popup off from this frame, and some browsers then report it
	 * closed while it is still open, so this is a hint to ask the server, never an outcome.
	 */
	isClosed(): boolean {
		try {
			return this.current?.closed ?? false;
		} catch {
			return false;
		}
	}

	/** Closes `popup` (a start that failed), forgetting it when it is the current one. */
	close(popup: Window | null): void {
		this.closeQuietly(popup);

		if (popup === this.current) {
			this.current = null;
		}
	}

	private closeQuietly(popup: Window | null): void {
		try {
			if (popup && !popup.closed) {
				popup.close();
			}
		} catch {
			// A window cut off from its opener can't be closed from here; it is the member's to close.
		}
	}
}
