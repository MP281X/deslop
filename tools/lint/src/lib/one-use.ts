import {Array, Match, Number, Option, Predicate, pipe} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {
	containsNode,
	isFunction,
	outermost,
	returnedExpression,
	suspends,
	typeWrapped,
	variableFromScope,
	variableOf
} from '#lib/ast.ts'
import {effectModuleMember} from '#lib/call-shape.ts'

const DECISIONS = [
	'IfStatement',
	'ConditionalExpression',
	'LogicalExpression',
	'SwitchStatement',
	'ForStatement',
	'ForInStatement',
	'ForOfStatement',
	'WhileStatement',
	'DoWhileStatement'
]

// Moving work past a getter, coercion or unbound read could change the result or which exception escapes.
function stable(context: Context, node: ESTree.Node) {
	if (node.type === 'Literal' || effectModuleMember(context, node)) return true
	if (node.type !== 'Identifier') return false
	const variable = Option.getOrUndefined(variableFromScope({name: node.name, scope: context.sourceCode.getScope(node)}))
	return (
		Predicate.isNotUndefined(variable) &&
		!Array.some(variable.references, ref => ref.isWrite() && !ref.init) &&
		Array.some(
			variable.defs,
			def =>
				(def.type === 'ImportBinding' &&
					def.parent?.type === 'ImportDeclaration' &&
					def.parent.source.value === 'effect' &&
					def.node.type === 'ImportSpecifier' &&
					def.node.imported.type === 'Identifier' &&
					def.node.imported.name === 'pipe') ||
				def.type === 'Parameter' ||
				def.type === 'FunctionName' ||
				(def.node.type === 'VariableDeclarator' && def.node.range[1] < node.range[0])
		)
	)
}

function eager(context: Context, child: ESTree.Node, end: ESTree.Node, options: {readonly inert: boolean}): boolean {
	if (child === end) return true
	if (Predicate.isNull(child.parent)) return false
	function before(items: readonly ESTree.Node[]) {
		return options.inert || Array.every(items, item => item.range[0] >= child.range[0] || stable(context, item))
	}
	return (
		pipe(
			Match.value(child.parent),
			Match.when(
				{type: Match.is('CallExpression', 'NewExpression')},
				p => p.callee === child || before([p.callee, ...p.arguments])
			),
			Match.when({type: 'MemberExpression'}, p => p.object === child || before([p.object])),
			Match.when({type: 'BinaryExpression'}, p => before([p.left])),
			Match.when({type: 'Property'}, p => p.value === child && !p.computed),
			Match.when(
				{type: 'ObjectExpression'},
				p =>
					options.inert ||
					Array.every(
						p.properties,
						property =>
							property.range[1] > child.range[0] ||
							(property.type === 'Property' && !property.computed && stable(context, property.value))
					)
			),
			Match.when({type: 'SequenceExpression'}, p => before(p.expressions)),
			Match.when({type: 'TemplateLiteral'}, p => p.expressions[0] === child || options.inert),
			Match.when({type: 'ArrayExpression'}, p => before(Array.filter(p.elements, Predicate.isNotNull))),
			Match.when({type: 'LogicalExpression'}, p => p.left === child),
			Match.when({type: Match.is('ConditionalExpression', 'IfStatement')}, p => p.test === child),
			Match.when({type: 'VariableDeclaration'}, p => p.declarations[0] === child),
			Match.when({type: 'VariableDeclarator'}, p => p.init === child),
			Match.orElse(p =>
				Array.contains(
					[
						'ExportNamedDeclaration',
						'ReturnStatement',
						'ThrowStatement',
						'ExpressionStatement',
						'AwaitExpression',
						'YieldExpression',
						'UnaryExpression',
						'TSNonNullExpression',
						'TSAsExpression',
						'TSSatisfiesExpression',
						'SpreadElement'
					],
					p.type
				)
			)
		) && eager(context, child.parent, end, options)
	)
}

