import { defineConfig } from 'tsdown';

// One output file per source file, JS and declarations alike, so dist mirrors src and the react entry keeps its
// 'use client' line at the top. Relative imports are written without an extension in src (the dashboard's bundler
// reads src directly); the build writes them as "./get-session.js". The frame runtime (src/script/runtime) is not
// an entry: scripts/build-runtime.mjs compiles it into the string module the head script inlines.
export default defineConfig({
	entry: ['src/protocol/index.ts', 'src/host/index.ts', 'src/script/index.ts', 'src/server/index.ts', 'src/react/index.ts'],
	unbundle: true,
	format: 'esm',
	platform: 'neutral',
	target: 'es2022',
	dts: {
		sourcemap: false,
		// Declarations marked @internal stay out of dist; a module left with nothing public gets no .d.ts.
		compilerOptions: { stripInternal: true },
	},
	inputOptions: {
		// Each module is its own chunk here, so rolldown keeps each module's directive at the top of its file; the
		// warning is about bundling several modules into one.
		onLog(level, log, handler) {
			if (log.code === 'MODULE_LEVEL_DIRECTIVE') return;
			handler(level, log);
		},
	},
});
