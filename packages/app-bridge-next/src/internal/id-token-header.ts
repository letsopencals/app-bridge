/**
 * The request header the proxy moves the first load's `id_token` into, for `authenticate()`. The proxy sets it on
 * every request, to the empty string without a token (which readers treat as no token), so an incoming copy never
 * survives. The token in it is verified like any other; the header only saves pages from passing `searchParams`
 * around.
 */
export const ID_TOKEN_HEADER = 'x-opencals-id-token';
