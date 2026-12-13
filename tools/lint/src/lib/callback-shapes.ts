import {Array, Option, Predicate, Record, String, pipe} from 'effect'

import type {Context, ESTree, Fixer} from 'vite-plus/lint/plugins'

import {memberName} from '#lib/ast.ts'
import {droppedEffectImports, effectImport, importedMember} from '#lib/imports.ts'
import {operation} from '#lib/operation.ts'
import {argumentsText, composedSteps, pipelineOf} from '#lib/pipeline.ts'

// The Effect functions that call their callback with the item first, its type already fixed by the data, so a generic callback such as Struct.get infers from it.
const ITEM_CALLBACKS: Record.ReadonlyRecord<string, readonly string[]> = {
	Array: ['countBy', 'every', 'filter', 'findFirst', 'findLast', 'flatMap', 'groupBy', 'map', 'some', 'sortWith'],
	Effect: ['map'],
	Option: ['exists', 'filter', 'flatMap', 'flatMapNullishOr', 'map'],
	Record: ['fromIterableBy', 'map'],
	Result: ['flatMap', 'map'],
	Stream: ['map']
}

// The constructor a flatMap callback wraps its one result in, which map applies itself.
const SINGLE_WRAPS: Record.ReadonlyRecord<string, string> = {Option: 'some', Result: 'succeed'}

function bare(node: ESTree.Node): ESTree.Node {
	if (node.type === 'ParenthesizedExpression') return bare(node.expression)
	return node
}

// An expression as an arrow body: an object literal or a comma sequence needs parentheses there.
function bodyText(context: Context, node: ESTree.Node) {
	const inner = bare(node)
	const text = context.sourceCode.getText(inner)
	if (inner.type === 'ObjectExpression' || inner.type === 'SequenceExpression') return `(${text})`
	return text
}

function moduleCall(context: Context, node: ESTree.Node, module: string, names: readonly string[]) {
	if (
		node.type !== 'CallExpression' ||
		node.optional ||
		Predicate.isNotNull(node.typeArguments) ||
		node.callee.type !== 'MemberExpression' ||
		!importedMember({context, importedName: module, node: node.callee}) ||
		Array.some(node.arguments, argument => argument.type === 'SpreadElement')
	) {
		return Option.none()
	}
	const callee = node.callee
	return pipe(
		memberName(callee),
		Option.filter(name => Array.contains(names, name)),
		Option.map(name => ({call: node, callee, name}))
	)
}

// The callback a call applies to its data: the second argument of a data-first call, or the first of a pipe step; Array.sortWith takes its order after it.
function itemCallback(context: Context, call: ESTree.CallExpression) {
	const trailing =
		call.callee.type === 'MemberExpression' && Option.contains(memberName(call.callee), 'sortWith') ? 1 : 0
	if (call.arguments.length === 2 + trailing) return Option.fromNullishOr(call.arguments[1])
	if (call.arguments.length === 1 + trailing && Option.isSome(pipelineOf(context, call))) {
		return Option.fromNullishOr(call.arguments[0])
	}
	return Option.none()
}

// An arrow whose one parameter takes its type from the call around it.
function plainArrow(node: ESTree.Node): node is ESTree.ArrowFunctionExpression {
	return (
		node.type === 'ArrowFunctionExpression' &&
		!node.async &&
		node.expression &&
		Predicate.isNull(node.typeParameters) &&
		Predicate.isNull(node.returnType) &&
		Array.every(node.params, parameter => parameter.type === 'Identifier')
	)
}

function insideClass(node: ESTree.Node): boolean {
	if (Predicate.isNull(node.parent)) return false
	return node.parent.type === 'ClassBody' || insideClass(node.parent)
}

// A callback of one item that reads one named field of it; a string's length is no struct field, and a class may read its private members.
export function fieldCallback(context: Context, node: ESTree.Node) {
	if (!plainArrow(node) || node.params.length !== 1 || insideClass(node)) return []
	const parameter = node.params[0]
	const body = bare(node.body)
	if (
		parameter?.type !== 'Identifier' ||
		Predicate.isNotNull(parameter.typeAnnotation) ||
		body.type !== 'MemberExpression' ||
		body.computed ||
		body.optional ||
		body.property.type !== 'Identifier' ||
		body.property.name === 'length' ||
		body.object.type !== 'Identifier' ||
		body.object.name !== parameter.name ||
		node.parent.type !== 'CallExpression'
	) {
		return []
	}
	const call = node.parent
	const field = body.property.name
	if (
		!Array.some(Record.toEntries(ITEM_CALLBACKS), entry =>
			Option.isSome(moduleCall(context, call, entry[0], entry[1]))
		) ||
		!Option.contains(itemCallback(context, call), node)
	) {
		return []
	}
	return operation(`Struct.get('${field}')`, 'a callback that reads one field', node, {
		fix: fixer =>
			Option.match(effectImport({context, fixer, name: 'Struct', node}), {
				onNone: () => [],
				onSome: imports => Array.append(imports, fixer.replaceText(node, `Struct.get('${field}')`))
			})
	})
}