function patternName(context: Context, id: ESTree.VariableDeclarator['id'], init: ESTree.Node) {
	if (id.type === 'Identifier') return id
	if (id.type === 'ObjectPattern' && (id.properties.length === 1 || stable(context, init))) {
		const last = Option.getOrUndefined(Array.last(id.properties))
		if (last?.type === 'Property' && !last.computed && last.value.type === 'Identifier') return last.value
	}
	return undefined
}

// Calling an inlined property changes its receiver. Inlining a suspension into a property puts its execution order under the key sort.
function changesEvaluation(
	context: Context,
	read: ESTree.Node,
	init: ESTree.Node,
	options: {readonly destructured: boolean}
) {
	if (read.parent?.type === 'Property') return suspends(context, init)
	return (
		read.parent?.type === 'CallExpression' &&
		read.parent.callee === read &&
		(options.destructured || init.type === 'MemberExpression' || init.type === 'ChainExpression')
	)
}

function nextUse(
	context: Context,
	declaration: ESTree.VariableDeclaration,
	init: ESTree.Node,
	id: ESTree.VariableDeclarator['id']
) {
	if (declaration.parent.type !== 'BlockStatement' && declaration.parent.type !== 'Program') return
	const statements = declaration.parent.body
	const next = pipe(
		Array.findFirstIndex(statements, st => st === declaration),
		Option.flatMap(index => Array.get(statements, Number.increment(index))),
		Option.getOrUndefined
	)
	if (Predicate.isUndefined(next)) return
	const name = patternName(context, id, init)
	if (Predicate.isUndefined(name)) return
	const variable = Option.getOrUndefined(variableFromScope({name: name.name, scope: context.sourceCode.getScope(id)}))
	if (Predicate.isUndefined(variable) || Array.some(variable.references, ref => ref.isWrite() && !ref.init)) return
	const reads = Array.filter(variable.references, ref => ref.isRead())
	const read = reads[0]?.identifier
	if (
		reads.length !== 1 ||
		Predicate.isUndefined(read) ||
		read.range[0] < next.range[0] ||
		read.range[1] > next.range[1]
	) {
		return
	}
	// Inlining a suspended read into the next effect buries the order of the two operations.
	if (
		read.parent.type === 'CallExpression' &&
		read.parent.callee !== read &&
		suspends(context, init) &&
		suspends(context, next)
	) {
		return
	}
	if (changesEvaluation(context, read, init, {destructured: name !== id})) return
	if (eager(context, read, next, {inert: name === id && stable(context, init)})) return name
	return undefined
}

function functionValue(node: ESTree.Node): boolean {
	return isFunction(node) || Option.exists(typeWrapped(node), functionValue)
}

export function movableName(context: Context, node: ESTree.VariableDeclarator) {
	if (
		Predicate.isNull(node.init) ||
		node.parent.type !== 'VariableDeclaration' ||
		!Array.contains(['const', 'let'], node.parent.kind) ||
		(node.parent.kind === 'const' && functionValue(node.init)) ||
		!Option.contains(Array.last(node.parent.declarations), node)
	) {
		return
	}
	return nextUse(context, node.parent, node.init, node.id)
}

function functionBinding(node: ESTree.Function | ESTree.ArrowFunctionExpression) {
	if (node.type === 'FunctionDeclaration' && Predicate.isNotNull(node.body)) return node
	const wrapped = outermost(node)
	if (
		wrapped.parent?.type === 'VariableDeclarator' &&
		wrapped.parent.init === wrapped &&
		wrapped.parent.parent.type === 'VariableDeclaration' &&
		wrapped.parent.parent.kind === 'const' &&
		wrapped.parent.parent.parent.type !== 'ExportNamedDeclaration'
	) {
		return wrapped.parent
	}
	return undefined
}

