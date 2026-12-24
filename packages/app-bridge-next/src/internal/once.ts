/** Reads a value once; a read that throws or rejects is not kept, so the next use reads again. */
export function once<T>(read: () => T): () => T {
	let value: { current: T } | null = null;

	return () => {
		if (value) {
			return value.current;
		}

		const current = read();
		value = { current };

		if (current instanceof Promise) {
			current.catch(() => {
				if (value?.current === current) {
					value = null;
				}
			});
		}

		return current;
	};
}