// `[key, item] as const` returned from a function: Tuple.make keeps the literal element types without the cast.
export function constTuple(context: Context, node: ESTree.Node) {
	if (
		node.type !== 'TSAsExpression' ||
		node.typeAnnotation.type !== 'TSTypeReference' ||
		node.typeAnnotation.typeName.type !== 'Identifier' ||
		node.typeAnnotation.typeName.name !== 'const' ||
		node.expression.type !== 'ArrayExpression' ||
		node.expression.elements.length < 2 ||
		!Array.every(
			node.expression.elements,
			element => Predicate.isNotNull(element) && element.type !== 'SpreadElement'
		) ||
		!(
			(node.parent.type === 'ArrowFunctionExpression' && node.parent.body === node) ||
			node.parent.type === 'ReturnStatement'
		)
	) {
		return []
	}
	const elements = node.expression.elements
	return operation('Tuple.make', 'an array literal cast as const', node, {
		fix: fixer =>
			Option.match(effectImport({context, fixer, name: 'Tuple', node}), {
				onNone: () => [],
				onSome: imports =>
					Array.append(
						imports,
						fixer.replaceText(
							node,
							`Tuple.make(${pipe(
								elements,
								Array.map(element => context.sourceCode.getText(element)),
								Array.join(', ')
							)})`
						)
					)
			})
	})
}

// Renames the called function and replaces the callback's body, keeping the data and the parameters.
function renamedCall(input: {
	body: ESTree.Node
	callee: ESTree.MemberExpression
	fixer: Fixer
	name: string
	text: string
}) {
	return [
		input.fixer.replaceText(input.callee.property, input.callee.computed ? `'${input.name}'` : input.name),
		input.fixer.replaceText(input.body, input.text)
	]
}

// Option.flatMap whose callback only wraps a nullable value.
export function nullishFlatMap(context: Context, node: ESTree.Node) {
	return pipe(
		moduleCall(context, node, 'Option', ['flatMap']),
		Option.flatMap(found =>
			pipe(
				itemCallback(context, found.call),
				Option.filter(plainArrow),
				Option.flatMap(callback => {
					const body = bare(callback.body)
					const value = body.type === 'CallExpression' ? body.arguments[0] : undefined
					if (
						body.type !== 'CallExpression' ||
						body.arguments.length !== 1 ||
						Predicate.isUndefined(value) ||
						value.type === 'SpreadElement' ||
						Option.isNone(moduleCall(context, body, 'Option', ['fromNullishOr']))
					) {
						return Option.none()
					}
					return Option.some(
						operation('Option.flatMapNullishOr', 'Option.flatMap into Option.fromNullishOr', node, {
							fix: fixer =>
								renamedCall({
									body: callback.body,
									callee: found.callee,
									fixer,
									name: 'flatMapNullishOr',
									text: bodyText(context, value)
								})
						})
					)
				})
			)
		),
		Option.getOrElse(() => [])
	)
}

// The one value a flatMap callback wraps: `[value]`, `Option.some(value)` or `Result.succeed(value)`.
function singleWrapped(context: Context, module: string, body: ESTree.Node) {
	if (module === 'Array') {
		if (body.type !== 'ArrayExpression' || body.elements.length !== 1) return Option.none()
		return Option.filter(Option.fromNullishOr(body.elements[0]), element => element.type !== 'SpreadElement')
	}
	const wrap = SINGLE_WRAPS[module]
	if (Predicate.isUndefined(wrap) || body.type !== 'CallExpression' || body.arguments.length !== 1) return Option.none()
	return pipe(
		moduleCall(context, body, module, [wrap]),
		Option.flatMapNullishOr(() => body.arguments[0]),
		Option.filter(argument => argument.type !== 'SpreadElement')
	)
}

// A flatMap whose callback always returns exactly one value.
export function singleFlatMap(context: Context, node: ESTree.Node) {
	return pipe(
		Option.Do,
		Option.bind('found', () =>
			Array.findFirst(['Array', 'Option', 'Result'], module =>
				Option.map(moduleCall(context, node, module, ['flatMap']), found => ({...found, module}))
			)
		),
		Option.bind('callback', parts => Option.filter(itemCallback(context, parts.found.call), plainArrow)),
		Option.bind('value', parts => singleWrapped(context, parts.found.module, bare(parts.callback.body))),
		Option.match({
			onNone: () => [],
			onSome: parts =>
				operation(`${parts.found.module}.map`, `${parts.found.module}.flatMap returning one wrapped value`, node, {
					fix: fixer =>
						renamedCall({
							body: parts.callback.body,
							callee: parts.found.callee,
							fixer,
							name: 'map',
							text: bodyText(context, parts.value)
						})
				})
		})
	)
}

