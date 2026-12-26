import {Array, Record} from 'effect'

import type {OxlintConfig} from 'vite-plus/lint'
import {definePlugin} from 'vite-plus/lint/plugins'
import type {Plugin} from 'vite-plus/lint/plugins'

import {DECLINED} from '#declined.ts'
import {
	MAP_MESSAGE,
	RESTRICTED_PROPERTIES,
	SET_MESSAGE,
	appUiImports,
	restrictedGlobals,
	restrictedImports,
	restrictedSyntax
} from '#restricted.ts'
import {RULES} from '#rules.ts'

export const lint: OxlintConfig & {
	rules: {'@deslop/lint/no-restricted-syntax': ['error', ...{message: string; selector: string}[]]}
} = {
	categories: {
		correctness: 'error',
		nursery: 'error',
		pedantic: 'error',
		perf: 'error',
		restriction: 'error',
		style: 'error',
		suspicious: 'error'
	},
	jsPlugins: [
		{name: '@deslop/lint', specifier: import.meta.url},
		{name: 'vite-plus', specifier: 'vite-plus/oxlint-plugin'}
	],
	options: {denyWarnings: true, reportUnusedDisableDirectives: 'deny', typeAware: true, typeCheck: true},
	overrides: [
		{
			excludeFiles: ['**/*.test.ts'],
			files: ['**/*'],
			rules: {
				// schema-sync covers generators too.
				'effecttsgo/schema-sync-in-effect': 'off',
				'eslint/no-restricted-properties': [
					'error',
					...RESTRICTED_PROPERTIES,
					...Array.map(['Option', 'Result'], object => ({
						message: 'Match the result, or carry the known value in its type.',
						object,
						property: 'getOrThrow'
					})),
					{
						message: 'Use a non-empty type or findFirstWithIndex; do not assert an index exists.',
						object: 'Array',
						property: 'getUnsafe'
					}
				]
			}
		},
		{
			files: ['**/apps/*/src/**', '**/tools/create/app/template/src/**'],
			rules: {
				'eslint/no-restricted-imports': [
					'error',
					{
						paths: [...restrictedImports.paths, ...appUiImports.paths],
						patterns: [...restrictedImports.patterns, ...appUiImports.patterns]
					}
				]
			}
		},
		{
			files: ['**/apps/*/src/*/{handlers,mcp}.ts', '**/tools/create/app/template/src/*/{handlers,mcp}.ts'],
			rules: {
				'eslint/no-restricted-imports': [
					'error',
					{
						paths: [
							...restrictedImports.paths,
							...appUiImports.paths,
							{
								importNames: ['Reactivity'],
								message:
									'Put the watch stream in the feature server.ts; handlers adapt the request and call the service.',
								name: 'effect/reactivity'
							}
						],
						patterns: [
							...restrictedImports.patterns,
							...appUiImports.patterns,
							{
								group: ['effect/sql', 'effect/sql/**'],
								message: 'Put SQL queries and reactive snapshots in the feature server.ts; handlers call the service.'
							}
						]
					}
				]
			}
		},
		{
			files: [
				'**/apps/*/src/app.ts',
				'**/apps/*/src/*/{mcp,screen,view}.ts',
				'**/tools/create/app/template/src/app.ts',
				'**/tools/create/app/template/src/*/{mcp,screen,view}.ts'
			],
			rules: {
				'eslint/no-restricted-globals': [
					'error',
					{
						...restrictedGlobals,
						globals: [
							...restrictedGlobals.globals,
							...Array.map(
								[
									'document',
									'getComputedStyle',
									'HTMLElement',
									'IntersectionObserver',
									'location',
									'ResizeObserver',
									'window'
								],
								name => ({
									message: 'Bind DOM behavior in the web host; pass measurements or actions into shared UI code.',
									name
								})
							)
						]
					}
				]
			}
		},
		// A test fixture may throw on malformed example data; only its generators need the typed error channel.
		{files: ['**/*.test.ts'], rules: {'effecttsgo/schema-sync': 'off'}},
		// Tools load a configuration through the module's default export.
		{files: ['**/*.config.ts'], rules: {'import/no-default-export': 'off'}}
	],
	plugins: ['effecttsgo', 'eslint', 'typescript', 'oxc', 'import', 'node', 'unicorn', 'vitest'],
	rules: {
		...Record.mapEntries(RULES, (_, name) => [`@deslop/lint/${name}`, 'error' as const]),
		...Record.fromIterableWith(Array.flatten(Record.values(DECLINED)), rule => [rule, 'off' as const]),

		'@deslop/lint/no-restricted-syntax': ['error', ...restrictedSyntax],
		'eslint/accessor-pairs': ['error', {enforceForClassMembers: true, enforceForTSTypes: true}],
		'eslint/curly': ['error', 'multi-line', 'consistent'],
		'eslint/func-names': ['error', 'as-needed', {generators: 'never'}],
		'eslint/func-style': [
			'error',
			'declaration',
			{allowArrowFunctions: false, allowTypeAnnotation: false, overrides: {namedExports: 'declaration'}}
		],
		'eslint/max-depth': ['error', 2],
		'eslint/max-nested-callbacks': ['error', 3],
		'eslint/max-params': ['error', {max: 4}],
		'eslint/new-cap': ['error', {capIsNew: false}],
		'eslint/no-cond-assign': ['error', 'always'],
		'eslint/no-constant-binary-expression': ['error', {checkRelationalComparisons: true}],
		'eslint/no-constant-condition': ['error', {checkLoops: 'all'}],
		'eslint/no-else-return': ['error', {allowElseIf: false}],
		'eslint/no-param-reassign': ['error', {props: true}],
		'eslint/no-restricted-globals': ['error', restrictedGlobals],
		'eslint/no-restricted-imports': ['error', restrictedImports],
		'eslint/no-restricted-properties': ['error', ...RESTRICTED_PROPERTIES],
		'eslint/no-sequences': ['error', {allowInParentheses: false}],
		'eslint/no-shadow': [
			'error',
			{allow: ['Array', 'Boolean', 'Console', 'Effect', 'HashMap', 'Number', 'Option', 'Schema', 'String']}
		],
		'eslint/no-shadow-restricted-names': ['error', {reportGlobalThis: true}],
		// Tags, and the names of other programs' records.
		'eslint/no-underscore-dangle': [
			'error',
			{
				allow: [
					'_BOOT_ID',
					'_meta',
					'_tag',
					'_type',
					'__DEFAULT_SCOPE__',
					'__REALTIME_TIMESTAMP',
					'__expo_app_identifier__'
				]
			}
		],
		'eslint/no-unmodified-loop-condition': ['error', {checkConditionalExpressions: true}],
		'eslint/no-unsafe-negation': ['error', {enforceForOrderingRelations: true}],
		'eslint/no-unsafe-optional-chaining': ['error', {disallowArithmeticOperators: true}],
		'eslint/no-use-before-define': ['error', {classes: true, functions: true, typedefs: false, variables: true}],
		'eslint/no-warning-comments': ['error', {location: 'anywhere'}],
		'eslint/one-var': ['error', 'never'],
		'eslint/prefer-regex-literals': ['error', {disallowRedundantWrapping: true}],
		'eslint/preserve-caught-error': ['error', {requireCatchParameter: true}],
		'import/extensions': ['error', 'always', {ignorePackages: true}],
		'import/no-commonjs': ['error', {allowConditionalRequire: false}],
		'import/no-unassigned-import': ['error', {allow: ['**/*.css']}],
		'node/callback-return': ['error', ['callback', 'cb', 'done', 'resume']],
		'node/no-top-level-await': ['error', {ignoreBin: false}],
		'typescript/ban-ts-comment': [
			'error',
			{'ts-check': true, 'ts-expect-error': true, 'ts-ignore': true, 'ts-nocheck': true}
		],
		'typescript/consistent-type-assertions': [
			'error',
			{arrayLiteralTypeAssertions: 'never', assertionStyle: 'never', objectLiteralTypeAssertions: 'never'}
		],
		'typescript/consistent-type-imports': ['error', {fixStyle: 'separate-type-imports', prefer: 'type-imports'}],
		'typescript/explicit-member-accessibility': ['error', {accessibility: 'no-public'}],
		'typescript/no-confusing-void-expression': ['error', {ignoreVoidReturningFunctions: true}],
		'typescript/no-namespace': ['error', {allowDefinitionFiles: false}],
		'typescript/no-restricted-types': [
			'error',
			{
				types: {
					AbortController: 'Use Effect interruption.',
					Array: 'Use T[].',
					Date: 'Use DateTime.',
					Error: 'Use Schema.TaggedError.',
					Iterable: 'Use T[].',
					Map: MAP_MESSAGE,
					Promise: 'Use Effect.',
					ReadonlyArray: 'Use readonly T[].',
					ReadonlyMap: MAP_MESSAGE,
					ReadonlySet: SET_MESSAGE,
					Set: SET_MESSAGE
				}
			}
		],
		'typescript/no-this-alias': ['error', {allowDestructuring: false}],
		'typescript/prefer-nullish-coalescing': ['error', {ignoreTernaryTests: false}],
		'typescript/restrict-plus-operands': [
			'error',
			{
				allowAny: false,
				allowBoolean: false,
				allowNullish: false,
				allowNumberAndString: false,
				allowRegExp: false,
				skipCompoundAssignments: false
			}
		],
		'typescript/strict-boolean-expressions': [
			'error',
			{
				allowAny: false,
				allowNullableBoolean: false,
				allowNullableEnum: false,
				allowNullableNumber: false,
				allowNullableObject: false,
				allowNullableString: false,
				allowNumber: false,
				allowString: false
			}
		],
		'typescript/triple-slash-reference': ['error', {lib: 'never', path: 'never', types: 'never'}],
		'unicorn/filename-case': ['error', {multipleFileExtensions: false}],
		'vite-plus/prefer-vite-plus-imports': 'error',
		'vite-plus/vitest-matcher-types': 'error',
		'vitest/consistent-test-it': ['error', {fn: 'it', withinDescribe: 'it'}]
	}
}

const plugin: Plugin = definePlugin({meta: {name: '@deslop/lint'}, rules: RULES})

// oxlint-disable-next-line import/no-default-export -- Oxlint loads a JS plugin through the module's default export.
export default plugin
