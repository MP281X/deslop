import {Array, Option, Record, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {childNodes, isFunction} from '#lib/ast.ts'
import {nullish, optionRead, subject, typeGuard, typeTest} from '#lib/guard-shapes.ts'
import {importedMember} from '#lib/imports.ts'
import {operation} from '#lib/operation.ts'
import type {Operation} from '#lib/operation.ts'
import {argumentsText} from '#lib/pipeline.ts'
import {concatenation, propertyTest, sameText} from '#lib/string-shapes.ts'
import {collectionRead, emptiness, intermediate, maximum, runningTotal, sum} from '#lib/total-shapes.ts'

type Shape = (context: Context, node: ESTree.Node) => Operation[]

function ownCalls(context: Context, node: ESTree.Node): ESTree.CallExpression[] {
	if (isFunction(node)) return []
	const children = Array.flatMap(childNodes(context, node), child => ownCalls(context, child))
	if (node.type === 'CallExpression') return Array.prepend(children, node)
	return children
}

function enclosingBody(node: ESTree.Node): ESTree.Node {
	if (node.parent === null || isFunction(node.parent)) return node
	return enclosingBody(node.parent)
}

function filterParts(context: Context, node: ESTree.CallExpression) {
	if (
		node.callee.type === 'Super' ||
		!importedMember({context, importedName: 'Array', node: node.callee, propertyName: 'filter'})
	) {
		return Option.none()
	}
	if (node.arguments.length === 2) return Option.some({items: node.arguments[0], predicate: node.arguments[1]})
	if (
		node.arguments.length === 1 &&
		node.parent.type === 'CallExpression' &&
		node.parent.callee.type === 'Identifier' &&
		node.parent.callee.name === 'pipe' &&
		node.parent.arguments[1] === node
	) {
		return Option.some({items: node.parent.arguments[0], predicate: node.arguments[0]})
	}
	return Option.none()
}

function predicateBodyText(context: Context, callback: ESTree.Node, expression: ESTree.Node) {
	if (
		callback.type === 'ArrowFunctionExpression' &&
		callback.params[0]?.type === 'Identifier' &&
		expression.type === 'CallExpression' &&
		expression.callee.type === 'CallExpression' &&
		expression.arguments.length === 1 &&
		expression.arguments[0] !== undefined &&
		subject(expression.arguments[0], callback.params[0].name)
	) {
		return context.sourceCode.getText(expression.callee)
	}
	return context.sourceCode.getText(expression)
}

function predicatePolarity(context: Context, callback: ESTree.Node, expression: ESTree.Node) {
	if (expression.type === 'UnaryExpression' && expression.operator === '!') {
		return {negative: true, text: predicateBodyText(context, callback, expression.argument)}
	}
	return {negative: false, text: predicateBodyText(context, callback, expression)}
}

function predicateText(context: Context, node: ESTree.Node) {
	if (node.type === 'ArrowFunctionExpression') return predicatePolarity(context, node, node.body)
	return predicatePolarity(context, node, node)
}

function oppositeFilters(context: Context, node: ESTree.Node) {
	if (node.type !== 'CallExpression') return []
	return Option.match(filterParts(context, node), {
		onNone: () => [],
		onSome: current => {
			const items = current.items
			if (items === undefined || current.predicate === undefined) return []
			const predicate = predicateText(context, current.predicate)
			const opposite = Array.some(ownCalls(context, enclosingBody(node)), other => {
				if (other.range[0] >= node.range[0]) return false
				return Option.exists(
					filterParts(context, other),
					found =>
						found.items !== undefined &&
						found.predicate !== undefined &&
						sameText(context, items, found.items) &&
						predicateText(context, found.predicate).text === predicate.text &&
						predicateText(context, found.predicate).negative !== predicate.negative
				)
			})
			if (opposite) {
				return operation(
					'Array.partition(items, Filter.fromPredicate(predicate)) and read its [passes, failures] pair',
					'two opposite filters over the same items',
					node
				)
			}
			return []
		}
	})
}

function unaryEntryMapper(context: Context, node: ESTree.CallExpression) {
	return (
		importedMember({context, importedName: 'Array', node: node.callee, propertyName: 'map'}) &&
		Option.exists(
			Array.last(node.arguments),
			callback =>
				callback.type === 'ArrowFunctionExpression' &&
				callback.params.length <= 1 &&
				Array.every(callback.params, parameter => parameter.type !== 'RestElement')
		)
	)
}

function iterableRecord(context: Context, node: ESTree.Node) {
	if (
		node.type !== 'CallExpression' ||
		!importedMember({context, importedName: 'Record', node: node.callee, propertyName: 'fromEntries'})
	) {
		return []
	}
	const input = node.arguments[0]
	if (input?.type !== 'CallExpression') return []
	if (unaryEntryMapper(context, input) && input.arguments.length === 2) {
		return operation('Record.fromIterableWith', 'mapping entries before building a record', node, {
			fix: fixer => fixer.replaceText(node, `Record.fromIterableWith(${argumentsText(context, input)})`)
		})
	}
	if (input.callee.type !== 'Identifier' || input.callee.name !== 'pipe') return []
	return Option.match(Array.last(input.arguments), {
		onNone: () => [],
		onSome: mapper => {
			if (mapper.type !== 'CallExpression' || mapper.arguments.length !== 1 || !unaryEntryMapper(context, mapper)) {
				return []
			}
			return operation('Record.fromIterableWith', 'mapping entries before building a record', node, {
				fix: fixer => [
					fixer.removeRange([node.range[0], input.range[0]]),
					fixer.replaceText(mapper.callee, 'Record.fromIterableWith'),
					fixer.removeRange([input.range[1], node.range[1]])
				]
			})
		}
	})
}

// The first matching shape owns the expression, including its smaller spellings.
const SHAPES: Record<string, Shape[]> = {
	ArrowFunctionExpression: [typeGuard],
	BinaryExpression: [propertyTest, concatenation, emptiness],
	CallExpression: [iterableRecord, sum, runningTotal, intermediate, maximum, oppositeFilters],
	FunctionDeclaration: [typeGuard],
	FunctionExpression: [typeGuard],
	LogicalExpression: [nullish],
	MemberExpression: [collectionRead, optionRead],
	TemplateLiteral: [concatenation],
	UnaryExpression: [typeTest]
}

export const libraryOperation = defineRule({
	create: context =>
		Record.map(SHAPES, shapes => (node: ESTree.Node) => {
			pipe(
				shapes,
				Array.findFirst(shape => Array.head(shape(context, node))),
				Option.map(match =>
					context.report({
						...Option.match(match.fix, {onNone: () => ({}), onSome: fix => ({fix})}),
						message: `Use ${match.call} instead of ${match.shape}.`,
						node: match.node
					})
				)
			)
		}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `import {Array, Filter, Function, Option, String} from 'effect'
export function display(title: Option.Option<string>) { return Option.match(title, {onNone: Function.constant('Untitled'), onSome: String.capitalize}) }
export function present(titles: readonly Option.Option<string>[]) { return Array.filterMap(titles, Filter.fromPredicateOption(title => Option.map(title, String.capitalize))) }`
					},
					{
						'sample.ts': `import {Array, Record} from 'effect'
export function indexed(items: readonly {name: string}[]) { return Record.fromEntries(Array.map(items, (item, index) => [item.name, index])) }
export function rest(items: readonly {name: string}[]) { return Record.fromEntries(Array.map(items, (...args: [{name: string}, number]) => [args[0].name, args[1]])) }`
					},
					{
						'sample.ts': `import {Array, Filter, Order, Predicate, String, pipe} from 'effect'
export function splitNotes(notes: readonly {pinned: boolean}[]) { return Array.partition(notes, Filter.fromPredicate(note => note.pinned)) }
export function maximumOf(values: readonly number[], floor: number) { return pipe(values, Array.prepend(floor), Array.max(Order.Number)) }
export function firstPinned(notes: readonly {pinned: boolean}[]) { return Array.findFirst(notes, note => note.pinned) }
export const isEmpty = Array.isReadonlyArrayEmpty
export function describeValue(value: unknown) { return {isMissing: Predicate.isNullish(value), isText: Predicate.isString(value), value} }
export function titleOf(text: string) { return pipe(text, String.capitalize, String.padEnd(8, ' ')) }`
					},
					{
						'sample.ts': `import {Function, Option, String, pipe} from 'effect'
export function selectedTitle(title: Option.Option<string>) { return pipe(title, Option.map(String.trim), Option.getOrElse(Function.constNull)) }`
					},
					{
						'sample.ts': `import {Array, Number, pipe} from 'effect'
export function totalAmount(notes: readonly {amount: number}[]) { return pipe(notes, Array.map(note => note.amount), Number.sumAll) }`
					}
				],
				fixes: [
					{
						'sample.ts': `import {Array, Record, String, pipe} from 'effect'
export function indexed(items: readonly {name: string}[]) { return Record.fromEntries(Array.map(items, item => [item.name, item])) }
export function named(items: readonly {name: string}[]) { return Record.fromEntries(pipe(items, Array.filter(item => String.isNonEmpty(item.name)), Array.map(item => [item.name, item.name]))) }`
					},
					{
						'sample.ts': `export function describeValue(value: unknown) { return {isMissing: value === null || value === undefined, isText: typeof value === 'string', value} }`
					},
					{
						'sample.ts': `import {Array} from 'effect'
export function firstPinned(notes: readonly {pinned: boolean}[]) { return Array.head(Array.filter(notes, note => note.pinned)) }
export function hasPinned(notes: readonly {pinned: boolean}[]) { return Array.isReadonlyArrayNonEmpty(Array.filter(notes, note => note.pinned)) }`
					},
					{
						'sample.ts': `import {Array} from 'effect'
export function totalAmount(notes: readonly {amount: number}[]) { return Array.reduce(notes, 0, (total, note) => total + note.amount) }`
					},
					{
						'sample.ts': `import {String} from 'effect'
export function titleOf(text: string) { return [String.toUpperCase(String.slice(text, 0, 1)) + String.slice(text, 1)] }`
					}
				]
			}
		},
		fixable: 'code',
		type: 'problem'
	}
})
