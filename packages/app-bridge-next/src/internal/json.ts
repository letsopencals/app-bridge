/** A JSON response that is never cached. */
export function json(status: number, body: unknown, headers?: HeadersInit): Response {
	const response = new Response(JSON.stringify(body), { status, headers });
	response.headers.set('content-type', 'application/json');
	response.headers.set('cache-control', 'no-store');
	return response;
}
