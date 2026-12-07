import {Array, Function, MutableList, Option, Predicate, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {readsOf, returnedExpression, variableFromScope} from '#lib/ast.ts'
import {checkBinding, inlinePlan, unwrapped} from '#lib/binding-inline.ts'
import {
	exportedAlias,
	redundantConstAlias,
	reportsIndirection,
	singleUseLayerPart,
	singleUseLiteral
} from '#lib/const-alias.ts'
import {constantFunction, indirectionMessage, isExport, isIdentity} from '#lib/forwarding.ts'
import {effectImport, importedMember} from '#lib/imports.ts'
import {localForwarder, movableName, singleUseHelper} from '#lib/one-use.ts'
import {composedSteps} from '#lib/pipeline.ts'
import {inlineFixes, trivialFunction} from '#lib/trivial-function.ts'

const OPTION_WRAPS = ['fromNullOr', 'fromNullishOr', 'fromUndefinedOr', 'some']
const OPTION_UNWRAPS = ['getOrElse', 'getOrNull', 'getOrUndefined']

function identityCallback(node: ESTree.ArrowFunctionExpression) {
	return (
		!node.async &&
		node.typeParameters === null &&
		node.returnType === null &&
		node.params[0]?.type === 'Identifier' &&
		node.params[0].typeAnnotation === null &&
		node.parent.type === 'CallExpression' &&
		node.parent.callee !== node &&
		isIdentity(node)
	)
}

function constantName(node: ESTree.Node) {
	if (node.type === 'Identifier' && node.name === 'undefined') return 'constUndefined'
	if (node.type === 'Literal' && node.value === null) return 'constNull'
	if (node.type === 'Literal' && node.value === true) return 'constTrue'
	if (node.type === 'Literal' && node.value === false) return 'constFalse'
	return 'constant'
}

function fixedCallback(context: Context, node: ESTree.Function | ESTree.ArrowFunctionExpression, replacement: string) {
	context.report({
		fix: fixer => {
			if (node.parent.type === 'Property' && node.parent.method) return undefined
			return pipe(
				effectImport({context, fixer, name: 'Function', node}),
				Option.map(imports => [...imports, fixer.replaceText(node, replacement)]),
				Option.getOrElse(() => [])
			)
		},
		message: `Use ${replacement} for a fixed-value callback.`,
		node
	})
}

function primitiveReturn(node: ESTree.Node) {
	if (node.type === 'UnaryExpression') {
		return (
			Array.contains(['-', '+'], node.operator) &&
			node.argument.type === 'Literal' &&
			Predicate.isNumber(node.argument.value)
		)
	}
	return (
		node.type === 'Literal' &&
		(node.value === null ||
			Predicate.isString(node.value) ||
			Predicate.isNumber(node.value) ||
			Predicate.isBoolean(node.value) ||
			Predicate.isBigInt(node.value))
	)
}

function fixedReturn(context: Context, node: ESTree.Function | ESTree.ArrowFunctionExpression) {
	const expression = returnedExpression(node)
	if (Predicate.isNullish(expression)) {
		if (node.body?.type === 'BlockStatement' && Array.isArrayEmpty(node.body.body)) {
			return Option.some('Function.constVoid')
		}
		return Option.none<string>()
	}
	const returned = unwrapped(expression)
	const undefinedValue =
		returned.type === 'Identifier' &&
		returned.name === 'undefined' &&
		!Option.exists(variableFromScope({name: returned.name, scope: context.sourceCode.getScope(returned)}), variable =>
			Array.isArrayNonEmpty(variable.defs)
		)
	if (!primitiveReturn(returned) && !undefinedValue) return Option.none<string>()
	const replacement = constantName(returned)
	if (replacement === 'constant') return Option.some(`Function.constant(${context.sourceCode.getText(expression)})`)
	return Option.some(`Function.${replacement}`)
}

export const noPassThroughName = defineRule({
	create: context => {
		const strict = Array.contains(context.options, 'strict-bindings')
		const effects = MutableList.make<ESTree.Node>()
		const bindings = MutableList.make<ESTree.VariableDeclarator>()
		function checkFunction(node: ESTree.Function | ESTree.ArrowFunctionExpression) {
			if (strict && singleUseHelper(context, node)) {
				context.report({message: 'Inline this function at its only use; preserve its free bindings.', node})
				return
			}
			if (
				node.type !== 'FunctionDeclaration' &&
				node.parent.type !== 'MethodDefinition' &&
				!(node.parent.type === 'Property' && node.parent.kind !== 'init') &&
				!node.async &&
				!node.generator &&
				Array.isArrayEmpty(node.params)
			) {
				if (
					Option.match(fixedReturn(context, node), {
						onNone: Function.constFalse,
						onSome: replacement => {
							fixedCallback(context, node, replacement)
							return true
						}
					})
				) {
					return
				}
			}
			const callee = localForwarder(context, node)
			if (callee !== undefined) {
				context.report({message: `Pass ${callee.name} directly instead of forwarding its parameters.`, node})
			} else if ((!strict || constantFunction({context, node})) && reportsIndirection({context, node})) {
				context.report({
					fix: fixer =>
						Option.match(trivialFunction(node), {
							onNone: Array.empty,
							onSome: body =>
								inlineFixes({context, expression: body.expression, fixer, node, statement: body.statement})
						}),
					message: indirectionMessage({context, node}),
					node
				})
			} else {
				Option.map(trivialFunction(node), body =>
					context.report({
						fix: fixer => inlineFixes({context, expression: body.expression, fixer, node, statement: body.statement}),
						message: `Inline this function at every caller; its body only ${body.kind}.`,
						node
					})
				)
			}
		}
		return {
			ArrowFunctionExpression: node => {
				if (identityCallback(node) && node.parent.type === 'CallExpression') {
					const call = node.parent
					if (
						Array.some(['Array', 'Effect', 'Option'], importedName =>
							importedMember({context, importedName, node: call.callee, propertyName: 'map'})
						)
					) {
						context.report({message: 'Remove this identity map; use Array.copy if a separate array is required.', node})
						return
					}
					context.report({message: 'Pass Function.identity from effect instead of this callback.', node})
					return
				}
				checkFunction(node)
			},
			AssignmentExpression: node => MutableList.append(effects, node),
			AwaitExpression: node => MutableList.append(effects, node),
			CallExpression: node => {
				MutableList.append(effects, node)
				for (const composition of composedSteps(context, node)) {
					if (
						composition.inner.module === 'Option' &&
						composition.outer.module === 'Option' &&
						Array.contains(OPTION_WRAPS, composition.inner.name) &&
						Array.contains(OPTION_UNWRAPS, composition.outer.name)
					) {
						context.report({
							message: `Use the value itself, with ?? for a fallback; Option.${composition.outer.name} undoes Option.${composition.inner.name}.`,
							node: composition.report
						})
					}
				}
			},
			FunctionDeclaration: checkFunction,
			FunctionExpression: checkFunction,
			NewExpression: node => MutableList.append(effects, node),
			'Program:exit': () => {
				const executed = MutableList.toArray(effects)
				for (const node of MutableList.toArray(bindings)) {
					if (strict) {
						const name = movableName(context, node)
						if (name !== undefined) {
							if (Option.isSome(inlinePlan(context, node, executed))) checkBinding(context, node, executed)
							else context.report({message: 'Inline this binding at its only use in the next statement.', node: name})
						}
					} else {
						checkBinding(context, node, executed)
					}
				}
			},
			TSTypeAliasDeclaration: node => {
				if (
					node.typeAnnotation.type === 'TSTypeReference' &&
					node.typeAnnotation.typeName.type === 'Identifier' &&
					Predicate.isNullish(node.typeAnnotation.typeArguments) &&
					Predicate.isNullish(node.typeParameters)
				) {
					context.report({message: 'Use the referenced type directly; this second name is an alias.', node})
				}
			},
			TaggedTemplateExpression: node => MutableList.append(effects, node),
			UpdateExpression: node => MutableList.append(effects, node),
			VariableDeclarator: node => {
				MutableList.append(bindings, node)
				if (exportedAlias({context, node})) {
					context.report({message: 'Export the value under one name; this second name is an alias.', node})
				}
				if (strict) return

				if (
					node.id.type === 'Identifier' &&
					node.init?.type === 'CallExpression' &&
					!Option.exists(Option.fromNullishOr(node.parent.parent), isExport) &&
					(importedMember({context, importedName: 'Effect', node: node.init.callee, propertyName: 'fnUntraced'}) ||
						(node.init.callee.type === 'CallExpression' &&
							importedMember({context, importedName: 'Effect', node: node.init.callee.callee, propertyName: 'fn'})))
				) {
					const callback = node.init.arguments[0]
					if (
						callback?.type === 'FunctionExpression' &&
						callback.generator &&
						callback.returnType === null &&
						returnedExpression(callback)?.type === 'YieldExpression' &&
						Option.exists(
							readsOf({context, name: node.id.name, node}),
							reads => reads.length === 1 && reads[0]?.identifier.parent.type !== 'ExportSpecifier'
						)
					) {
						context.report({
							message: 'Write this single-step effect at its only use; the helper adds no capability.',
							node
						})
					}
				}
				if (redundantConstAlias({context, node})) {
					context.report({
						message: `Use ${context.sourceCode.getText(node.init)} directly; this name is an alias.`,
						node
					})
				}
				if (singleUseLiteral({context, node})) {
					context.report({message: 'Inline this literal at its only use site.', node})
				}
				if (singleUseLayerPart({context, node})) {
					context.report({message: 'Write this layer part where its only layer uses it.', node})
				}
			},
			YieldExpression: node => MutableList.append(effects, node)
		}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `import {Array, Function} from 'effect'
export const empty = Function.constVoid
export const signed = Function.constant(-1)
export function patterns() { return Array.makeBy(2, () => /a/gu) }`
					},
					{'sample.ts': 'export function doubleOf(value: number) { return value * 2 }'},
					{
						'sample.ts': `function healthOf(state: string) { if (state === 'running') return 'up'; return 'down' }
export function health(state: string) { return {health: healthOf(state)} }`
					},
					{
						'sample.ts': `import {Function, Option} from 'effect'
export function defaults(value: Option.Option<boolean>) { return [Option.getOrElse(value, Function.constFalse), Option.getOrElse(value, Function.constTrue), Option.getOrElse(value, Function.constNull), Option.getOrElse(value, Function.constUndefined), Option.getOrElse(value, Function.constant('')), Option.getOrElse(value, Function.constant(0))] }`
					}
				],
				fixes: [
					{
						'sample.ts': `import {Array, Number} from 'effect'

function peakOf(values: readonly number[], floor: number) {
	return Array.reduce(values, floor, Number.max)
}

export function peaks(values: readonly number[], floor: number) {
	return [peakOf(values, floor), peakOf(Array.reverse(values), floor)]
}`
					},
					{
						'sample.ts': `export const empty = () => {}
export const signed = () => -1`
					},
					{'sample.ts': 'export function doubleOf(value: number) { const doubled = value * 2; return doubled }'},
					{
						'sample.ts': `import {Option} from 'effect'
export function defaults(value: Option.Option<boolean>) { return [Option.getOrElse(value, () => false), Option.getOrElse(value, () => true), Option.getOrElse(value, () => null), Option.getOrElse(value, () => undefined), Option.getOrElse(value, () => ''), Option.getOrElse(value, () => 0)] }`
					}
				]
			}
		},
		fixable: 'code',
		schema: [{enum: ['strict-bindings']}],
		type: 'problem'
	}
})
