import {Array, Record} from 'effect'

// Every rule of the enabled plugins that the preset leaves off, under the reason that rules it out; the inventory test fails on a rule listed nowhere.
const DECLINED = [
	{
		reason: 'The TypeScript checker already rejects it.',
		rules: [
			'eslint/array-callback-return',
			'eslint/no-class-assign',
			'eslint/no-const-assign',
			'eslint/no-dupe-class-members',
			'eslint/no-dupe-keys',
			'eslint/no-func-assign',
			'eslint/no-implicit-globals',
			'eslint/no-import-assign',
			'eslint/no-obj-calls',
			'eslint/no-redeclare',
			'eslint/no-setter-return',
			'eslint/no-this-before-super',
			'eslint/no-undef',
			'eslint/no-unreachable',
			'eslint/no-unused-private-class-members',
			'eslint/no-unused-vars',
			'eslint/use-isnan',
			'import/default',
			'import/export',
			'import/named',
			'import/namespace',
			'oxc/bad-object-literal-comparison',
			'typescript/consistent-return',
			'typescript/no-implied-eval',
			'typescript/no-meaningless-void-operator',
			'typescript/prefer-reduce-type-parameter',
			'typescript/prefer-return-this-type'
		]
	},
	{
		reason: 'Another enabled rule bans the syntax it tunes: let and var, labels, switch, non-null and type assertions.',
		rules: [
			'eslint/block-scoped-var',
			'eslint/default-case',
			'eslint/default-case-last',
			'eslint/init-declarations',
			'eslint/no-case-declarations',
			'eslint/no-duplicate-case',
			'eslint/no-extra-label',
			'eslint/no-fallthrough',
			'eslint/no-label-var',
			'eslint/no-loop-func',
			'eslint/no-unassigned-vars',
			'eslint/no-unused-labels',
			'eslint/no-useless-assignment',
			'eslint/one-var',
			'eslint/operator-assignment',
			'eslint/prefer-const',
			'eslint/sort-vars',
			'eslint/vars-on-top',
			'import/no-mutable-exports',
			'typescript/no-confusing-non-null-assertion',
			'typescript/no-extra-non-null-assertion',
			'typescript/no-non-null-asserted-nullish-coalescing',
			'typescript/no-non-null-asserted-optional-chain',
			'typescript/no-unnecessary-type-assertion',
			'typescript/no-unsafe-type-assertion',
			'typescript/non-nullable-type-assertion-style',
			'typescript/prefer-as-const',
			'typescript/switch-exhaustiveness-check',
			'unicorn/no-useless-switch-case',
			'unicorn/switch-case-braces',
			'unicorn/switch-case-break-position'
		]
	},
	{
		reason:
			'value-choice owns the ternary: one per value choice, never nested, never an action, and an if with return for actions.',
		rules: [
			'eslint/no-nested-ternary',
			'eslint/no-ternary',
			'unicorn/no-nested-ternary',
			'unicorn/prefer-logical-operator-over-ternary',
			'unicorn/prefer-ternary'
		]
	},
	{
		reason:
			'Effect replaces the API it tunes: the Promise and Error globals, async functions, CommonJS, default exports and the console are banned.',
		rules: [
			'eslint/no-async-promise-executor',
			'eslint/no-console',
			'eslint/no-promise-executor-return',
			'eslint/no-restricted-exports',
			'eslint/prefer-promise-reject-errors',
			'eslint/require-await',
			'import/no-anonymous-default-export',
			'import/no-dynamic-require',
			'import/prefer-default-export',
			'node/global-require',
			'node/no-exports-assign',
			'node/no-mixed-requires',
			'node/no-new-require',
			'node/no-process-env',
			'oxc/no-async-await',
			'typescript/no-require-imports',
			'typescript/no-var-requires',
			'typescript/prefer-promise-reject-errors',
			'typescript/promise-function-async',
			'typescript/require-await',
			'typescript/return-await',
			'typescript/use-unknown-in-catch-callback-variable',
			'unicorn/custom-error-definition',
			'unicorn/error-message',
			'unicorn/no-anonymous-default-export',
			'unicorn/no-await-in-promise-methods',
			'unicorn/no-console-spaces',
			'unicorn/no-single-promise-in-promise-methods',
			'unicorn/no-useless-error-capture-stack-trace',
			'unicorn/no-useless-promise-resolve-reject',
			'unicorn/prefer-module',
			'unicorn/prefer-top-level-await',
			'unicorn/prefer-type-error',
			'unicorn/throw-new-error'
		]
	},
	{
		reason:
			"It cannot tell Effect's Array, String, Number and Record modules from the native methods it tunes, which the compiler's prefer-effect rules already replace.",
		rules: [
			'eslint/no-array-constructor',
			'eslint/no-new-wrappers',
			'eslint/prefer-numeric-literals',
			'eslint/prefer-object-has-own',
			'eslint/prefer-object-spread',
			'eslint/radix',
			'oxc/bad-min-max-func',
			'oxc/no-accumulating-spread',
			'oxc/no-map-spread',
			'typescript/prefer-find',
			'typescript/prefer-for-of',
			'typescript/prefer-includes',
			'typescript/prefer-regexp-exec',
			'typescript/prefer-string-starts-ends-with',
			'typescript/require-array-sort-compare',
			'unicorn/consistent-date-clone',
			'unicorn/consistent-existence-index-check',
			'unicorn/explicit-length-check',
			'unicorn/explicit-timer-delay',
			'unicorn/new-for-builtins',
			'unicorn/no-array-callback-reference',
			'unicorn/no-array-fill-with-reference-type',
			'unicorn/no-array-for-each',
			'unicorn/no-array-method-this-argument',
			'unicorn/no-array-reduce',
			'unicorn/no-array-reverse',
			'unicorn/no-array-sort',
			'unicorn/no-confusing-array-with',
			'unicorn/no-instanceof-array',
			'unicorn/no-length-as-slice-end',
			'unicorn/no-magic-array-flat-depth',
			'unicorn/no-new-array',
			'unicorn/no-unnecessary-array-flat-depth',
			'unicorn/no-unnecessary-array-splice-count',
			'unicorn/no-unnecessary-slice-end',
			'unicorn/no-useless-collection-argument',
			'unicorn/no-useless-length-check',
			'unicorn/prefer-array-find',
			'unicorn/prefer-array-flat',
			'unicorn/prefer-array-flat-map',
			'unicorn/prefer-array-index-of',
			'unicorn/prefer-array-some',
			'unicorn/prefer-at',
			'unicorn/prefer-code-point',
			'unicorn/prefer-date-now',
			'unicorn/prefer-includes',
			'unicorn/prefer-math-min-max',
			'unicorn/prefer-math-trunc',
			'unicorn/prefer-modern-math-apis',
			'unicorn/prefer-native-coercion-functions',
			'unicorn/prefer-negative-index',
			'unicorn/prefer-number-coercion',
			'unicorn/prefer-number-properties',
			'unicorn/prefer-object-from-entries',
			'unicorn/prefer-prototype-methods',
			'unicorn/prefer-reflect-apply',
			'unicorn/prefer-regexp-test',
			'unicorn/prefer-response-static-json',
			'unicorn/prefer-set-has',
			'unicorn/prefer-set-size',
			'unicorn/prefer-single-call',
			'unicorn/prefer-spread',
			'unicorn/prefer-string-starts-ends-with',
			'unicorn/prefer-structured-clone'
		]
	},
	{
		reason:
			"Effect's own idioms trip it: undefined from Option.getOrUndefined, Effect<void>, spreads, optional chains, inferred return types and class-based schemas and services.",
		rules: [
			'eslint/class-methods-use-this',
			'eslint/no-eq-null',
			'eslint/no-magic-numbers',
			'eslint/no-template-curly-in-string',
			'eslint/no-undefined',
			'eslint/prefer-destructuring',
			'oxc/no-optional-chaining',
			'oxc/no-rest-spread-properties',
			'typescript/explicit-function-return-type',
			'typescript/explicit-member-accessibility',
			'typescript/explicit-module-boundary-types',
			'typescript/no-invalid-void-type',
			'typescript/prefer-readonly-parameter-types',
			'unicorn/no-useless-undefined',
			'unicorn/prefer-default-parameters'
		]
	},
	{
		reason:
			'Another enabled rule owns the choice: no-restricted-types for T[], the declare-a-type syntax rule for interfaces, no-namespace, import/no-duplicates, no-barrel-module, no-lonely-if, no-negated-condition, no-this-alias, the restricted globalThis and the type-imports style.',
		rules: [
			'eslint/no-duplicate-imports',
			'import/consistent-type-specifier-style',
			'typescript/array-type',
			'typescript/ban-types',
			'typescript/consistent-type-definitions',
			'typescript/no-empty-interface',
			'oxc/no-barrel-file',
			'typescript/prefer-namespace-keyword',
			'typescript/prefer-ts-expect-error',
			'unicorn/no-lonely-if',
			'unicorn/no-negated-condition',
			'unicorn/no-this-assignment',
			'unicorn/prefer-global-this'
		]
	},
	{
		reason:
			'The codebase declares no enums and no parameter properties; choices are schema literals and fields are declared once.',
		rules: [
			'oxc/no-const-enum',
			'typescript/no-duplicate-enum-values',
			'typescript/no-mixed-enums',
			'typescript/no-unnecessary-parameter-property-assignment',
			'typescript/no-unsafe-enum-assignment',
			'typescript/parameter-properties',
			'typescript/prefer-enum-initializers',
			'typescript/prefer-literal-enum-member'
		]
	},
	{
		reason: 'Fallow health measures complexity and size; the line cap is max-lines alone.',
		rules: [
			'eslint/complexity',
			'eslint/max-classes-per-file',
			'eslint/max-depth',
			'eslint/max-lines-per-function',
			'eslint/max-statements',
			'import/max-dependencies',
			'unicorn/max-nested-calls'
		]
	},
	{
		reason: 'The formatter owns import order, literal case and escapes, spacing and padding.',
		rules: [
			'eslint/sort-imports',
			'import/exports-last',
			'import/group-exports',
			'unicorn/empty-brace-spaces',
			'unicorn/escape-case',
			'unicorn/no-hex-escape',
			'unicorn/no-zero-fractions',
			'unicorn/number-literal-case',
			'unicorn/prefer-string-raw',
			'unicorn/relative-url-style',
			'vitest/padding-around-after-each-blocks',
			'vitest/padding-around-all',
			'vitest/padding-around-before-all-blocks',
			'vitest/padding-around-before-each-blocks',
			'vitest/padding-around-describe-blocks',
			'vitest/padding-around-expect-groups'
		]
	},
	{
		reason:
			'Naming is checked by name-by-kind and review: these rules need a list of names, or contradict the named exports and lowercase comments the codebase writes.',
		rules: [
			'eslint/capitalized-comments',
			'eslint/func-name-matching',
			'eslint/id-denylist',
			'eslint/id-length',
			'eslint/id-match',
			'eslint/no-underscore-dangle',
			'import/no-named-export',
			'unicorn/import-style'
		]
	},
	{
		reason:
			'It targets a platform the codebase does not write for: sloppy-mode scripts, Node callbacks, Express, webpack, EventEmitter and synchronous Node APIs, which the compiler rules already ban.',
		rules: [
			'eslint/no-inner-declarations',
			'import/no-nodejs-modules',
			'import/no-webpack-loader-syntax',
			'import/unambiguous',
			'node/callback-return',
			'node/exports-style',
			'node/handle-callback-err',
			'node/no-sync',
			'oxc/no-async-endpoint-handlers',
			'unicorn/prefer-event-target',
			'unicorn/prefer-query-selector'
		]
	},
	{
		reason:
			'Tests import it, describe and assert from @effect/vitest and use no expect, mocks, snapshots or hooks; test-assertions, test-registration and test-synchronization own their shape.',
		rules: [
			'unicorn/consistent-assert',
			'vitest/max-expects',
			'vitest/no-conditional-in-test',
			'vitest/no-importing-vitest-globals',
			'vitest/no-restricted-matchers',
			'vitest/no-restricted-vi-methods',
			'vitest/no-test-prefixes',
			'vitest/no-unneeded-async-expect-function',
			'vitest/prefer-called-exactly-once-with',
			'vitest/prefer-called-once',
			'vitest/prefer-called-times',
			'vitest/prefer-called-with',
			'vitest/prefer-describe-function-title',
			'vitest/prefer-expect-assertions',
			'vitest/prefer-expect-resolves',
			'vitest/prefer-importing-vitest-globals',
			'vitest/prefer-mock-promise-shorthand',
			'vitest/prefer-mock-return-shorthand',
			'vitest/prefer-snapshot-hint',
			'vitest/prefer-spy-on',
			'vitest/prefer-to-be',
			'vitest/prefer-to-be-falsy',
			'vitest/prefer-to-be-object',
			'vitest/prefer-to-be-truthy',
			'vitest/prefer-to-have-been-called-times',
			'vitest/prefer-todo',
			'vitest/require-hook',
			'vitest/require-local-test-context-for-concurrent-snapshots',
			'vitest/require-test-timeout',
			'vitest/require-top-level-describe',
			'vitest/valid-expect-in-promise'
		]
	},
	{
		reason: 'It rewrites working DOM calls in the web host, with no failure it prevents.',
		rules: ['unicorn/prefer-dom-node-dataset', 'unicorn/prefer-query-selector']
	},
	{
		reason: 'The stack builds on unstable and experimental Effect modules by choice.',
		rules: ['effecttsgo/api-stability-leak', 'effecttsgo/experimental-api-usage', 'effecttsgo/unstable-api-usage']
	},
	{
		reason:
			'pipe-form owns pipe form: it keeps plain data such as Option and Schema in standalone pipe, and effect-call-form flattens a nested pipe only where its steps keep their evaluation order.',
		rules: ['effecttsgo/missed-pipeable-opportunity', 'effecttsgo/unnecessary-pipe-chain']
	},
	{
		reason: 'An enabled rule already owns it: typescript/strict-boolean-expressions, arrow-body-style and global-json.',
		rules: [
			'effecttsgo/prefer-schema-over-json',
			'effecttsgo/strict-boolean-expressions',
			'effecttsgo/unnecessary-arrow-block'
		]
	},
	{
		reason: "Effect modules are named imports from the 'effect' barrel, which prefer-barrel-import enforces.",
		rules: ['effecttsgo/prefer-namespace-import']
	},
	{
		reason:
			"A preset rule bans the same and accepts what Node and JSON require: no-restricted-imports lets NodeHttpServer take node:http's createServer, and no-restricted-syntax lets a Node callback succeed with null and a JSON reviver return it.",
		rules: ['effecttsgo/node-builtin-import', 'unicorn/no-null']
	},
	{
		reason: '@deslop/lint/sort-keys also sorts object types and fixes keys that carry comments or sit between spreads.',
		rules: ['eslint/sort-keys']
	},
	{
		reason:
			"It serves a library's API: dual pipeable signatures and brand type arguments on every schema class and tagged error.",
		rules: ['effecttsgo/missing-pipeable-signature', 'effecttsgo/schema-class-missing-brand']
	},
	{
		reason:
			'Outside Effect a synchronous decode is the only form, and schema-sync-in-effect covers Effect code; binding every yield to a const adds a name per value.',
		rules: ['effecttsgo/schema-sync', 'effecttsgo/yield-in-call-argument']
	}
]

export const declined = Record.fromEntries(
	Array.flatMap(DECLINED, group => Array.map(group.rules, rule => [rule, 'off' as const]))
)