// Record.fromIterableWith whose callback pairs a key with the item itself.
export function keyedRecord(context: Context, node: ESTree.Node) {
	return pipe(
		moduleCall(context, node, 'Record', ['fromIterableWith']),
		Option.flatMap(found =>
			pipe(
				itemCallback(context, found.call),
				Option.filter(plainArrow),
				Option.flatMap(callback => {
					const parameter = callback.params[0]
					const body = bare(callback.body)
					const pair = body.type === 'TSAsExpression' ? body.expression : body
					if (
						callback.params.length !== 1 ||
						parameter?.type !== 'Identifier' ||
						pair.type !== 'ArrayExpression' ||
						pair.elements.length !== 2
					) {
						return Option.none()
					}
					const key = pair.elements[0]
					const value = pair.elements[1]
					if (
						Predicate.isNullish(key) ||
						key.type === 'SpreadElement' ||
						value?.type !== 'Identifier' ||
						value.name !== parameter.name
					) {
						return Option.none()
					}
					return Option.some(
						operation('Record.fromIterableBy', 'pairing each item with its own key', node, {
							fix: fixer =>
								renamedCall({
									body: callback.body,
									callee: found.callee,
									fixer,
									name: 'fromIterableBy',
									text: bodyText(context, key)
								})
						})
					)
				})
			)
		),
		Option.getOrElse(() => [])
	)
}

// The projection without its one parameter's annotation, which Order.mapInput needs and sortWith infers from the items.
function projectionText(context: Context, node: ESTree.Node) {
	const text = context.sourceCode.getText(node)
	if (!plainArrow(node) || node.params.length !== 1) return text
	const parameter = node.params[0]
	if (parameter?.type !== 'Identifier' || Predicate.isNullish(parameter.typeAnnotation)) return text
	return `${String.slice(text, 0, parameter.typeAnnotation.range[0] - node.range[0])}${String.slice(text, parameter.typeAnnotation.range[1] - node.range[0])}`
}

// Array.sort by Order.mapInput: sortWith takes the projection and the order, and infers the projection's input from the items.
export function projectedSort(context: Context, node: ESTree.Node) {
	return pipe(
		moduleCall(context, node, 'Array', ['sort']),
		Option.flatMap(found => {
			const items = found.call.arguments.length === 2 ? found.call.arguments[0] : undefined
			if (found.call.arguments.length === 1 && Option.isNone(pipelineOf(context, found.call))) return Option.none()
			return pipe(
				Array.last(found.call.arguments),
				Option.flatMap(order => moduleCall(context, order, 'Order', ['mapInput'])),
				Option.filter(projection => projection.call.arguments.length === 2),
				Option.map(projection =>
					operation('Array.sortWith', 'sorting by Order.mapInput', node, {
						fix: fixer => {
							const order = projection.call.arguments[0]
							const project = projection.call.arguments[1]
							if (Predicate.isUndefined(order) || Predicate.isUndefined(project)) return []
							const args = pipe(
								[
									Option.map(Option.fromNullishOr(items), argument => context.sourceCode.getText(argument)),
									Option.some(projectionText(context, project)),
									Option.some(context.sourceCode.getText(order))
								],
								Array.getSomes,
								Array.join(', ')
							)
							return [
								...droppedEffectImports({context, dropped: [projection.callee.object], fixer}),
								fixer.replaceText(found.call, `Array.sortWith(${args})`)
							]
						}
					})
				)
			)
		}),
		Option.getOrElse(() => [])
	)
}

// Flattening what a map just built: flatMap builds the flat result directly.
export function flattenedMap(context: Context, node: ESTree.Node) {
	if (node.type !== 'CallExpression') return []
	return Array.flatMap(composedSteps(context, node), composition => {
		if (
			composition.inner.module !== composition.outer.module ||
			!Array.contains(['Array', 'Option'], composition.inner.module) ||
			composition.inner.name !== 'map' ||
			composition.outer.name !== 'flatten' ||
			Array.isArrayNonEmpty(composition.outer.operands)
		) {
			return []
		}
		const module = composition.inner.module
		return operation(`${module}.flatMap`, `${module}.flatten after ${module}.map`, composition.report, {
			fix: fixer =>
				Option.match(composition.inner.call, {
					onNone: () => [],
					onSome: call => {
						// A nested call carries its data; an adjacent pipe step takes it from the pipe.
						if (call.arguments.length !== (composition.nested ? 2 : 1) || composition.inner.node !== call) return []
						return [
							fixer.replaceTextRange(
								[composition.start, composition.end],
								`${module}.flatMap(${argumentsText(context, call)})`
							)
						]
					}
				})
		})
	})
}
