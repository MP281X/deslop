import {Array, Number, Option, Predicate, pipe} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {containsNode, isFunction, matches, memberName, returnedExpression, variableFromScope} from '#lib/ast.ts'
import {effectImport, importedMember} from '#lib/imports.ts'
import {isFilteredCount, lengthTest} from '#lib/length.ts'
import {operation} from '#lib/operation.ts'
import {argumentsText, composedSteps} from '#lib/pipeline.ts'
import {isNumber, sameText} from '#lib/string-shapes.ts'

// `total + amount` or `amount + total`, with `amount` never reading `total`: the amount one step adds.
function addedTo(context: Context, body: ESTree.Node, totalName: string) {
	if (body.type !== 'BinaryExpression' || body.operator !== '+') return Option.none<ESTree.Node>()
	function isTotal(node: ESTree.Node) {
		return node.type === 'Identifier' && node.name === totalName
	}
	return pipe(
		body.right,
		Option.liftPredicate(() => isTotal(body.left)),
		Option.orElse(() => Option.liftPredicate(body.left, () => isTotal(body.right))),
		Option.filter(added => !containsNode({context, matches: isTotal, node: added, throughFunctions: true}))
	)
}

// `(total, item) => total + amount`: one addition per item, which Number.sumAll makes from 0 in the same order; a literal amount is a count, which Array.length says instead, so it is no summand.
function summand(context: Context, callback: ESTree.Node) {
	if (callback.type !== 'ArrowFunctionExpression' || callback.params.length !== 2) return Option.none()
	const total = callback.params[0]
	const item = callback.params[1]
	if (total?.type !== 'Identifier' || item?.type !== 'Identifier') return Option.none()
	return pipe(
		addedTo(context, callback.body, total.name),
		Option.filter(added => added.type !== 'Literal'),
		Option.map(added => ({amount: added, item: item.name}))
	)
}

// A holder made with `MutableRef.make(0)`.
function madeFromZero(context: Context, reference: ESTree.IdentifierReference) {
	return Option.exists(
		variableFromScope({name: reference.name, scope: context.sourceCode.getScope(reference)}),
		variable =>
			Array.some(
				variable.defs,
				definition =>
					definition.node.type === 'VariableDeclarator' &&
					definition.node.init?.type === 'CallExpression' &&
					definition.node.init.callee.type !== 'Super' &&
					importedMember({
						context,
						importedName: 'MutableRef',
						node: definition.node.init.callee,
						propertyName: 'make'
					}) &&
					Predicate.isTupleOf(definition.node.init.arguments, 1) &&
					isNumber(0, definition.node.init.arguments[0])
			)
	)
}

// What runs a node as its whole body: through its expression statement and a block holding only it.
function holderOf(node: ESTree.Node): Option.Option<ESTree.Node> {
	if (node.parent?.type === 'ExpressionStatement') return holderOf(node.parent)
	if (node.parent?.type === 'BlockStatement' && node.parent.body.length === 1) return holderOf(node.parent)
	return Option.fromNullishOr(node.parent)
}

// The call is the whole step of a `for…of` loop or of an `Array.forEach` or `forEach` callback.
function isLoopStep(node: ESTree.CallExpression) {
	return Option.exists(holderOf(node), holder => {
		if (holder.type === 'ForOfStatement') return !holder.await
		return (
			isFunction(holder) &&
			holder.parent?.type === 'CallExpression' &&
			holder.parent.callee.type === 'MemberExpression' &&
			Option.contains(memberName(holder.parent.callee), 'forEach')
		)
	})
}

// `MutableRef.update(total, count => count + amount)` as a loop's whole step, into a holder made from 0: a running total.
export function runningTotal(context: Context, value: ESTree.Node) {
	if (value.type !== 'CallExpression') return []
	const node = value
	if (
		node.callee.type === 'Super' ||
		!importedMember({context, importedName: 'MutableRef', node: node.callee, propertyName: 'update'}) ||
		node.arguments.length !== 2
	) {
		return []
	}
	const reference = node.arguments[0]
	const callback = node.arguments[1]
	if (reference?.type !== 'Identifier' || callback?.type !== 'ArrowFunctionExpression') return []
	const total = callback.params[0]
	if (callback.params.length !== 1 || total?.type !== 'Identifier') return []
	if (
		Option.isSome(addedTo(context, callback.body, total.name)) &&
		madeFromZero(context, reference) &&
		isLoopStep(node)
	) {
		return operation('Number.sumAll of mapped amounts, or Array.countBy', 'a running total in a MutableRef', node)
	}
	return []
}

export function sum(context: Context, value: ESTree.Node) {
	if (value.type !== 'CallExpression') return []
	const node = value
	if (
		node.callee.type === 'Super' ||
		!importedMember({context, importedName: 'Array', node: node.callee, propertyName: 'reduce'})
	) {
		return []
	}
	if (!Number.between(node.arguments.length, {maximum: 3, minimum: 2})) return []
	// The seed and the callback close both forms: `Array.reduce(items, 0, add)` and the curried `Array.reduce(0, add)`.
	const seed = Array.get(node.arguments, node.arguments.length - 2)
	const callback = node.arguments[node.arguments.length - 1]
	if (!Option.exists(seed, found => isNumber(0, found)) || Predicate.isUndefined(callback)) return []
	return Option.match(summand(context, callback), {
		onNone: () => [],
		onSome: found => {
			const items = node.arguments[0]
			// A curried step in a pipe has no one-step replacement, so only the data-first form is rewritten.
			if (node.arguments.length === 2 || Predicate.isUndefined(items)) {
				return operation('Number.sumAll of mapped amounts', 'adding them in a reduce from 0', node)
			}
			return operation('Number.sumAll of mapped amounts', 'adding them in a reduce from 0', node, {
				fix: fixer =>
					pipe(
						effectImport({context, fixer, name: 'Number', node}),
						Option.map(imports =>
							Array.append(
								imports,
								fixer.replaceText(
									node,
									`Number.sumAll(Array.map(${context.sourceCode.getText(items)}, ${found.item} => ${context.sourceCode.getText(found.amount)}))`
								)
							)
						),
						Option.getOrElse(() => [])
					)
			})
		}
	})
}

