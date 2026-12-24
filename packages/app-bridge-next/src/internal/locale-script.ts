import { LOCALE_HEADER } from './locale';

/** Where the frame keeps the member's language for a reload of the frame alone (per tab, never a cookie). */
const STORED_LOCALE = 'opencals-locale';

/**
 * The script that sends the member's language with the app's own requests: it wraps `window.fetch` so a same-origin
 * request (Next's RSC navigations and server actions, the app's route fetches) carries `x-opencals-locale`, which the
 * proxy hands on to `opencals.locale()`. It runs after the head script, so it wraps the fetch that adds the session
 * token, and that fetch's retry after a 401 resends the header too. Other origins get their requests untouched: a
 * custom header there would cost a CORS preflight.
 *
 * A document load carries no header, so a reload of the frame alone, after the app navigated away from the first
 * load's `?locale=`, would come back in English. The language the request did carry (`handed`) is kept in the frame's
 * `sessionStorage`; a document load that carried none, while one is kept, loads again with `?locale=` added. Without
 * storage (blocked in the frame), such a reload stays in English until the dashboard opens the app again.
 *
 * `locale` is one of the app's locales (letters and hyphens); it is written as a JSON string all the same.
 */
export function localeHeadScript(locale: string, handed: boolean): string {
	const values = [locale, LOCALE_HEADER, STORED_LOCALE].map((value) => JSON.stringify(value)).join(',');

	return `(function(locale,name,key,handed){try{if(handed){sessionStorage.setItem(key,locale)}else{var kept=sessionStorage.getItem(key),url=new URL(window.location.href);if(kept&&kept!==locale&&!url.searchParams.has('locale')){url.searchParams.set('locale',kept);window.location.replace(url.pathname+url.search+url.hash);return}}}catch(e){}var send=window.fetch;if(typeof send!=='function')return;function sameOrigin(input){try{var url=typeof input==='string'?input:input instanceof URL?input.href:input.url;return new URL(url,window.location.href).origin===window.location.origin}catch(e){return false}}window.fetch=function(input,init){if(!sameOrigin(input))return send.call(window,input,init);var headers=new Headers(init&&init.headers!==undefined?init.headers:input instanceof Request?input.headers:undefined);headers.set(name,locale);return send.call(window,input,Object.assign({},init,{headers:headers}))}})(${values},${handed});`;
}