// A module-level step that makes a decision of its own is how a function too complex for fallow is split.
function namedStep(context: Context, node: ESTree.Function | ESTree.ArrowFunctionExpression, binding: ESTree.Node) {
	const declaration = binding.type === 'VariableDeclarator' ? binding.parent : binding
	return (
		declaration.parent?.type === 'Program' &&
		Predicate.isNotNull(node.body) &&
		containsNode({
			context,
			matches: child => Array.contains(DECISIONS, child.type),
			node: node.body,
			throughFunctions: false
		})
	)
}

// A view handed to `h.lazy`, whose identity is what the host's cache compares, so it stays declared once outside the view.
function lazyView(read: ESTree.Node) {
	return (
		read.parent?.type === 'CallExpression' &&
		read.parent.arguments[0] === read &&
		read.parent.callee.type === 'MemberExpression' &&
		read.parent.callee.property.type === 'Identifier' &&
		read.parent.callee.property.name === 'lazy'
	)
}

export function singleUseHelper(context: Context, node: ESTree.Function | ESTree.ArrowFunctionExpression) {
	const binding = functionBinding(node)
	if (
		binding?.id?.type !== 'Identifier' ||
		binding.parent.type === 'ExportNamedDeclaration' ||
		binding.parent.type === 'ExportDefaultDeclaration' ||
		namedStep(context, node, binding)
	) {
		return false
	}
	// A named function expression can recurse through its inner name rather than the const that holds it.
	if (
		node.type === 'FunctionExpression' &&
		Predicate.isNotNull(node.id) &&
		Array.some(
			context.sourceCode.getDeclaredVariables(node),
			variable =>
				Array.some(variable.identifiers, id => id === node.id) && Array.some(variable.references, ref => ref.isRead())
		)
	) {
		return false
	}
	return pipe(
		context.sourceCode.getDeclaredVariables(binding),
		Array.findFirst(variable => Array.some(variable.identifiers, id => id === binding.id)),
		Option.exists(variable => {
			const reads = Array.filter(variable.references, ref => ref.isRead())
			const read = reads[0]?.identifier
			return (
				reads.length === 1 &&
				Predicate.isNotUndefined(read) &&
				read.parent.type !== 'ExportSpecifier' &&
				!lazyView(read) &&
				outermost(read).parent?.type !== 'ExportDefaultDeclaration' &&
				!Number.between(read.range[0], {maximum: node.range[1], minimum: node.range[0]})
			)
		})
	)
}

// The plugin's parameter type omits TypeScript's optional flag on a binding identifier.
export function isOptional(parameter: object) {
	return Predicate.hasProperty(parameter, 'optional') && parameter.optional === true
}

function fixedTarget(context: Context, callee: ESTree.IdentifierReference, arity: number, start: number) {
	const binding = Option.getOrUndefined(variableOf(context, callee))?.defs[0]?.node
	if (
		binding?.type !== 'VariableDeclarator' ||
		binding.parent.type !== 'VariableDeclaration' ||
		binding.parent.kind !== 'const' ||
		binding.range[1] > start
	) {
		return
	}

	if (
		(binding.init?.type === 'ArrowFunctionExpression' || binding.init?.type === 'FunctionExpression') &&
		binding.init.params.length === arity &&
		Array.every(binding.init.params, p => p.type === 'Identifier' && !isOptional(p)) &&
		!Array.some(context.sourceCode.getTokens(binding.init), token => Array.contains(['arguments', 'this'], token.value))
	) {
		return callee
	}
	return undefined
}

export function localForwarder(context: Context, node: ESTree.Function | ESTree.ArrowFunctionExpression) {
	const call = returnedExpression(node)
	if (
		node.async ||
		node.generator ||
		call?.type !== 'CallExpression' ||
		call.optional ||
		call.callee.type !== 'Identifier'
	) {
		return
	}
	if (
		node.params.length !== call.arguments.length ||
		!Array.every(node.params, (param, index) => {
			const argument = call.arguments[index]
			return (
				param.type === 'Identifier' &&
				!isOptional(param) &&
				argument?.type === 'Identifier' &&
				argument.name === param.name
			)
		})
	) {
		return
	}
	return fixedTarget(context, call.callee, node.params.length, node.range[0])
}
