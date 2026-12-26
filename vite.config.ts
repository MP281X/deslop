import {defineConfig} from 'vite-plus'

import {lint} from './tools/lint/src/lint.ts'

// The repository's own restrictions, after the preset's.
const REPOSITORY_SYNTAX = [
	{
		message:
			'Share a stream through sharedRead of @deslop/runtime/server/shared-read: a shared read that fails otherwise stays ended for as long as one sleeping watcher holds it.',
		selector: 'MemberExpression[object.name="Stream"][property.name="share"]'
	},
	{
		message:
			"Read this app's address and Gateway's and Scope's from the runtime's Origins; runApp derives them from --domain and nothing configures them.",
		selector: 'CallExpression[callee.object.name="Config"] > Literal[value=/^(?:APP|GATEWAY|OTEL)_URL$/]'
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
		message: 'Make and change tables with layerMigrations from @deslop/runtime/server/migrations.',
		selector: 'MemberExpression[object.name="Migrator"][property.name="make"]'
	},
	{
		message: 'Read a row by its id with SqlSchema.findOneOption: findById records one that is gone as a failure.',
		selector: 'MemberExpression[property.name="findById"]'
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
			'Write a length of time with spanOf, windowOf, ageOf or durationOf from @deslop/components/format: each writes its span one way on every surface, a range or an age as one compact token such as `7d`, a duration with a no-break space a line never splits.',
		// After a space, ` min`, or straight after the number, `+${minutes}m`.
		selector:
			'TemplateElement[value.raw=/^ (?:min|h|d|ms)(?![\\w])/u], TemplateElement:not(:first-child)[value.raw=/^(?:m|min|h|d|ms)(?![\\w])/u]'
	},
	{
		message:
			'Hermes on the iPhone has Intl.Collator, DateTimeFormat and NumberFormat only: any other Intl constructor is undefined there and throws as its module loads. Word it with a helper in @deslop/components/format.',
		selector:
			'MemberExpression[object.name="Intl"][property.name=/^(?:DisplayNames|DurationFormat|ListFormat|Locale|PluralRules|RelativeTimeFormat|Segmenter)$/u]'
	},
	{
		message:
			"Setting modifiers on what a helper returned replaces the helper's own, such as a row's selection tag, a meter's tint or an empty state's fill: pass them to the helper, which appends them.",
		selector:
			'CallExpression[callee.property.name="prop"][arguments.0.value="modifiers"] > MemberExpression.callee > CallExpression.object:matches([callee.type="Identifier"][arguments.0.name=/^(?:system|ui)$/u], [callee.property.name="key"][callee.object.callee.type="Identifier"][callee.object.arguments.0.name=/^(?:system|ui)$/u]), CallExpression[callee.property.name="prop"][arguments.0.value="modifiers"] > MemberExpression.callee > ConditionalExpression.object > CallExpression[callee.type="Identifier"][arguments.0.name=/^(?:system|ui)$/u]'
	}
]

