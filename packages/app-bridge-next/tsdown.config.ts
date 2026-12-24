import { defineConfig } from 'tsdown';

export default defineConfig({
	// One JS file and one declaration file per source file, so dist mirrors src: each public type is declared once,
	// and the React entry keeps its 'use client' line at the top. Relative imports are extensionless in src; the
	// build writes them as "./file.js".
	// Each public subpath is a folder with an index.ts; src/internal has none.
	entry: ['src/index.ts', 'src/*/index.ts', 'src/storage/*/index.ts'],
	unbundle: true,
	format: 'esm',
	platform: 'neutral',
	// Node built-ins (crypto, fs) are used only by the server and config entries.
	deps: { neverBundle: [/^node:/] },
	target: 'es2022',
	dts: { sourcemap: false },
	inputOptions: {
		// Each module is its own chunk here, so rolldown keeps each module's directive at the top of its file; the
		// warning is about bundling several modules into one.
		onLog(level, log, handler) {
			if (log.code === 'MODULE_LEVEL_DIRECTIVE') return;
			handler(level, log);
		},
	},
});
