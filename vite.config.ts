import {Function} from 'effect'

import {defineConfig} from 'vite-plus'

import {lint} from './tools/lint/src/lint.ts'

// The repository's own restrictions, after the preset's.
const REPOSITORY_SYNTAX = [
	{
		message:
			"Read this app's address and Auth's, Gateway's and Scope's from the runtime's Origins; runApp derives them from --domain and nothing configures them.",
		selector: 'CallExpression[callee.object.name="Config"] > Literal[value=/^(?:APP|AUTH|GATEWAY|OTEL)_URL$/]'
	},
	{
		message: "Name an RPC '<service folder>.<verb>', as in 'metrics.history'.",
		selector:
			'CallExpression[callee.object.name="Rpc"][callee.property.name="make"] > Literal.arguments:first-child:not([value=/^[a-z]+(?:-[a-z]+)*\\.[a-z][A-Za-z]*$/])'
	},
	{
		message:
			'Let the page zoom: a viewport that caps its maximum scale at 1 or turns user scaling off blocks pinch zoom.',
		selector:
			'Literal[value=/user-scalable\\s*=\\s*no|maximum-scale\\s*=\\s*1(?:\\.0)?(?![.\\d])/u], TemplateElement[value.raw=/user-scalable\\s*=\\s*no|maximum-scale\\s*=\\s*1(?:\\.0)?(?![.\\d])/u]'
	},
	{
		message: 'Lock per key with keyedLock from @deslop/runtime/shared/keyed-lock.',
		selector:
			'CallExpression[callee.object.name="RcMap"][callee.property.name="make"] > ObjectExpression > Property[key.name="lookup"] > ArrowFunctionExpression > CallExpression.body[callee.object.name="Semaphore"][callee.property.name="make"][arguments.0.value=1]'
	},
	{
		message:
			"Format a date with inZone from @deslop/components/format: a new Intl.DateTimeFormat reads the device's locale, so a US device shows a 12-hour clock beside the 24-hour one.",
		selector: 'NewExpression[callee.object.name="Intl"][callee.property.name="DateTimeFormat"]'
	}
]

// Apps reach one another through the runtime's origins, so a copy run under another domain or none never leaves for production.
const ORIGIN_SYNTAX = {
	message:
		"Take another app's origin from Origins on the server or iphoneOrigins on the iPhone; a hard-coded production address breaks every other domain.",
	selector:
		// esquery ends a pattern at its first slash, so the scheme's slashes are written \x2F.
		':matches(Literal[value=/https?:\\x2F\\x2F(?:[\\w-]+\\.)*mp281x\\.xyz/u], TemplateElement[value.raw=/https?:\\x2F\\x2F(?:[\\w-]+\\.)*mp281x\\.xyz/u]), TemplateElement[value.raw=/https?:\\x2F\\x2F[\\w.-]*$/u] + TemplateElement[value.raw=/^\\.(?:[\\w-]+\\.)*mp281x\\.xyz/u]'
}

// Restricted syntax keeps one option list, so each override restates the preset's and the repository's selectors before its own.
const RESTRICTED_SYNTAX = [...lint.rules['@deslop/lint/no-restricted-syntax'], ...REPOSITORY_SYNTAX] as const