// What a person reads on the web, in an MCP view and on the iPhone comes from @deslop/components/format or the feature's shared screen module, so one thing reads one way everywhere.
const WORDING_SYNTAX = [
	{
		message:
			'Word an empty list with noneOf, noneYetOf, noMatchOf, noneFor or noneWithin from @deslop/components/format, so the web and an MCP view say it alike.',
		// `state-words` owns a title. A short phrase with no full stop, as a note reads, or one built around its noun, `No ${plural}`, `No logs for “${query}”`; a sentence or a log message names its own cause.
		selector:
			':matches(Literal[value=/^(?:No|Nobody|Nothing)(?: [\\w’“”-]+){0,6}$/u], TemplateElement:first-child[value.raw=/^(?:No|Nobody|Nothing) (?:matching |[\\w ]+ (?:for “|in the last ))?$/u]):not(Property[key.name="title"] > Literal[value=/^No /u], Property[key.name="title"] > TemplateLiteral > TemplateElement:first-child[value.raw=/^No /u], CallExpression[callee.object.name="Effect"] > *, CallExpression[callee.object.name="Effect"] > TemplateLiteral > *, TemplateLiteral:has(TemplateElement[value.raw=/\\./u]) > *)'
	},
	{
		message:
			'Name a state with STATUS from @deslop/components/format, or with the screen model that derives it, so a chip reads the same on the web and in an MCP view.',
		selector:
			':matches(Property[key.name=/^(?:label|meta|note|reason|status|text|title|value|verb)$/] > Literal.value, ReturnStatement > Literal, ConditionalExpression > Literal, CallExpression[callee.property.name="constant"] > Literal)[value=/^(?:Cancell?ed|Error|Errored|Failed|Failure|Idle|Live|New|Reading|Running|Starting|Stopped|Stopping|Waiting)$/u]'
	},
	{
		message:
			'Say a missing address or item with NOT_FOUND from @deslop/components/format, so it reads one way on every surface.',
		// An HTTP status's own reason phrase, `'404': 'Not Found'`, names the code, not the item.
		selector: 'Literal[value=/^(?:Item |Page )?not found$/iu]:not(Property[key.value=/^\\d+$/u] > Literal)'
	},
	{
		message:
			'An empty list or a missing item is a quiet state, not a failure: draw it with Empty under a READY read, as the iPhone draws it with unavailable, so the web never shows it as a red error.',
		// A helper named for an empty or missing state, such as `unavailable(line)`, hides the word behind a parameter.
		selector:
			'CallExpression[callee.object.name="PaneRead"][callee.property.name="Failed"] Property[key.name="message"] > :matches(Identifier[name="NOT_FOUND"], CallExpression[callee.name=/^no(?:ne|Match)/u]), :matches(FunctionDeclaration[id.name=/^(?:unavailable|nothing|missing|empty)/iu], VariableDeclarator[id.name=/^(?:unavailable|nothing|missing|empty)/iu]) CallExpression[callee.object.name="PaneRead"][callee.property.name="Failed"]'
	},
	{
		message:
			"Draw an empty or failed state with unavailable from @deslop/components/native/states, which fills the pane and offers Retry, never the system's Unavailable view directly.",
		selector: 'CallExpression[callee.property.name="Unavailable"]'
	},
	{
		message: 'Write a count with its noun through countOf or nounOf from @deslop/components/format.',
		selector:
			'ConditionalExpression[test.operator="==="][test.right.value=1] > Literal.consequent[value=/^ ?(?:1 )?[a-z]+$/u], ConditionalExpression[test.operator="==="][test.right.value=1] > TemplateLiteral.alternate > TemplateElement:last-child[value.raw=/^ [a-z]+$/u]'
	},
	{
		message:
			'Write a figure with its formatter from @deslop/components/format, such as rangeLabel, spanOf, memoryOf or percentOf: it joins the number and its unit with a no-break space, so a line never splits them.',
		// A number written out with its unit, `in 1 h`, or a unit after an interpolated number, `${mib} MB` or `${cpu}%`; a stylesheet's own percentages, as in `inset(${top}% …)`, stay.
		selector:
			'Literal[value=/\\d (?:ms|s|min|h|d|KB|MB|GB|TB|%)(?![\\w])/u], TemplateElement[value.raw=/\\d (?:ms|s|min|h|d|KB|MB|GB|TB|%)(?![\\w])/u], TemplateElement:not(:first-child)[value.raw=/^ ?(?:KB|MB|GB|TB)(?![\\w])/u], TemplateElement:not(:first-child)[value.raw=/^ %/u], TemplateElement:last-child:not(:first-child)[value.raw=/^%$/u]'
	}
]

