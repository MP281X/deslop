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
		message:
			"Omit an empty cause: every error's cause defaults to Option.none() through Schema.withConstructorDefault(Effect.succeedNone).",
		selector:
			':matches(NewExpression, CallExpression[callee.property.name="make"]) > ObjectExpression > Property[key.name="cause"] > CallExpression.value[callee.object.name="Option"][callee.property.name="none"]'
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
	},
	{
		message:
			'Format a date with inZone from @deslop/components/format, which keeps one form for every surface: DateTime.format builds its own options, so one date reads two ways.',
		selector: 'CallExpression[callee.object.name="DateTime"][callee.property.name="format"]'
	},
	{
		message:
			'Write a length of time with spanOf, ageOf or durationOf from @deslop/components/format: they join its number and unit with a no-break space, so a line never splits them.',
		// After a space, ` min`, or straight after the number, `+${minutes}m`.
		selector:
			'TemplateElement[value.raw=/^ (?:min|h|d|ms)(?![\\w])/u], TemplateElement:not(:first-child)[value.raw=/^(?:m|min|h|d|ms)(?![\\w])/u]'
	}
]

const ACCOUNT_SYNTAX = {
	message: 'Use accountMenu and signOutChoice from @deslop/components/model for the shared profile menu.',
	selector: 'Property[key.name="id"][value.value="sign-out"]'
}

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
		ignorePatterns: ['**/*.gen.ts', '**/*.icon/**'],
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
				excludeFiles: ['**/*.test.ts'],
				files: ['apps/*/src/**/*.ts', 'tools/create/app/template/src/**/*.ts'],
				rules: {'@deslop/lint/no-restricted-syntax': [...RESTRICTED_SYNTAX, ORIGIN_SYNTAX, ACCOUNT_SYNTAX]}
			},
			{
				files: ['apps/*/src/*/{iphone,web}.ts', 'tools/create/app/template/src/*/{iphone,web}.ts'],
				rules: {
					'@deslop/lint/no-restricted-syntax': [
						...RESTRICTED_SYNTAX,
						ACCOUNT_SYNTAX,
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
		tasks: {
			check: {
				command: [
					'vp check',
					'deslop-lint app-files',
					'deslop-lint agent-text',
					'deslop-lint manifests',
					'deslop-lint styles',
					'fallow dead-code --format compact --fail-on-issues --quiet',
					// Production mode drops the test files, so it reports only files and dependencies that tests alone keep alive; an export a test drives is a seam.
					'RUST_LOG=error fallow dead-code --production --unused-files --unused-deps --format compact --fail-on-issues --quiet',
					'fallow dupes --format compact --fail-on-issues --quiet',
					// Fallow lists a tightening override as stale on every function under it, so only findings and live overrides print.
					`bash -o pipefail -c "fallow health --complexity --format compact --fail-on-issues --quiet | { grep -Ev '^(vital-signs|cyclomatic-population):|^threshold-override:[0-9]+:[a-z]+:stale:' || true; }"`
				]
			}
		}
	},
	staged: {'*': 'vp check --no-error-on-unmatched-pattern'},
	test: {
		// The token test reads the one token sheet as text.
		css: {include: [/\/web\/tokens\.css/u]},
		hookTimeout: 30_000,
		include: ['{apps,packages,tools}/*/src/**/*.test.ts'],
		// Let the concurrent lint scenarios reach the same Effect request batch. Other suites run sequentially within each file.
		maxConcurrency: 128,
		reporters: ['dot'],
		silent: 'passed-only',
		testTimeout: 120_000
	}
})
