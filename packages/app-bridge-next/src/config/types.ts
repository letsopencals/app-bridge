/** Options of `withOpencals`. */
export interface WithOpencalsOptions {
	/**
	 * The app's directory, where `next.config.ts` is. Default: the working directory, which is the app's when Next
	 * loads its config.
	 */
	appDir?: string;
	/**
	 * Packages linked from other checkouts (`file:` dependencies) whose real path is outside the app's repository.
	 * Next only reads and traces files under its root, so the root is widened to hold them, and React is resolved
	 * from the app so a linked package's own React copy is never loaded. Only needed until the packages are installed
	 * from npm; installed packages need nothing. Default: the `@opencals/*` packages the app depends on, and theirs.
	 */
	linkedPackages?: readonly string[];
}
