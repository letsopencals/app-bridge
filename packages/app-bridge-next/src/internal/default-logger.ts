import type { OpencalsLogger } from '../app/types';

/** One JSON line per event, on the console stream of its level. */
export const consoleLogger: OpencalsLogger = (level, message, fields) => {
	const line = JSON.stringify({ level, message, ...fields });

	if (level === 'error') {
		console.error(line);
	} else if (level === 'warn') {
		console.warn(line);
	} else {
		console.info(line);
	}
};