export function emptiness(context: Context, node: ESTree.Node) {
	if (
		node.type !== 'BinaryExpression' ||
		node.left.type !== 'MemberExpression' ||
		!Option.contains(memberName(node.left), 'length') ||
		isFilteredCount({context, node: node.left})
	) {
		return []
	}
	return Option.match(lengthTest(node), {
		onNone: () => [],
		onSome: test => {
			if (test === 'empty') {
				return operation(
					'Array.isArrayEmpty, Array.isReadonlyArrayEmpty or String.isEmpty',
					'comparing a length with zero',
					node
				)
			}
			return operation(
				'Array.isArrayNonEmpty, Array.isReadonlyArrayNonEmpty or String.isNonEmpty',
				'comparing a length with zero',
				node
			)
		}
	})
}

const isSort = matches(/^sort(?:By|With)?$/u)

const isEmptinessTest = matches(/^is(?:Readonly)?Array(?:Non)?Empty$/u)

export function intermediate(context: Context, node: ESTree.Node) {
	if (node.type !== 'CallExpression') return []
	return Array.flatMap(composedSteps(context, node), composition => {
		if (composition.inner.module !== 'Array' || composition.outer.module !== 'Array') return []
		if (isSort(composition.inner.name) && Array.contains(['head', 'headNonEmpty'], composition.outer.name)) {
			return operation('Array.min', 'sorting every item to read the first', composition.report)
		}
		if (composition.inner.name !== 'filter') return []
		const first = composition.outer.name === 'head'
		if (!first && !isEmptinessTest(composition.outer.name)) return []
		const name = first ? 'findFirst' : 'some'
		const negate = !first && !Array.contains(['isArrayNonEmpty', 'isReadonlyArrayNonEmpty'], composition.outer.name)
		return operation(`Array.${name}`, 'filtering every item when one match is enough', composition.report, {
			fix: fixer => {
				if (negate && !composition.nested) return []
				return Option.match(composition.inner.call, {
					onNone: () => [],
					onSome: call => [
						fixer.replaceTextRange(
							[composition.start, composition.end],
							`${negate ? '!' : ''}Array.${name}(${argumentsText(context, call)})`
						)
					]
				})
			}
		})
	})
}

export function collectionRead(context: Context, node: ESTree.Node) {
	if (node.type !== 'MemberExpression') return []
	if (isFilteredCount({context, node})) {
		if (
			node.parent.type === 'BinaryExpression' &&
			node.parent.left === node &&
			Option.isSome(lengthTest(node.parent))
		) {
			return operation('Array.some', 'building a filtered array that is not consumed', node)
		}
		return operation('Array.countBy', 'building a filtered array that is not consumed', node)
	}
	if (
		!node.computed ||
		!isNumber(0, node.property) ||
		node.object.type !== 'CallExpression' ||
		node.object.callee.type !== 'MemberExpression' ||
		!importedMember({context, importedName: 'Array', node: node.object.callee})
	) {
		return []
	}
	const name = memberName(node.object.callee)
	if (Option.contains(name, 'filter')) {
		return operation('Array.findFirst', 'filtering every item to read the first', node)
	}
	if (Option.exists(name, isSort)) return operation('Array.min', 'sorting every item to read the first', node)
	return []
}

export function maximum(context: Context, node: ESTree.Node) {
	if (
		node.type !== 'CallExpression' ||
		node.callee.type === 'Super' ||
		!importedMember({context, importedName: 'Array', node: node.callee, propertyName: 'reduce'})
	) {
		return []
	}
	const callback = Array.last(node.arguments)
	if (!Option.exists(callback, isFunction)) return []
	return Option.match(callback, {
		onNone: () => [],
		onSome: fn => {
			if (
				fn.type !== 'ArrowFunctionExpression' &&
				fn.type !== 'FunctionExpression' &&
				fn.type !== 'FunctionDeclaration'
			) {
				return []
			}
			const body = returnedExpression(fn)
			if (
				body?.type !== 'CallExpression' ||
				body.callee.type !== 'MemberExpression' ||
				!Option.contains(memberName(body.callee), 'max') ||
				body.arguments.length !== 2 ||
				fn.params.length !== 2 ||
				!Array.every(fn.params, parameter => parameter.type === 'Identifier')
			) {
				return []
			}
			if (!(
				(body.callee.object.type === 'Identifier' && body.callee.object.name === 'Math') ||
				importedMember({context, importedName: 'Number', node: body.callee})
			)) {
				return []
			}
			if (
				!Array.every(fn.params, parameter =>
					Array.some(body.arguments, argument => sameText(context, parameter, argument))
				)
			) {
				return []
			}
			return operation(
				'pipe(items, Array.prepend(seed), Array.max(Order.Number)) for finite numbers',
				'a maximum by hand',
				node
			)
		}
	})
}
