import {Array, Function, Number, Option, Order, Predicate, String, Tuple, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {containsNode, suspends} from '#lib/ast.ts'
import {importedMember} from '#lib/imports.ts'

type Member = ESTree.ObjectExpression['properties'][number] | ESTree.TSSignature
type Keyed = {member: Member; name: string; tokens: readonly string[]}

// ESLint's natural order, from the natural-compare package: symbols, then digits, then capitals, then lower case, with a run of digits read as one number.
function charRank(char: string) {
	const code = pipe(char, String.charCodeAt(0), Option.getOrElse(Function.constant(0)))
	if (!Number.between(code, {maximum: 127, minimum: 45})) return code
	if (code === 45) return 65
	if (code < 48) return Number.decrement(code)
	if (code < 58) return code + 18
	if (code < 65) return code - 11
	if (code < 91) return code + 11
	if (code < 97) return code - 37
	if (code < 123) return code + 5
	return code - 63
}

// Compare digit runs without rounding long IDs to the same floating-point value.
const naturalOrder = Order.mapInput(
	Order.Array(
		Order.make<string>((left, right) => {
			if (Option.isSome(String.match(left, /^\d/u)) && Option.isSome(String.match(right, /^\d/u))) {
				return left.length === right.length ? Order.String(left, right) : Order.Number(left.length, right.length)
			}
			return Order.Number(charRank(left), charRank(right))
		})
	),
	(entry: Keyed) => entry.tokens
)

function staticName(member: Member) {
	if (member.type !== 'Property' && member.type !== 'TSPropertySignature' && member.type !== 'TSMethodSignature') {
		return Option.none<string>()
	}
	if (!member.computed && member.key.type === 'Identifier') return Option.some(member.key.name)
	if (member.key.type === 'Literal' && (Predicate.isString(member.key.value) || Predicate.isNumber(member.key.value))) {
		return Option.some(`${member.key.value}`)
	}
	if (member.key.type === 'TemplateLiteral' && Array.isArrayEmpty(member.key.expressions)) {
		return Option.fromNullishOr(member.key.quasis[0]?.value.cooked)
	}
	return Option.none<string>()
}

// A member's text runs from its own leading comments to its end, without the `;` or `,` a type member may hold.
function memberRange(context: Context, member: Member) {
	const start = Option.match(Array.head(context.sourceCode.getCommentsBefore(member)), {
		onNone: () => member.range[0],
		onSome: comment => comment.range[0]
	})
	const text = context.sourceCode.getText(member)
	if (member.type !== 'Property' && (String.endsWith(text, ';') || String.endsWith(text, ','))) {
		return Tuple.make(start, Number.decrement(member.range[1]))
	}
	return Tuple.make(start, member.range[1])
}

function evaluates(context: Context, member: Member) {
	return (
		member.type === 'Property' &&
		containsNode({
			context,
			matches: node =>
				Array.contains(
					['CallExpression', 'NewExpression', 'UpdateExpression', 'AssignmentExpression', 'TaggedTemplateExpression'],
					node.type
				),
			node: member.value,
			throughFunctions: false
		})
	)
}

function sortRunOf(
	context: Context,
	group: Array.NonEmptyReadonlyArray<{member: Member; name: Option.Option<string>}>
) {
	if (group.length < 2) return
	const run = pipe(
		group,
		Array.map(entry =>
			Option.map(entry.name, name => ({
				member: entry.member,
				name,
				tokens: pipe(
					String.matchAll(name, /[1-9]\d*|[\s\S]/gu),
					Array.fromIterable,
					Array.map(match => match[0])
				)
			}))
		),
		Array.getSomes
	)
	if (!Array.isArrayNonEmpty(run)) return
	pipe(
		run,
		Array.window(2),
		Array.findFirst(pair => naturalOrder(pair[0], pair[1]) > 0),
		Option.match({
			onNone: Function.constVoid,
			onSome: misplaced => {
				// Even a synchronous getter can observe a different value across a suspension.
				if (Array.countBy(run, entry => suspends(context, entry.member)) > 0) {
					context.report({
						message: 'Bind the suspended value in execution order before sorting these keys.',
						node: misplaced[1].member
					})
					return
				}
				if (
					pipe(
						run,
						Array.filter(entry => evaluates(context, entry.member)),
						Array.window(2),
						Array.some(pair => naturalOrder(pair[0], pair[1]) > 0)
					)
				) {
					context.report({
						message: 'Sort these keys manually, preserving the evaluation order of their expressions.',
						node: misplaced[1].member
					})
					return
				}
				const ranges = Array.map(run, entry => memberRange(context, entry.member))
				const separators = pipe(
					ranges,
					Array.window(2),
					Array.map(pair =>
						pipe(
							context.sourceCode.text,
							String.slice(pair[0][1], pair[1][0]),
							String.replaceAll(/\n(?:[^\S\n]*\n)+/gu, '\n')
						)
					)
				)
				const sorted = pipe(
					Array.zip(
						run,
						Array.map(ranges, range => String.slice(context.sourceCode.text, range[0], range[1]))
					),
					Array.sortWith((pair: readonly [Keyed, string]) => pair[0], naturalOrder),
					Array.zipWith(Array.append(separators, ''), (pair, separator) => `${pair[1]}${separator}`),
					Array.join('')
				)
				context.report({
					fix: fixer => fixer.replaceTextRange([Array.headNonEmpty(ranges)[0], Array.lastNonEmpty(ranges)[1]], sorted),
					message: `Sort the keys alphabetically: move '${misplaced[1].name}' above '${misplaced[0].name}'.`,
					node: misplaced[1].member
				})
			}
		})
	)
}

// A spread, an index or call signature, or a computed key keeps its place; the keys on each side of it sort on their own.
function sortMembers(context: Context, members: readonly Member[]) {
	const named = Array.map(members, member => ({member, name: staticName(member)}))
	if (!Array.isArrayNonEmpty(named)) return
	for (const group of Array.groupWith(
		named,
		(first, second) => Option.isSome(first.name) === Option.isSome(second.name)
	)) {
		sortRunOf(context, group)
	}
}

// Both APIs compare the first field first. Alphabetizing their arguments changes the comparator.
function definesPriority(context: Context, node: ESTree.ObjectExpression) {
	if (
		node.parent.type !== 'CallExpression' ||
		node.parent.arguments[0] !== node ||
		node.parent.callee.type !== 'MemberExpression'
	) {
		return false
	}
	return (
		importedMember({context, importedName: 'Order', node: node.parent.callee, propertyName: 'Struct'}) ||
		importedMember({context, importedName: 'Struct', node: node.parent.callee, propertyName: 'makeOrder'})
	)
}

export const sortKeys = defineRule({
	create: context => ({
		ObjectExpression: node => {
			if (definesPriority(context, node)) return
			// Even an already sorted literal would change execution order after a key rename.
			if (node.properties.length > 1 && Array.countBy(node.properties, property => suspends(context, property)) > 1) {
				context.report({
					message:
						'Bind each yield or await in execution order before constructing the object. Sorting keys can reorder those operations.',
					node
				})
				return
			}
			sortMembers(context, node.properties)
		},
		TSInterfaceBody: node => sortMembers(context, node.body),
		TSTypeLiteral: node => sortMembers(context, node.members)
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `import {Order, Struct} from 'effect'
export const byFailures = Order.Struct({failing: Order.flip(Order.Boolean), app: Order.String})
export const byName = Struct.makeOrder({name: Order.String, app: Order.String})`
					},
					{
						'sample.ts': `export type Range = {end: number; label: string; start: number}
export const range: Range = {end: 2, label: 'week', start: 1}
export const ranges = [['10m', 600], ['1h', 3600], ['24h', 86_400]]`
					}
				],
				fixes: [
					{
						'sample.ts': `export type Range = {
	start: number
	// The label reads in the range picker.
	label: string
	end: number
}
export const range: Range = {start: 1,

	label: 'week', end: 2}`
					}
				]
			}
		},
		fixable: 'code',
		type: 'suggestion'
	}
})
