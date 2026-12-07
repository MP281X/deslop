import {Array, Boolean, Record, String} from 'effect'

import {defineConfig} from 'vite-plus'

import components from './packages/components/package.json' with {type: 'json'}
import runtime from './packages/runtime/package.json' with {type: 'json'}
import {lint} from './tools/lint/src/lint.ts'

// The apps not yet moved to Deploy's feature layout; every other app and the template must follow it, and each app's migration removes its name here.
const UNMIGRATED: readonly string[] = []

export default defineConfig({
	create: {
		templates: [
			{description: 'Create a Deslop server with web and iPhone clients', name: 'app', template: './tools/create/app'},
			{description: 'Create a standard Deslop package', name: 'package', template: './tools/create/package'}
		]
	},
	fmt: {
		// Icon Composer writes and reads its own JSON layout; the prototype stays dense because agents read it into context.
		ignorePatterns: ['**/*.gen.ts', '**/*.icon/**', '.claude/skills/visuals/references/prototype.html'],

		arrowParens: 'avoid',
		bracketSpacing: false,
		objectWrap: 'collapse',
		printWidth: 120,
		semi: false,
		singleQuote: true,
		sortPackageJson: {sortScripts: true},
		trailingComma: 'none',
		useTabs: true,

		sortImports: {
			customGroups: [
				{elementNamePattern: ['@effect/**'], groupName: 'effectPackages', selector: 'external'},
				{elementNamePattern: ['effect'], groupName: 'effect', selector: 'external'},
				{elementNamePattern: ['@deslop/**'], groupName: 'workspace', selector: 'internal'},
				{elementNamePattern: ['@/**', '#*', '~/**'], groupName: 'aliases', selector: 'internal'}
			],
			groups: [
				['side_effect', 'side_effect_style'],
				{newlinesBetween: true},
				'builtin',
				{newlinesBetween: true},
				'effectPackages',
				'effect',
				{newlinesBetween: true},
				'external',
				{newlinesBetween: true},
				'workspace',
				{newlinesBetween: true},
				'aliases',
				{newlinesBetween: true},
				'parent',
				'sibling',
				'index'
			],
			internalPattern: ['@/', '~/', '#', '@deslop/']
		}
	},
	lint: {
		env: {browser: true, builtin: true, node: true},
		extends: [lint],
		ignorePatterns: ['**/*.gen.ts'],
		overrides: [
			{
				files: [
					...Array.map(Record.values(components.exports), entry => `**/packages/components/${String.slice(entry, 2)}`),
					...Array.map(Record.values(runtime.exports), entry => `**/packages/runtime/${String.slice(entry, 2)}`)
				],
				rules: {'@deslop/lint/no-barrel-module': ['error', 'public-entry']}
			},
			{
				// A source file stays small enough to read whole; a test may be longer.
				excludeFiles: ['**/*.test.ts', ...Array.map(UNMIGRATED, name => `**/apps/${name}/**`)],
				files: ['**/apps/*/**', '**/tools/create/app/template/**'],
				rules: {'eslint/max-lines': ['error', 400]}
			},
			{
				files: ['**/tools/lint/src/lint.test.ts'],
				rules: {
					'@deslop/lint/test-boundaries': ['error', 'read-source-text', 'execute-program'],
					'eslint-js/no-restricted-syntax': lint.rules['eslint-js/no-restricted-syntax']
				}
			},
			{
				// A migration's test reads the rows it rewrote, including another service's tables, which no service answer shows.
				files: [
					'**/packages/runtime/src/server/tables.test.ts',
					'**/apps/*/src/*/migrations.test.ts',
					'**/apps/deploy/src/exposures/server.test.ts',
					'**/apps/trips/src/flights/server.test.ts'
				],
				rules: {'@deslop/lint/test-boundaries': ['error', 'inspect-database']}
			},
			// null is the JSON encoding of an overflowing number.
			{files: ['**/apps/gateway/src/ai-proxy/body.ts'], rules: {'unicorn/no-null': 'off'}},
			// Only a busy database is retried, and the write is the one way an answer already paid for is kept; a bound would drop it and ask the provider again.
			{files: ['**/apps/stash/src/notes/writes.ts'], rules: {'@deslop/lint/retry-policy': 'off'}},
			// Node's lookup callback takes null on success.
			{files: ['**/apps/stash/src/sources/http.ts'], rules: {'unicorn/no-null': 'off'}},
			// The SQL failure can carry the device token.
			{files: ['**/apps/trips/src/push/activity-delivery.ts'], rules: {'@deslop/lint/recover-named-failures': 'off'}},
			// NodeHttpServer requires the native server constructor at the application boundary.
			{files: ['**/packages/runtime/src/server/http.ts'], rules: {'effecttsgo/node-builtin-import': 'off'}},
			// The generated service worker has no Effect runtime; this is its native fetch promise. Serialized into the generated service worker without the Effect runtime. Later caches are read only if the earlier ones miss.
			{
				files: ['**/packages/runtime/src/web/offline.ts'],
				rules: {
					'@deslop/lint/no-native-method-call': 'off',
					'effecttsgo/async-function': 'off',
					'eslint/no-await-in-loop': 'off'
				}
			},
			// Vite runs in Node; hash the emitted HTML and asset names to version the offline shell.
			{files: ['**/tools/build/src/vite.ts'], rules: {'effecttsgo/node-builtin-import': 'off'}},
			{
				// Skill scripts run inside an app's page through preview_evaluate, or in Node to cut a recording, with no Effect runtime and no type information.
				files: ['.claude/skills/**/*.js'],
				rules: {
					'@deslop/lint/library-operation': 'off',
					'@deslop/lint/no-native-method-call': 'off',
					'effecttsgo/async-function': 'off',
					'effecttsgo/global-console': 'off',
					'effecttsgo/global-date': 'off',
					'effecttsgo/global-json': 'off',
					'effecttsgo/global-timers': 'off',
					'effecttsgo/new-promise': 'off',
					'effecttsgo/node-builtin-import': 'off',
					'effecttsgo/prefer-effect-array': 'off',
					'effecttsgo/prefer-effect-number': 'off',
					'effecttsgo/prefer-effect-string': 'off',
					'eslint/no-restricted-globals': 'off',
					'eslint/no-restricted-properties': 'off',
					'typescript/no-unsafe-argument': 'off',
					'typescript/no-unsafe-assignment': 'off',
					'typescript/no-unsafe-call': 'off',
					'typescript/no-unsafe-member-access': 'off',
					'typescript/no-unsafe-return': 'off',
					'typescript/prefer-nullish-coalescing': 'off',
					'typescript/strict-boolean-expressions': 'off',
					'unicorn/consistent-function-scoping': 'off'
				}
			}
		],
		rules: {
			'@deslop/lint/app-layout': ['error', ...UNMIGRATED],
			'@deslop/lint/feature-rpc': ['error', ...UNMIGRATED],
			'@deslop/lint/typed-rpc-read-failure': [
				'error',
				'apps/deploy/src/inventory/screen.ts',
				'apps/deploy/src/metrics/screen.ts'
			],
			'eslint-js/no-restricted-syntax': [
				...lint.rules['eslint-js/no-restricted-syntax'],
				{
					message: "Name an RPC '<service folder>.<verb>', as in 'metrics.history'.",
					selector:
						'CallExpression[callee.object.name="Rpc"][callee.property.name="make"] > Literal.arguments:first-child:not([value=/^[a-z]+(?:-[a-z]+)*\\.[a-z][A-Za-z]*$/])'
				}
			]
		}
	},
	run: {
		// Each package's test script replays from the cache while its inputs are unchanged; a stopped preview server exits 130, so it is never cached.
		cache: true,
		tasks: {
			// TSRS_FAST checks each tsconfig's whole program, including files lint ignores; the templates get a syntax-only pass. Build output and Fallow's cache are not sources.
			check: {
				cache: {input: [{auto: true}, '!.fallow/**', '!**/dist/**']},
				command: [
					'vp fmt --list-different',
					'deslop-lint app-styles',
					'deslop-lint agent-text',
					'TSRS_FAST=1 effect-tsgo --tsrs-lint vp lint --type-aware --type-check --ignore-pattern "tools/create/*/template/**"',
					'vp lint tools/create/app/template tools/create/package/template --report-unused-disable-directives-severity=off',
					'vp run fallow'
				],
				dependsOn: ['prepare:web']
			},
			// Fallow judges exports and dependencies across packages, so it reads the whole workspace whichever package it reports on.
			fallow: {
				cache: {
					input: [
						{auto: true},
						'!.fallow/**',
						'!**/dist/**',
						'!**/node_modules/.cache/**',
						'!**/node_modules/.vite/**',
						'!node_modules/.vitest-cache/**'
					],
					output: []
				},
				command: [
					'fallow dead-code --format compact --fail-on-issues --quiet',
					// Production mode drops the test files, so the test zone is empty by design; the run above reports the configuration's own warnings.
					'RUST_LOG=error fallow dead-code --production --format compact --fail-on-issues --quiet',
					'fallow dupes --format compact --fail-on-issues --quiet',
					// Fallow lists a tightening override as stale on every function under it, so only findings and live overrides print.
					`bash -o pipefail -c "fallow health --complexity --format compact --quiet | { grep -Ev '^(vital-signs|cyclomatic-population):|^threshold-override:[0-9]+:[a-z]+:stale:' || true; }"`
				]
			},
			fix: {
				cache: false,
				command: [
					// The tactics print first, so a step that fails below leaves them above its diagnostics, for the agent fixing it.
					'deslop-lint tactics',
					// CI installs with a frozen lockfile, so a manifest edit must carry its lockfile.
					'vp install',
					'vp run prepare:web',
					'deslop-lint app-styles',
					// Before the lint too, so a lint error that stops the run still leaves every file formatted.
					'vp fmt',
					'TSRS_FAST=1 effect-tsgo --tsrs-lint vp lint --fix --type-aware --type-check --ignore-pattern "tools/create/*/template/**"',
					'vp lint tools/create/app/template tools/create/package/template --fix --report-unused-disable-directives-severity=off',
					// After the lint fixes, whose rewrites are unformatted.
					'vp fmt',
					'vp run fallow'
				]
			},
			'prepare:web': {
				cache: false,
				command: ['deslop-lint app-files', 'vp run --no-cache --filter "./apps/*" configure:web']
			},
			test: 'vp run -r --parallel test'
		}
	},
	// Each package's test script runs Vitest with this config from its own directory; a package's config holds no test settings.
	test: {
		// The only limits: test-synchronization keeps tests, hooks and layers from raising their own.
		hookTimeout: 60_000,
		// A package run scans only its src, since the task cache tracks the listing Vitest reads and a build beside src would void it; a root run serves a test that never reads its app's package, which the runtime takes from the current directory.
		...Boolean.match(process.cwd() !== import.meta.dirname, {
			onFalse: () => ({include: ['{apps,packages,tools}/*/src/**/*.test.ts']}),
			onTrue: () => ({dir: 'src', include: ['**/*.test.ts']})
		}),
		// Only the lint rule suite runs concurrently; eight measured fastest without starving the rest.
		maxConcurrency: 8,
		passWithNoTests: true,
		reporters: ['dot'],
		silent: 'passed-only',
		// Lint rule scenarios run compiler checks in child processes on a loaded host.
		testTimeout: 120_000
	}
})
