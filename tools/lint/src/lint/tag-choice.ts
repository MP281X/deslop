import {Number, Array, Option, Predicate, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {childNodes, isFunction, memberName} from '#lib/ast.ts'
import {effectImport} from '#lib/imports.ts'

type TagTest = {negated: boolean; subject: ESTree.Expression; tag: ESTree.Expression; value: string}

function tagRead(node: ESTree.Node) {
	const member = node.type === 'ChainExpression' ? node.expression : node
	if (member.type !== 'MemberExpression' || !Option.contains(memberName(member), '_tag')) return Option.none()
	return Option.some(member.object)
}

function tagTest(node: ESTree.Node) {
	if (node.type !== 'BinaryExpression' || !Array.contains(['!=', '!==', '==', '==='], node.operator)) {
		return Option.none<TagTest>()
	}
	const negated = node.operator === '!==' || node.operator === '!='
	return Array.findFirst([node.left, node.right], (side, index) => {
		const tag = index === 0 ? node.right : node.left
		if (tag.type !== 'Literal' || !Predicate.isString(tag.value)) return Option.none<TagTest>()
		const value = tag.value
		return Option.map(tagRead(side), subject => ({negated, subject, tag, value}))
	})
}

// The `_tag` tests a condition makes, through `&&`, `||` and `!`.
function testsIn(context: Context, node: ESTree.Node): TagTest[] {
	if (isFunction(node)) return []
	return Option.match(tagTest(node), {
		onNone: () => Array.flatMap(childNodes(context, node), child => testsIn(context, child)),
		onSome: Array.of
	})
}

function conditionOf(node: ESTree.Node): Option.Option<ESTree.IfStatement> {
	if (node.parent?.type === 'IfStatement' && node.parent.test === node) return Option.some(node.parent)
	if (
		node.parent?.type === 'LogicalExpression' ||
		(node.parent?.type === 'UnaryExpression' && node.parent.operator === '!')
	) {
		return conditionOf(node.parent)
	}
	return Option.none()
}

// The ifs that continue a chain: an else-if, the if it continues, and the statements right beside it.
function chainNeighbours(node: ESTree.IfStatement) {
	const alternate: ESTree.Node[] = Predicate.isNull(node.alternate) ? [] : [node.alternate]
	if (node.parent.type === 'IfStatement' && node.parent.alternate === node) return [...alternate, node.parent]
	if (node.parent.type !== 'BlockStatement' && node.parent.type !== 'Program') return alternate
	const body: ESTree.Node[] = node.parent.body
	return [
		...alternate,
		...pipe(
			body,
			Array.findFirstIndex(statement => statement === node),
			Option.match({
				onNone: () => [],
				onSome: at => Array.getSomes([Array.get(body, Number.decrement(at)), Array.get(body, Number.increment(at))])
			})
		)
	]
}

function inChain(context: Context, node: ESTree.BinaryExpression, test: TagTest) {
	const statement = Option.getOrUndefined(conditionOf(node))
	if (Predicate.isUndefined(statement)) return false
	return Array.some(
		chainNeighbours(statement),
		neighbour =>
			neighbour.type === 'IfStatement' &&
			Array.some(
				testsIn(context, neighbour.test),
				other =>
					context.sourceCode.getText(other.subject) === context.sourceCode.getText(test.subject) &&
					other.value !== test.value
			)
	)
}

export const tagChoice = defineRule({
	create: context => ({
		BinaryExpression: node => {
			Option.map(tagTest(node), test => {
				if (inChain(context, node, test)) {
					context.report({
						message:
							'Decide a tagged union with an exhaustive Match.valueTags or Match.tagsExhaustive, not a chain of `_tag` tests.',
						node
					})
					return
				}
				context.report({
					fix: fixer =>
						Option.match(effectImport({context, fixer, name: 'Predicate', node}), {
							onNone: () => [],
							onSome: imports => [
								...imports,
								fixer.replaceText(
									node,
									`${test.negated ? '!' : ''}Predicate.isTagged(${context.sourceCode.getText(test.subject)}, ${context.sourceCode.getText(test.tag)})`
								)
							]
						}),
					message: "Test one tag with Predicate.isTagged(value, 'Tag').",
					node
				})
			})
		}
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `import {Array, Match, Predicate, Schema} from 'effect'
export type Loaded = typeof Loaded.Type
export const Loaded = Schema.TaggedUnion({Failed: {reason: Schema.String}, Ready: {value: Schema.Finite}})
export function ready(states: readonly Loaded[]) { return Array.filter(states, Predicate.isTagged('Ready')) }
export function describe(state: Loaded) { return Match.valueTags(state, {Failed: failed => failed.reason, Ready: loaded => \`\${loaded.value}\`}) }`
					}
				],
				fixes: [
					{
						'sample.ts': `import {Schema} from 'effect'
export type Loaded = typeof Loaded.Type
export const Loaded = Schema.TaggedUnion({Failed: {reason: Schema.String}, Ready: {value: Schema.Finite}})
export function ready(state: Loaded) { return state._tag === 'Ready' && state.value > 0 }
export function failed(options: {state?: Loaded}) { return options.state?._tag !== 'Ready' }`
					}
				]
			}
		},
		fixable: 'code',
		type: 'suggestion'
	}
})
