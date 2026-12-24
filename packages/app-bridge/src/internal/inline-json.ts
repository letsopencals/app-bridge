const LINE_SEPARATOR = String.fromCharCode(0x2028);
const PARAGRAPH_SEPARATOR = String.fromCharCode(0x2029);

/**
 * JSON for a value placed inside an inline `<script>`: `<` is escaped so no `</script>` or `<!--` can close or
 * alter the element, and the line and paragraph separators are escaped for engines that treat them as line breaks.
 */
export function jsonForInlineScript(value: unknown): string {
	return JSON.stringify(value)
		.replace(/</g, '\\u003c')
		.split(LINE_SEPARATOR)
		.join('\\u2028')
		.split(PARAGRAPH_SEPARATOR)
		.join('\\u2029');
}
