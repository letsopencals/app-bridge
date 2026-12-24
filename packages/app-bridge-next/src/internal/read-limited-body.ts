/** The largest webhook body read: Opencals' deliveries are a few kilobytes. */
export const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024;

/**
 * The request's raw body, or null when it is longer than `maxBytes`. A declared `Content-Length` over the limit is
 * refused before reading; a body without one (or with a wrong one) is read only until it passes the limit.
 */
export async function readLimitedBody(request: Request, maxBytes: number): Promise<Uint8Array | null> {
	if (Number(request.headers.get('content-length')) > maxBytes) {
		return null;
	}

	if (!request.body) {
		return new Uint8Array();
	}

	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let length = 0;

	for (let read = await reader.read(); !read.done; read = await reader.read()) {
		length += read.value.byteLength;

		if (length > maxBytes) {
			await reader.cancel();
			return null;
		}

		chunks.push(read.value);
	}

	const body = new Uint8Array(length);
	let offset = 0;

	for (const chunk of chunks) {
		body.set(chunk, offset);
		offset += chunk.byteLength;
	}

	return body;
}
