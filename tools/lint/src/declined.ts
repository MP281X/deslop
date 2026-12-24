// Every category is on, so an upgrade turns its new rules on too. These are the rules this codebase leaves off, under the reason that rules them out.
export const DECLINED = {
	"A name, order or length it wants is a matter of taste the formatter, name-by-kind or fallow's complexity limits settle.":
		[
			'eslint/capitalized-comments',
			'eslint/id-length',
			'eslint/max-classes-per-file',
			'eslint/max-lines',
			'eslint/max-lines-per-function',
			'eslint/max-statements',
			'eslint/no-magic-numbers',
			'eslint/no-underscore-dangle',
			'eslint/one-var',
			'eslint/sort-imports',
			'import/exports-last',
			'import/group-exports',
			'import/max-dependencies',
			'import/no-named-export',
			'import/prefer-default-export',
			'unicorn/escape-case',
			'unicorn/max-nested-calls',
			'unicorn/no-hex-escape',
			'unicorn/number-literal-case',
			'unicorn/prefer-string-raw',
			'vitest/prefer-describe-function-title'
		],
	'An enabled rule or the compiler already owns the choice, and two would report one mistake twice or contradict each other.':
		[
			'effecttsgo/prefer-namespace-import',
			'effecttsgo/strict-boolean-expressions',
			'eslint/no-console',
			'eslint/no-duplicate-imports',
			'eslint/no-implicit-globals',
			'eslint/no-redeclare',
			'eslint/no-ternary',
			'eslint/no-undef',
			'eslint/no-unused-vars',
			'eslint/prefer-const',
			'eslint/require-await',
			'import/consistent-type-specifier-style',
			'oxc/no-async-await',
			'typescript/ban-types',
			'typescript/consistent-return',
			'typescript/consistent-type-definitions',
			'typescript/require-await',
			'unicorn/no-negated-condition',
			'unicorn/no-nested-ternary',
			'unicorn/prefer-export-from',
			'unicorn/prefer-global-this',
			'unicorn/prefer-ternary',
			'vitest/prefer-called-once',
			'vitest/prefer-called-times',
			'vitest/prefer-to-be-truthy'
		],
	'App services expose Effect UI, RPC and SQL types within the workspace, and an app operation has a single call form.':
		['effecttsgo/api-stability-leak', 'effecttsgo/missing-pipeable-signature'],
	'Binding every yield to a const adds a name per value.': ['effecttsgo/yield-in-call-argument'],
	"Effect's own idioms trip it: undefined from Option.getOrUndefined, Effect<void>, spreads that copy instead of changing a value, optional chains, inferred return types and class-based schemas and errors.":
		[
			'eslint/no-template-curly-in-string',
			'eslint/no-undefined',
			'eslint/prefer-destructuring',
			'oxc/no-map-spread',
			'oxc/no-optional-chaining',
			'oxc/no-rest-spread-properties',
			'typescript/explicit-function-return-type',
			'typescript/explicit-member-accessibility',
			'typescript/explicit-module-boundary-types',
			'typescript/no-invalid-void-type',
			'typescript/prefer-readonly-parameter-types',
			'typescript/promise-function-async',
			'unicorn/no-useless-undefined',
			'unicorn/prefer-top-level-await',
			'unicorn/throw-new-error'
		],
	"It cannot tell Effect's Array, String and Number modules from the native methods it tunes, which the compiler's prefer-effect rules already replace.":
		[
			'eslint/array-callback-return',
			'typescript/prefer-includes',
			'typescript/prefer-string-starts-ends-with',
			'unicorn/no-array-callback-reference',
			'unicorn/no-array-for-each',
			'unicorn/no-array-method-this-argument',
			'unicorn/no-array-reduce',
			'unicorn/no-array-sort',
			'unicorn/prefer-code-point',
			'unicorn/prefer-includes',
			'unicorn/prefer-native-coercion-functions',
			'unicorn/prefer-string-starts-ends-with'
		],
	'It rewrites working DOM calls in the web host, with no failure it prevents.': [
		'unicorn/prefer-dom-node-dataset',
		'unicorn/prefer-query-selector'
	],
	'It targets scripts and Node callbacks; modules run in strict mode and Effect wraps the callbacks.': [
		'eslint/no-inner-declarations',
		'import/no-nodejs-modules',
		'import/unambiguous',
		'node/callback-return',
		'node/no-sync'
	],
	'Its automatic fix changes what runs: calls move or merge, or a value made on each call is made once. Our own sort-keys only reports.':
		['eslint/sort-keys', 'unicorn/prefer-single-call', 'vitest/prefer-mock-promise-shorthand'],
	'Tests import it and assert from @effect/vitest, and keep fixtures and conditions in Effect.': [
		'vitest/no-conditional-in-test',
		'vitest/no-importing-vitest-globals',
		'vitest/prefer-expect-assertions',
		'vitest/require-hook',
		'vitest/require-test-timeout',
		'vitest/require-top-level-describe'
	],
	'The entry layer installs services with their layers at startup, which it takes for a leak.': [
		'effecttsgo/no-static-layer-on-service'
	],
	'The preset turns it on for production files; a test fixture may throw on malformed example data.': [
		'effecttsgo/schema-sync'
	]
}
