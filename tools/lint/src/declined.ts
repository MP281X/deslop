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
			'eslint/sort-imports',
			'import/exports-last',
			'import/group-exports',
			'import/max-dependencies',
			'import/no-named-export',
			'import/prefer-default-export',
			'unicorn/max-nested-calls',
			'unicorn/number-literal-case'
		],
	'An enabled rule or the compiler already owns the choice, and two would report one mistake twice or contradict each other.':
		[
			'effecttsgo/prefer-namespace-import',
			'eslint/complexity',
			'eslint/no-console',
			'eslint/no-duplicate-imports',
			'eslint/no-redeclare',
			'eslint/no-ternary',
			'eslint/no-undef',
			'eslint/no-unused-vars',
			'eslint/prefer-const',
			'eslint/require-await',
			'oxc/no-async-await',
			'typescript/ban-types',
			'typescript/consistent-return',
			'typescript/consistent-type-definitions',
			'typescript/prefer-includes',
			'typescript/prefer-string-starts-ends-with',
			'typescript/require-await',
			'unicorn/no-negated-condition',
			'unicorn/no-nested-ternary',
			'unicorn/prefer-export-from',
			'unicorn/prefer-global-this',
			'unicorn/prefer-includes',
			'unicorn/prefer-string-starts-ends-with',
			'vitest/padding-around-after-all-blocks',
			'vitest/padding-around-after-each-blocks',
			'vitest/padding-around-before-all-blocks',
			'vitest/padding-around-before-each-blocks',
			'vitest/padding-around-describe-blocks',
			'vitest/padding-around-expect-groups',
			'vitest/padding-around-test-blocks',
			'vitest/prefer-called-once',
			'vitest/prefer-describe-function-title',
			'vitest/prefer-to-be-truthy'
		],
	'App services expose Effect UI, RPC and SQL types within the workspace, and an app operation has a single call form.':
		[
			'effecttsgo/api-stability-leak',
			'effecttsgo/experimental-api-usage',
			'effecttsgo/unstable-api-usage',
			'effecttsgo/missing-pipeable-signature'
		],
	'Binding every yield to a const adds a name per value.': ['effecttsgo/yield-in-call-argument'],
	"Effect's own idioms trip it: undefined from Option.getOrUndefined, Effect<void>, spreads that copy instead of changing a value, optional chains, inferred return types and class-based schemas and errors.":
		[
			'eslint/no-undefined',
			'eslint/prefer-destructuring',
			'oxc/no-map-spread',
			'oxc/no-optional-chaining',
			'oxc/no-rest-spread-properties',
			'typescript/explicit-function-return-type',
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
			'unicorn/no-array-callback-reference',
			'unicorn/no-array-for-each',
			'unicorn/no-array-method-this-argument',
			'unicorn/no-array-reduce',
			'unicorn/no-array-sort',
			'unicorn/prefer-string-raw'
		],
	'It targets scripts and other runtimes; every file here is a module, a server runs on Node, and Effect wraps its callbacks.':
		['import/no-nodejs-modules', 'import/unambiguous', 'node/no-sync'],
	'Its automatic fix changes what runs, as calls move or merge or a value made on each call is made once, or an id with a dot becomes another selector, or writes what another rule forbids, such as `delete node.dataset.x`. Our own sort-keys only reports.':
		[
			'eslint/sort-keys',
			'unicorn/prefer-dom-node-dataset',
			'unicorn/prefer-query-selector',
			'unicorn/prefer-single-call'
		],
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
	]
}
