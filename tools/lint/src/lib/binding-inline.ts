import {Number, Array, Option, Predicate, pipe} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {childNodes, inert, outermost, readable, rootName, singleRead, suspends, typeWrapped} from '#lib/ast.ts'
import {
	exportedAlias,
	redundantConstAlias,
	reportsIndirection,
	singleUseLayerPart,
	singleUseLiteral
} from '#lib/const-alias.ts'
import {REPEATING} from '#lib/forwarding.ts'
import {isSchemaOperationCall} from '#lib/schema.ts'

export function unwrapped(node: ESTree.Node): ESTree.Node {
	return Option.match(typeWrapped(node), {onNone: () => node, onSome: unwrapped})
}

function runsOnce(node: ESTree.Node, statement: ESTree.Node): boolean {
	if (node === statement) return true
	if (Predicate.isNull(node.parent)) return false
	if (
		((node.parent.type === 'ForOfStatement' || node.parent.type === 'ForInStatement') && node.parent.right === node) ||
		(node.parent.type === 'IfStatement' && node.parent.test === node) ||
		(node.parent.type === 'ConditionalExpression' && node.parent.test === node) ||
		(node.parent.type === 'LogicalExpression' && node.parent.left === node)
	) {
		return runsOnce(node.parent, statement)
	}
	if (
		Array.contains(
			[
				...REPEATING,
				'IfStatement',
				'ConditionalExpression',
				'LogicalExpression',
				'ChainExpression',
				'SwitchStatement',
				'TryStatement'
			],
			node.parent.type
		)
	) {
		return false
	}
	return runsOnce(node.parent, statement)
}

function insideConditional(node: ESTree.Node, statement: ESTree.Node): boolean {
	if (node === statement) return false
	if (node.type === 'ConditionalExpression') return true
	return Predicate.isNotNull(node.parent) && insideConditional(node.parent, statement)
}

function executes(context: Context, node: ESTree.Node): boolean {
	if (
		Array.contains(
			[
				'AwaitExpression',
				'CallExpression',
				'MemberExpression',
				'NewExpression',
				'SpreadElement',
				'TaggedTemplateExpression',
				'YieldExpression'
			],
			node.type
		)
	) {
		return true
	}
	if (Array.contains(['ArrowFunctionExpression', 'FunctionDeclaration', 'FunctionExpression'], node.type)) return false
	return Array.some(childNodes(context, node), child => executes(context, child))
}

function inlineValue(context: Context, init: ESTree.Expression, read: ESTree.Node, name: string, next: ESTree.Node) {
	const value = `(${context.sourceCode.getText(init)})`
	if (read.parent?.type === 'Property' && read.parent.shorthand) return `${name}: ${value}`
	if (read.range[0] === next.range[0]) return `;${value}`
	return value
}

function callableReceiver(read: ESTree.Node) {
	return (
		read.parent?.type === 'MemberExpression' &&
		read.parent.object === read &&
		read.parent.parent.type === 'CallExpression' &&
		read.parent.parent.callee === read.parent
	)
}

function replaceableValue(init: ESTree.Expression, read: ESTree.Node) {
	const used = outermost(read)
	return !(
		Array.contains(['ClassExpression', 'ObjectExpression'], unwrapped(init).type) ||
		(used.parent?.type === 'CallExpression' && used.parent.callee === used) ||
		(used.parent?.type === 'TaggedTemplateExpression' && used.parent.tag === used)
	)
}

function bindingCandidate(context: Context, node: ESTree.VariableDeclarator) {
	if (
		node.parent.type !== 'VariableDeclaration' ||
		node.parent.kind !== 'const' ||
		node.parent.declarations.length !== 1 ||
		node.parent.parent.type !== 'BlockStatement' ||
		node.id.type !== 'Identifier' ||
		Predicate.isNotNull(node.id.typeAnnotation) ||
		Predicate.isNull(node.init)
	) {
		return false
	}
	return (
		!redundantConstAlias({context, node}) &&
		!Array.contains(['ArrowFunctionExpression', 'FunctionExpression'], unwrapped(node.init).type) &&
		!(node.init.type === 'CallExpression' && isSchemaOperationCall({context, node: node.init})) &&
		!(node.init.type === 'MemberExpression' && Option.isSome(rootName(node.init))) &&
		!(node.init.type === 'Literal' && !Predicate.hasProperty(node.init, 'regex')) &&
		!(node.init.type === 'TemplateLiteral' && Array.isArrayEmpty(node.init.expressions)) &&
		!singleUseLayerPart({context, node})
	)
}

export function inlinePlan(context: Context, node: ESTree.VariableDeclarator, executed: ESTree.Node[]) {
	if (
		Predicate.isNull(node.init) ||
		!bindingCandidate(context, node) ||
		node.id.type !== 'Identifier' ||
		node.parent.type !== 'VariableDeclaration' ||
		node.parent.parent.type !== 'BlockStatement'
	) {
		return Option.none()
	}
	const declaration = node.parent
	const init = node.init
	const name = node.id.name
	const statements = node.parent.parent.body
	return pipe(
		statements,
		Array.findFirstIndex(statement => statement === declaration),
		Option.flatMap(index => Array.get(statements, Number.increment(index))),
		Option.flatMap(next =>
			pipe(
				singleRead({context, name, node}),
				Option.filter(
					read =>
						read.range[0] >= next.range[0] &&
						read.range[1] <= next.range[1] &&
						runsOnce(read, next) &&
						readable({context, init, read}) &&
						!(init.type === 'ConditionalExpression' && insideConditional(read, next)) &&
						!(suspends(context, init) && callableReceiver(outermost(read))) &&
						!Array.some(
							executed,
							effectNode => effectNode.range[0] >= next.range[0] && effectNode.range[1] <= read.range[0]
						)
				),
				Option.map(read => ({next, read}))
			)
		),
		Option.map(found => ({...found, declaration, init, name}))
	)
}

export function discardedBindingName(context: Context, node: ESTree.Node, executed: ESTree.Node[]) {
	if (node.type === 'FunctionDeclaration') return reportsIndirection({context, node})
	if (node.type !== 'VariableDeclarator' || Predicate.isNull(node.init)) return false
	if (node.init.type === 'ArrowFunctionExpression' || node.init.type === 'FunctionExpression') {
		return reportsIndirection({context, node: node.init})
	}
	return (
		exportedAlias({context, node}) ||
		redundantConstAlias({context, node}) ||
		singleUseLiteral({context, node}) ||
		singleUseLayerPart({context, node}) ||
		Option.isSome(inlinePlan(context, node, executed))
	)
}

export function checkBinding(context: Context, node: ESTree.VariableDeclarator, executed: ESTree.Node[]) {
	Option.map(inlinePlan(context, node, executed), found =>
		context.report({
			fix: fixer => {
				if (
					!replaceableValue(found.init, found.read) ||
					(executes(context, found.init) &&
						!Array.every(context.sourceCode.getTokensBetween(found.declaration, found.read), inert))
				) {
					return []
				}
				return [
					fixer.remove(found.declaration),
					fixer.replaceText(found.read, inlineValue(context, found.init, found.read, found.name, found.next))
				]
			},
			message: 'Inline this value into the next statement, its only use.',
			node
		})
	)
}
