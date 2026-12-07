import {Array, Record} from 'effect'

import type {OxlintConfig} from 'vite-plus/lint'
import {definePlugin} from 'vite-plus/lint/plugins'
import type {Plugin} from 'vite-plus/lint/plugins'

import {declined} from '#declined.ts'
import {effectRules} from '#effect-rules.ts'
import {RESTRICTED_PROPERTIES, restrictedGlobals, restrictedImports, restrictedSyntax} from '#restricted.ts'
import {RULES} from '#rules.ts'
import {typescriptRules} from '#typescript-rules.ts'
import {vitestRules} from '#vitest-rules.ts'

export const lint: OxlintConfig & {
	rules: {'eslint-js/no-restricted-syntax': ['error', ...{message: string; selector: string}[]]}
} = {
	categories: {
		correctness: 'off',
		nursery: 'off',
		pedantic: 'off',
		perf: 'off',
		restriction: 'off',
		style: 'off',
		suspicious: 'off'
	},
	jsPlugins: [
		{name: '@deslop/lint', specifier: import.meta.url},
		{name: 'eslint-js', specifier: import.meta.resolve('oxlint-plugin-eslint')},
		{name: 'vite-plus', specifier: import.meta.resolve('vite-plus/oxlint-plugin')}
	],
	options: {denyWarnings: true, reportUnusedDisableDirectives: 'deny', typeAware: false, typeCheck: false},
	overrides: [
		{
			files: ['**/apps/**', '**/packages/**'],
			rules: {
				'@deslop/lint/no-pass-through-name': ['error', 'strict-bindings'],
				'eslint/max-nested-callbacks': ['error', 3]
			}
		},
		{
			excludeFiles: ['**/*.test.ts'],
			files: ['**/*'],
			rules: {
				// A source file stays small enough to read whole; a test may be longer.
				'eslint/max-lines': ['error', {max: 400}],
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
			files: ['**/apps/*/src/*/handlers.ts', '**/tools/create/app/template/src/*/handlers.ts'],
			rules: {
				'eslint/no-restricted-imports': [
					'error',
					{
						paths: [
							...restrictedImports.paths,
							{
								importNames: ['Reactivity'],
								message:
									'Put the watch stream in the feature server.ts; handlers adapt the request and call the service.',
								name: 'effect/reactivity'
							}
						],
						patterns: [
							...restrictedImports.patterns,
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
				'**/apps/*/src/{app,view}.ts',
				'**/apps/*/src/*/{screen,view}.ts',
				'**/tools/create/app/template/src/{app,view}.ts',
				'**/tools/create/app/template/src/*/{screen,view}.ts'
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
		{
			excludeFiles: ['**/*.test.ts', '**/migrations.ts'],
			files: ['**/apps/*/src/**', '**/tools/create/app/template/src/**'],
			rules: {'eslint/max-params': ['error', {max: 6}]}
		},
		// Tools load a configuration, and Oxlint this plugin, through the module's default export.
		{files: ['**/*.config.ts', '**/tools/lint/src/lint.ts'], rules: {'import/no-default-export': 'off'}},
		// Effect UI native skips React Native's renderer, so iPhone code starts its timers and XHR itself.
		{
			files: ['**/src/iphone/**', '**/packages/components/src/native/**'],
			rules: {
				'import/no-unassigned-import': [
					'error',
					{allow: ['react-native/Libraries/Core/setUpTimers', 'react-native/Libraries/Core/setUpXHR']}
				]
			}
		}
	],
	plugins: ['effecttsgo', 'eslint', 'typescript', 'oxc', 'import', 'node', 'unicorn', 'vitest'],
	rules: {
		...Record.mapEntries(RULES, (_, name) => [`@deslop/lint/${name}`, 'error' as const]),
		...declined,

		...effectRules,
		'eslint/accessor-pairs': ['error', {enforceForClassMembers: true, enforceForTSTypes: true}],
		'eslint/arrow-body-style': ['error', 'as-needed'],
		'eslint/constructor-super': 'error',
		'eslint/curly': ['error', 'multi-line', 'consistent'],
		'eslint/default-param-last': 'error',
		'eslint/eqeqeq': 'error',
		'eslint/for-direction': 'error',
		'eslint/func-names': ['error', 'as-needed', {generators: 'never'}],
		'eslint/func-style': [
			'error',
			'declaration',
			{allowArrowFunctions: false, allowTypeAnnotation: false, overrides: {namedExports: 'declaration'}}
		],
		'eslint/getter-return': 'error',
		'eslint/grouped-accessor-pairs': 'error',
		'eslint/guard-for-in': 'error',
		'eslint/logical-assignment-operators': 'error',
		'eslint/new-cap': ['error', {capIsNew: false}],
		'eslint/no-alert': 'error',
		'eslint/no-await-in-loop': 'error',
		// Masking tests a flag; shifts and the other operators wrap at 32 bits.
		'eslint/no-bitwise': ['error', {allow: ['&']}],
		'eslint/no-caller': 'error',
		'eslint/no-compare-neg-zero': 'error',
		'eslint/no-cond-assign': ['error', 'always'],
		'eslint/no-constant-binary-expression': ['error', {checkRelationalComparisons: true}],
		'eslint/no-constant-condition': ['error', {checkLoops: 'all'}],
		'eslint/no-constructor-return': 'error',
		'eslint/no-continue': 'error',
		'eslint/no-control-regex': 'error',
		'eslint/no-debugger': 'error',
		'eslint/no-delete-var': 'error',
		'eslint/no-div-regex': 'error',
		'eslint/no-dupe-else-if': 'error',
		'eslint/no-else-return': ['error', {allowElseIf: false}],
		'eslint/no-empty': 'error',
		'eslint/no-empty-character-class': 'error',
		'eslint/no-empty-function': 'error',
		'eslint/no-empty-pattern': 'error',
		'eslint/no-empty-static-block': 'error',
		'eslint/no-eval': 'error',
		'eslint/no-ex-assign': 'error',
		'eslint/no-extend-native': 'error',
		'eslint/no-extra-bind': 'error',
		'eslint/no-extra-boolean-cast': 'error',
		'eslint/no-global-assign': 'error',
		'eslint/no-implicit-coercion': 'error',
		'eslint/no-implied-eval': 'error',
		'eslint/no-inline-comments': 'error',
		'eslint/no-invalid-regexp': 'error',
		'eslint/no-irregular-whitespace': 'error',
		'eslint/no-iterator': 'error',
		'eslint/no-labels': 'error',
		'eslint/no-lone-blocks': 'error',
		'eslint/no-lonely-if': 'error',
		'eslint/no-loss-of-precision': 'error',
		'eslint/no-misleading-character-class': 'error',
		'eslint/no-multi-assign': 'error',
		'eslint/no-multi-str': 'error',
		'eslint/no-negated-condition': 'error',
		'eslint/no-new': 'error',
		'eslint/no-new-func': 'error',
		'eslint/no-new-native-nonconstructor': 'error',
		'eslint/no-nonoctal-decimal-escape': 'error',
		'eslint/no-object-constructor': 'error',
		'eslint/no-param-reassign': ['error', {props: true}],
		'eslint/no-plusplus': 'error',
		'eslint/no-proto': 'error',
		'eslint/no-prototype-builtins': 'error',
		'eslint/no-regex-spaces': 'error',
		'eslint/no-restricted-globals': ['error', restrictedGlobals],
		'eslint/no-restricted-imports': ['error', restrictedImports],
		'eslint/no-restricted-properties': ['error', ...RESTRICTED_PROPERTIES],
		'eslint/no-return-assign': 'error',
		'eslint/no-script-url': 'error',
		'eslint/no-self-assign': 'error',
		'eslint/no-self-compare': 'error',
		'eslint/no-sequences': ['error', {allowInParentheses: false}],
		'eslint/no-shadow': [
			'error',
			{allow: ['Array', 'Boolean', 'Console', 'Effect', 'HashMap', 'Number', 'Option', 'Schema', 'String']}
		],
		'eslint/no-shadow-restricted-names': ['error', {reportGlobalThis: true}],
		'eslint/no-sparse-arrays': 'error',
		'eslint/no-throw-literal': 'error',
		'eslint/no-unexpected-multiline': 'error',
		'eslint/no-unmodified-loop-condition': ['error', {checkConditionalExpressions: true}],
		'eslint/no-unneeded-ternary': 'error',
		'eslint/no-unreachable-loop': 'error',
		'eslint/no-unsafe-finally': 'error',
		'eslint/no-unsafe-negation': ['error', {enforceForOrderingRelations: true}],
		'eslint/no-unsafe-optional-chaining': ['error', {disallowArithmeticOperators: true}],
		'eslint/no-unused-expressions': [
			'error',
			{
				allowShortCircuit: false,
				allowTaggedTemplates: false,
				allowTernary: false,
				enforceForJSX: true,
				ignoreDirectives: false
			}
		],
		'eslint/no-use-before-define': ['error', {classes: true, functions: true, typedefs: false, variables: true}],
		'eslint/no-useless-backreference': 'error',
		'eslint/no-useless-call': 'error',
		'eslint/no-useless-catch': 'error',
		'eslint/no-useless-computed-key': ['error', {enforceForClassMembers: true}],
		'eslint/no-useless-concat': 'error',
		'eslint/no-useless-constructor': 'error',
		'eslint/no-useless-escape': 'error',
		'eslint/no-useless-rename': 'error',
		'eslint/no-useless-return': 'error',
		'eslint/no-var': 'error',
		'eslint/no-void': 'error',
		'eslint/no-warning-comments': ['error', {location: 'anywhere'}],
		'eslint/no-with': 'error',
		'eslint/object-shorthand': 'error',
		'eslint/prefer-arrow-callback': 'error',
		'eslint/prefer-exponentiation-operator': 'error',
		'eslint/prefer-named-capture-group': 'error',
		'eslint/prefer-regex-literals': ['error', {disallowRedundantWrapping: true}],
		'eslint/prefer-rest-params': 'error',
		'eslint/prefer-spread': 'error',
		'eslint/prefer-template': 'error',
		'eslint/preserve-caught-error': ['error', {requireCatchParameter: true}],
		'eslint/require-unicode-regexp': 'error',
		'eslint/require-yield': 'error',
		'eslint/symbol-description': 'error',
		'eslint/unicode-bom': 'error',
		'eslint/valid-typeof': 'error',
		'eslint/yoda': 'error',
		'eslint-js/no-restricted-syntax': ['error', ...restrictedSyntax],
		'import/extensions': ['error', 'always', {ignorePackages: true}],
		'import/first': 'error',
		'import/newline-after-import': 'error',
		'import/no-absolute-path': 'error',
		'import/no-amd': 'error',
		'import/no-commonjs': ['error', {allowConditionalRequire: false}],
		'import/no-cycle': 'error',
		'import/no-default-export': 'error',
		'import/no-duplicates': 'error',
		'import/no-empty-named-blocks': 'error',
		'import/no-named-as-default': 'error',
		'import/no-named-as-default-member': 'error',
		'import/no-named-default': 'error',
		'import/no-namespace': 'error',
		'import/no-relative-parent-imports': 'error',
		'import/no-self-import': 'error',
		'import/no-unassigned-import': ['error', {allow: ['**/*.css']}],
		'node/no-path-concat': 'error',
		'node/no-top-level-await': ['error', {ignoreBin: false}],
		'oxc/approx-constant': 'error',
		'oxc/bad-array-method-on-arguments': 'error',
		'oxc/bad-bitwise-operator': 'error',
		'oxc/bad-char-at-comparison': 'error',
		'oxc/bad-comparison-sequence': 'error',
		'oxc/bad-match-all-arg': 'error',
		'oxc/bad-replace-all-arg': 'error',
		'oxc/branches-sharing-code': 'error',
		'oxc/const-comparisons': 'error',
		'oxc/double-comparisons': 'error',
		'oxc/erasing-op': 'error',
		'oxc/misrefactored-assign-op': 'error',
		'oxc/missing-throw': 'error',
		'oxc/no-this-in-exported-function': 'error',
		'oxc/number-arg-out-of-range': 'error',
		'oxc/only-used-in-recursion': 'error',
		'oxc/uninvoked-array-callback': 'error',
		...typescriptRules,
		'unicorn/catch-error-name': 'error',
		'unicorn/consistent-empty-array-spread': 'error',
		'unicorn/consistent-function-scoping': 'error',
		'unicorn/consistent-template-literal-escape': 'error',
		'unicorn/filename-case': ['error', {case: 'kebabCase', ignore: [], multipleFileExtensions: false}],
		'unicorn/no-abusive-eslint-disable': 'error',
		'unicorn/no-accessor-recursion': 'error',
		'unicorn/no-await-expression-member': 'error',
		'unicorn/no-document-cookie': 'error',
		'unicorn/no-empty-file': 'error',
		'unicorn/no-immediate-mutation': 'error',
		'unicorn/no-instanceof-builtins': 'error',
		'unicorn/no-invalid-fetch-options': 'error',
		'unicorn/no-invalid-remove-event-listener': 'error',
		'unicorn/no-negation-in-equality-check': 'error',
		'unicorn/no-new-buffer': 'error',
		'unicorn/no-null': 'error',
		'unicorn/no-object-as-default-parameter': 'error',
		'unicorn/no-process-exit': 'error',
		'unicorn/no-static-only-class': 'error',
		'unicorn/no-thenable': 'error',
		'unicorn/no-typeof-undefined': 'error',
		'unicorn/no-unnecessary-await': 'error',
		'unicorn/no-unreadable-array-destructuring': 'error',
		'unicorn/no-unreadable-iife': 'error',
		'unicorn/no-useless-fallback-in-spread': 'error',
		'unicorn/no-useless-iterator-to-array': 'error',
		'unicorn/no-useless-spread': 'error',
		'unicorn/numeric-separators-style': 'error',
		'unicorn/prefer-add-event-listener': 'error',
		'unicorn/prefer-bigint-literals': 'error',
		'unicorn/prefer-blob-reading-methods': 'error',
		'unicorn/prefer-class-fields': 'error',
		'unicorn/prefer-classlist-toggle': 'error',
		'unicorn/prefer-dom-node-append': 'error',
		'unicorn/prefer-dom-node-remove': 'error',
		'unicorn/prefer-dom-node-text-content': 'error',
		// A module may expose a name it uses itself; no-barrel-module rejects forwarding one it does not.
		'unicorn/prefer-export-from': ['error', {checkUsedVariables: false}],
		'unicorn/prefer-import-meta-properties': 'error',
		'unicorn/prefer-keyboard-event-key': 'error',
		'unicorn/prefer-modern-dom-apis': 'error',
		'unicorn/prefer-node-protocol': 'error',
		'unicorn/prefer-optional-catch-binding': 'error',
		// The compiler's preferEffectString moves native string methods to Effect's String, whose replace with a global pattern this still turns into replaceAll.
		'unicorn/prefer-string-replace-all': 'error',
		'unicorn/prefer-string-slice': 'error',
		'unicorn/prefer-string-trim-start-end': 'error',
		'unicorn/require-array-join-separator': 'error',
		'unicorn/require-module-attributes': 'error',
		'unicorn/require-module-specifiers': 'error',
		'unicorn/require-number-to-fixed-digits-argument': 'error',
		'unicorn/require-post-message-target-origin': 'error',
		'unicorn/text-encoding-identifier-case': ['error', {}],
		'vite-plus/prefer-vite-plus-imports': 'error',
		...vitestRules
	}
}

const plugin: Plugin = definePlugin({meta: {name: '@deslop/lint'}, rules: RULES})

export default plugin
