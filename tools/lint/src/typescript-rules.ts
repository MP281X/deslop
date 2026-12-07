import type {OxlintConfig} from 'vite-plus/lint'

import {MAP_MESSAGE, SET_MESSAGE} from '#restricted.ts'

export const typescriptRules = {
	'typescript/adjacent-overload-signatures': 'error',
	'typescript/await-thenable': 'error',
	'typescript/ban-ts-comment': [
		'error',
		{'ts-check': true, 'ts-expect-error': true, 'ts-ignore': true, 'ts-nocheck': true}
	],
	'typescript/ban-tslint-comment': 'error',
	'typescript/class-literal-property-style': 'error',
	'typescript/consistent-generic-constructors': 'error',
	'typescript/consistent-indexed-object-style': 'error',
	'typescript/consistent-type-assertions': [
		'error',
		{arrayLiteralTypeAssertions: 'never', assertionStyle: 'never', objectLiteralTypeAssertions: 'never'}
	],
	'typescript/consistent-type-exports': 'error',
	'typescript/consistent-type-imports': ['error', {fixStyle: 'separate-type-imports', prefer: 'type-imports'}],
	'typescript/dot-notation': 'error',
	'typescript/method-signature-style': 'error',
	'typescript/no-array-delete': 'error',
	'typescript/no-base-to-string': 'error',
	'typescript/no-confusing-void-expression': ['error', {ignoreVoidReturningFunctions: true}],
	'typescript/no-deprecated': 'error',
	'typescript/no-duplicate-type-constituents': 'error',
	'typescript/no-dynamic-delete': 'error',
	'typescript/no-empty-object-type': 'error',
	'typescript/no-explicit-any': 'error',
	'typescript/no-extraneous-class': 'error',
	'typescript/no-floating-promises': 'error',
	'typescript/no-for-in-array': 'error',
	'typescript/no-generated-empty-object-type': 'error',
	'typescript/no-import-type-side-effects': 'error',
	'typescript/no-inferrable-types': ['error', {ignoreParameters: false}],
	'typescript/no-misused-new': 'error',
	'typescript/no-misused-promises': 'error',
	'typescript/no-misused-spread': 'error',
	'typescript/no-namespace': ['error', {allowDeclarations: false, allowDefinitionFiles: false}],
	'typescript/no-non-null-assertion': 'error',
	'typescript/no-redundant-type-constituents': 'error',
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
				Set: SET_MESSAGE,
				undefined: 'Use an optional property or parameter, or let inference supply undefined.'
			}
		}
	],
	'typescript/no-this-alias': ['error', {allowDestructuring: false, allowedNames: []}],
	'typescript/no-unnecessary-boolean-literal-compare': 'error',
	'typescript/no-unnecessary-condition': 'error',
	'typescript/no-unnecessary-qualifier': 'error',
	'typescript/no-unnecessary-template-expression': 'error',
	'typescript/no-unnecessary-type-arguments': 'error',
	'typescript/no-unnecessary-type-constraint': 'error',
	'typescript/no-unnecessary-type-conversion': 'error',
	'typescript/no-unnecessary-type-parameters': 'error',
	'typescript/no-unsafe-argument': 'error',
	'typescript/no-unsafe-assignment': 'error',
	'typescript/no-unsafe-call': 'error',
	'typescript/no-unsafe-class-instance-assignment': 'error',
	'typescript/no-unsafe-declaration-merging': 'error',
	'typescript/no-unsafe-enum-comparison': 'error',
	'typescript/no-unsafe-function-type': 'error',
	'typescript/no-unsafe-member-access': 'error',
	'typescript/no-unsafe-return': 'error',
	'typescript/no-unsafe-unary-minus': 'error',
	'typescript/no-useless-default-assignment': 'error',
	'typescript/no-useless-empty-export': 'error',
	'typescript/no-wrapper-object-types': 'error',
	'typescript/only-throw-error': 'error',
	'typescript/prefer-function-type': 'error',
	'typescript/prefer-nullish-coalescing': ['error', {ignoreTernaryTests: false}],
	'typescript/prefer-optional-chain': 'error',
	'typescript/prefer-readonly': ['error', {}],
	'typescript/related-getter-setter-pairs': 'error',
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
	'typescript/restrict-template-expressions': 'error',
	'typescript/strict-boolean-expressions': [
		'error',
		// A non-empty fallback such as `name || 'missing'` is the house idiom; nullable booleans, numbers and objects stay explicit.
		{allowNullableObject: false, allowNullableString: true, allowNumber: false, allowString: true}
	],
	'typescript/strict-void-return': 'error',
	'typescript/triple-slash-reference': ['error', {lib: 'never', path: 'never', types: 'never'}],
	'typescript/unbound-method': 'error',
	'typescript/unified-signatures': 'error'
} satisfies NonNullable<OxlintConfig['rules']>