// Every title is in sentence case on every surface, the iPhone's alerts and empty states as the web's, so a shared word never reads two ways.
const SENTENCE_CASE_SYNTAX = {
	message:
		'Word a title in sentence case, as the web and every shared word do: “Couldn’t load notes”, with only its first word and names capitalised.',
	// The words a state's title starts with, then a capitalised word, such as `Loading Chapter 3` or `Access Denied`; an HTTP status's own reason phrase, `'404': 'Not Found'`, names the code.
	selector:
		':matches(Literal[value=/^(?:Access|Couldn[’\\u0027]t|Loading|No|Not|Nothing|Opening|Removing|Retrying|Saved|Saving|Send|Session|Shared|Unavailable) [A-Z][a-z]/u], TemplateElement:first-child[value.raw=/^(?:Access|Couldn[’\\u0027]t|Loading|No|Not|Nothing|Opening|Removing|Retrying|Saved|Saving|Send|Session|Shared|Unavailable) [A-Z][a-z]/u], TemplateElement[value.raw=/Couldn[’\\u0027]t [A-Z][a-z]/u], Literal[value=/Couldn[’\\u0027]t [A-Z][a-z]/u]):not(Property[key.value=/^\\d+$/u] > Literal)'
}

// The shell owns the account and the search: the web's top bar draws the account's picture menu and the one search field, the iPhone's section menu holds the account and its toolbar the search. The shell's own problem screen draws Continue with GitHub and, for a refused session, Sign out.
const ACCOUNT_SYNTAX = {
	message:
		"Leave the account and the search to the shell: pass the screen's accountSignOut as the Shell's or sidebarPage's `account`, and the app's search input as the Shell's `search`.",
	selector:
		'Property[key.name="id"][value.value=/^sign-(?:in|out)$/u], Property[key.name="label"][value.value=/^Sign (?:in|out)$/u], CallExpression[callee.name=/^(?:accountMenu|Search)$/u]'
}

// Apps reach one another through the runtime's origins, so a copy run under another domain or none never leaves for production.
const ORIGIN_SYNTAX = {
	message:
		"Take another app's origin from Origins on the server or iphoneOrigins on the iPhone; a hard-coded production address breaks every other domain.",
	selector:
		// esquery ends a pattern at its first slash, so the scheme's slashes are written \x2F.
		':matches(Literal[value=/https?:\\x2F\\x2F(?:[\\w-]+\\.)*mp281x\\.xyz/u], TemplateElement[value.raw=/https?:\\x2F\\x2F(?:[\\w-]+\\.)*mp281x\\.xyz/u]), TemplateElement[value.raw=/https?:\\x2F\\x2F[\\w.-]*$/u] + TemplateElement[value.raw=/^\\.(?:[\\w-]+\\.)*mp281x\\.xyz/u]'
}

const VIEW_CACHE_SYNTAX = {
	message: "Derive once in the feature's screen.ts, keyed by every input; a view keeps no module-level cache.",
	selector:
		':matches(Program, ExportNamedDeclaration) > VariableDeclaration > VariableDeclarator > :matches(NewExpression[callee.name="WeakMap"], CallExpression[callee.object.name=/^Mutable(?:HashMap|HashSet)$/])'
}

// Restricted syntax keeps one option list, so each override restates the preset's and the repository's selectors before its own.
const RESTRICTED_SYNTAX = [...lint.rules['@deslop/lint/no-restricted-syntax'], ...REPOSITORY_SYNTAX] as const