export default defineConfig({
	create: {
		templates: [
			{description: 'Create a Deslop server with web and iPhone clients', name: 'app', template: './tools/create/app'},
			{description: 'Create a standard Deslop package', name: 'package', template: './tools/create/package'}
		]
	},
	fmt: {
		arrowParens: 'avoid',
		bracketSpacing: false,
		// Icon Composer writes and reads its own JSON layout; the prototype stays dense because agents read it into context.
		ignorePatterns: ['**/*.gen.ts', '**/*.icon/**', 'agents/skills/visuals/references/prototype.html'],
		objectWrap: 'collapse',
		printWidth: 120,
		semi: false,
		singleQuote: true,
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
		},
		sortPackageJson: {sortScripts: true},
		trailingComma: 'none',
		useTabs: true
	},
	lint: {
		env: {browser: true, builtin: true, node: true},
		extends: [lint],
		// Skill scripts run inside an app's page through preview_evaluate, or in plain Node to cut a recording, outside the app stack the preset checks.
		ignorePatterns: ['**/*.gen.ts', 'agents/**'],
		overrides: [
			{
				excludeFiles: ['**/*.test.ts', 'packages/runtime/src/{shared,server}/origins.ts'],
				files: ['**/*'],
				rules: {'@deslop/lint/no-restricted-syntax': [...RESTRICTED_SYNTAX, ORIGIN_SYNTAX]}
			},
			{
				files: ['apps/*/src/*/{iphone,web}.ts', 'tools/create/app/template/src/*/{iphone,web}.ts'],
				rules: {
					'@deslop/lint/no-restricted-syntax': [
						...RESTRICTED_SYNTAX,
						ORIGIN_SYNTAX,
						{
							message:
								"Derive once in the feature's screen.ts, keyed by every input; a view keeps no module-level cache.",
							selector:
								':matches(Program, ExportNamedDeclaration) > VariableDeclaration > VariableDeclarator > :matches(NewExpression[callee.name="WeakMap"], CallExpression[callee.object.name=/^Mutable(?:HashMap|HashSet)$/])'
						}
					]
				}
			}
		],
		rules: {
			'@deslop/lint/app-layout': 'error',
			'@deslop/lint/feature-rpc': 'error',
			'@deslop/lint/no-restricted-syntax': [...RESTRICTED_SYNTAX]
		}
	},
	run: {
		// Each package's test script replays from the cache while its inputs are unchanged; a stopped preview server exits 130, so it is never cached.
		cache: true,
		tasks: {
			check: {
				cache: {input: [{auto: true}, '!.deslop/**', '!.fallow/**', '!**/dist/**']},
				command: [
					'vp fmt --list-different',
					'deslop-lint app-styles',
					'deslop-lint agent-text',
					'deslop-lint manifests',
					'vp run fallow'
				],
				dependsOn: ['types']
			},
			// Fallow judges exports and dependencies across packages, so it reads the whole workspace whichever package it reports on.
			fallow: {
				cache: {
					input: [
						{auto: true},
						'!.deslop/**',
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
					// Production mode drops the test files, so it reports only files and dependencies that tests alone keep alive; an export a test drives is a seam.
					'RUST_LOG=error fallow dead-code --production --unused-files --unused-deps --format compact --fail-on-issues --quiet',
					'fallow dupes --format compact --fail-on-issues --quiet',
					// Fallow lists a tightening override as stale on every function under it, so only findings and live overrides print.
					`bash -o pipefail -c "fallow health --complexity --format compact --quiet | { grep -Ev '^(vital-signs|cyclomatic-population):|^threshold-override:[0-9]+:[a-z]+:stale:' || true; }"`
				]
			},
			fix: {
				cache: false,
				command: [
					// CI installs with a frozen lockfile, so a manifest edit must carry its lockfile.
					'vp install',
					'vp run prepare:web',
					'deslop-lint app-styles',
					'deslop-lint manifests --fix',
					// Before the lint too, so a lint error that stops the run still leaves every file formatted.
					'vp fmt',
					'TSRS_FAST=1 effect-tsgo --tsrs-lint vp lint --fix --type-aware --type-check --ignore-pattern "tools/create/*/template/**"',
					'vp lint tools/create/app/template tools/create/package/template --fix --report-unused-disable-directives-severity=off',
					// After the lint fixes, whose rewrites are unformatted.
					'vp fmt',
					'vp run fallow'
				]
			},
			'prepare:web': {cache: false, command: ['deslop-lint app-files', 'vp run --filter "./apps/*" configure:web']},
			test: 'vp run -r --parallel test',
			// TSRS_FAST checks each tsconfig's whole program, including files lint ignores; the templates get a syntax-only pass. Build output and Fallow's cache are not sources.
			types: {
				cache: {input: [{auto: true}, '!.deslop/**', '!.fallow/**', '!**/dist/**']},
				command: [
					'TSRS_FAST=1 effect-tsgo --tsrs-lint vp lint --type-aware --type-check --ignore-pattern "tools/create/*/template/**"',
					'vp lint tools/create/app/template tools/create/package/template --report-unused-disable-directives-severity=off'
				],
				dependsOn: ['prepare:web']
			}
		}
	},
	staged: {
		'*': 'vp fmt --list-different --no-error-on-unmatched-pattern',
		'**/!(*.md)': [
			// Vite+ hides partial edits, not changes to other files. Don't test against an unstaged fix or a missing test.
			Function.constant('git diff --exit-code --name-status -- "*.ts" "*.js" "*.json"'),
			Function.constant('vp run types'),
			'vp test related --run'
		]
	},
	// Each package's test script runs Vitest with this config from its own directory; a package's config holds no test settings.
	test: {
		// The only limits: test-synchronization keeps tests, hooks and layers from raising their own.
		hookTimeout: 60_000,
		// A package run scans only its src, since the task cache tracks the listing Vitest reads and a build beside src would void it; a root run serves a test that never reads its app's package, which the runtime takes from the current directory.
		...(process.cwd() === import.meta.dirname
			? {include: ['{apps,packages,tools}/*/src/**/*.test.ts']}
			: {dir: 'src', include: ['**/*.test.ts']}),
		// Only the lint rule suite runs concurrently; eight measured fastest without starving the rest.
		maxConcurrency: 8,
		passWithNoTests: true,
		reporters: ['dot'],
		silent: 'passed-only',
		// Lint rule scenarios run compiler checks in child processes on a loaded host.
		testTimeout: 120_000
	}
})