export default defineConfig({
	create: {
		templates: [
			{description: 'Create a Deslop server with web and iPhone clients', name: 'app', template: './tools/create/app'}
		]
	},
	fmt: {
		arrowParens: 'avoid',
		bracketSpacing: false,
		ignorePatterns: ['**/*.gen.ts'],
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
		// Proof scripts run inside an app's page through preview_evaluate, or in plain Node outside the app stack.
		ignorePatterns: ['**/*.gen.ts', 'agents/**', 'tools/proof/**'],
		overrides: [
			{
				excludeFiles: ['**/*.test.ts', 'packages/runtime/src/{shared,server}/origins.ts'],
				files: ['**/*'],
				rules: {'@deslop/lint/no-restricted-syntax': [...RESTRICTED_SYNTAX, ORIGIN_SYNTAX, SENTENCE_CASE_SYNTAX]}
			},
			{
				excludeFiles: ['**/*.test.ts'],
				files: ['apps/*/src/**/*.ts', 'tools/create/app/template/src/**/*.ts'],
				rules: {
					'@deslop/lint/no-restricted-syntax': [
						...RESTRICTED_SYNTAX,
						ORIGIN_SYNTAX,
						SENTENCE_CASE_SYNTAX,
						ACCOUNT_SYNTAX,
						...WORDING_SYNTAX
					]
				}
			},
			{
				// Every module that builds a view, on the web, the iPhone or in an MCP App, keeps no module-level cache.
				files: ['apps/*/src/*/{iphone,mcp,view,web}.ts', 'tools/create/app/template/src/*/{iphone,mcp,view,web}.ts'],
				rules: {
					'@deslop/lint/no-restricted-syntax': [
						...RESTRICTED_SYNTAX,
						ACCOUNT_SYNTAX,
						ORIGIN_SYNTAX,
						SENTENCE_CASE_SYNTAX,
						VIEW_CACHE_SYNTAX,
						...WORDING_SYNTAX
					]
				}
			},
			// Signal still uses the previous limits.
			{files: ['apps/signal/**'], rules: {'eslint/max-depth': 'error', 'eslint/max-params': ['error', {max: 6}]}}
		],
		rules: {'@deslop/lint/no-restricted-syntax': [...RESTRICTED_SYNTAX]}
	},
	run: {
		tasks: {
			analysis: {
				command: [
					'fallow --only-analyses dead-code,architecture,duplication --format compact --fail-on-findings --quiet',
					// Gate the v4 defaults, not legacy candidates. Keep evidence out of public logs; run fallow security locally for details.
					`bash -o pipefail -c "fallow security --format json --quiet | jq -e 'if .summary.total_findings == 0 then true else .summary | halt_error(1) end' > /dev/null"`,
					// Production mode drops the test files, so it reports only files and dependencies that tests alone keep alive; an export a test drives is a seam.
					'RUST_LOG=error fallow dead-code --production --only-rules unused-file,unused-deps,misplaced-deps --format compact --fail-on-findings --quiet',
					// Fallow lists a tightening override as stale on every function under it, so only findings and live overrides print.
					`bash -o pipefail -c "fallow health --complexity --format compact --fail-on-findings --quiet | { grep -Ev '^(vital-signs|cyclomatic-population):|^threshold-override:[0-9]+:[a-z]+:stale:' || true; }"`,
					'RUST_LOG=error fallow dead-code --config tools/lint/strict.json --only-rules constant-parameter,unused-protected-class-member --format compact --fail-on-findings --quiet',
					'fallow duplication --config tools/lint/strict.json --format compact --fail-on-findings --quiet',
					`bash -o pipefail -c "fallow health --config tools/lint/strict.json --complexity --css --only-rules complexity,css-token-drift,css-duplicate-block --format compact --fail-on-findings --quiet | { grep -Ev '^(vital-signs|cyclomatic-population):' || true; }"`
				]
			},
			check: {command: 'deslop-lint check', dependsOn: ['analysis', 'source']},
			source: {command: 'vp check'}
		}
	},
	staged: {'*': 'vp check --no-error-on-unmatched-pattern'},
	test: {
		// The token test reads the one token sheet as text.
		css: {include: [/\/web\/tokens\.css/u]},
		hookTimeout: 30_000,
		include: ['{apps,packages,tools}/*/src/**/*.test.ts'],
		reporters: ['dot'],
		silent: 'passed-only',
		testTimeout: 120_000
	}
})
