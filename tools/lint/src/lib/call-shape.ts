import {Array, Function, Match, Number, Option, Predicate, Record, pipe} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {memberName, variableFromScope} from '#lib/ast.ts'
import {MODULES, dual, moduleSource, stringArgument, tagFirst, transaction} from '#lib/effect-modules.ts'
import {isImportBinding} from '#lib/imports.ts'
import {pipelineOf} from '#lib/pipeline.ts'

// Only immutable reads and constructors of Effects or values that run nothing when built may move across a step; other arguments keep their evaluation order.
function stableConstructor(context: Context, node: ESTree.CallExpression) {
	return (
		node.callee.type === 'MemberExpression' &&
		node.callee.object.type === 'Identifier' &&
		Array.contains(
			[
				'Array.empty',
				'Function.constant',
				'Effect.succeed',
				'Effect.sync',
				'Effect.sleep',
				'Effect.promise',
				'Effect.tryPromise',
				'Effect.suspend',
				'Effect.fail',
				'Effect.failCause',
				'Effect.die',
				// This installed API constructs an Effect; unlike annotateLogs, it has no subject overload.
				'Effect.annotateLogsScoped',
				'Ref.update',
				'Queue.offer',
				'Effect.gen',
				'Effect.fn',
				'Effect.fnUntraced',
				'Effect.andThen',
				'Effect.forEach',
				'Effect.ignore',
				'Order.mapInput',
				'Order.flip',
				'Order.combine',
				'Schema.is',
				'Command.make',
				'Command.withSubcommands',
				'Command.withSharedFlags',
				'Schema.withDecodingDefaultTypeKey',
				'Schema.withDecodingDefaultKey'
			],
			`${node.callee.object.name}.${Option.getOrElse(memberName(node.callee), Function.constant(''))}`
		) &&
		isImportBinding({
			context,
			importedName: node.callee.object.name,
			node: node.callee.object,
			source: moduleSource(node.callee.object.name)
		})
	)
}

function argumentKind(context: Context, node: ESTree.Node): string {
	if (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression') return 'function'
	if (node.type === 'Literal' && Predicate.isString(node.value)) return 'string'
	if (node.type === 'TemplateLiteral') return 'string'
	if (node.type === 'ArrayExpression') return 'array'
	if (node.type === 'ObjectExpression') return 'object'
	if (node.type !== 'Identifier') return 'unknown'
	return pipe(
		variableFromScope({name: node.name, scope: context.sourceCode.getScope(node)}),
		Option.flatMap(variable => Array.head(variable.defs)),
		Option.map(definition => {
			if (definition.type === 'FunctionName') return 'function'
			const type = definition.name.typeAnnotation?.typeAnnotation
			if (type?.type === 'TSFunctionType') return 'function'
			if (type?.type === 'TSStringKeyword') return 'string'
			if (type?.type === 'TSArrayType') return 'array'
			if (type?.type === 'TSTypeLiteral') return 'object'
			if (
				definition.node.type === 'VariableDeclarator' &&
				definition.node.init !== null &&
				definition.node.init !== node
			) {
				return argumentKind(context, definition.node.init)
			}
			return 'unknown'
		}),
		Option.getOrElse(Function.constant('unknown'))
	)
}

// Predicate duals inspect an argument's kind, not a minimum arity: options occupy the same slot as a subject.
function predicateDataFirst(context: Context, callee: ESTree.MemberExpression, args: ESTree.Node[]) {
	const [first, second] = args
	if (first === undefined) return false
	const firstKind = argumentKind(context, first)
	const secondKind = Option.match(Option.fromUndefinedOr(second), {
		onNone: Function.constant('missing'),
		onSome: argument => argumentKind(context, argument)
	})
	const method = Option.getOrElse(memberName(callee), Function.constant(''))
	if (method === 'forEach') return secondKind === 'function' || (firstKind !== 'function' && secondKind === 'unknown')
	if (Array.contains(['zip', 'zipWith', 'raceFirst', 'race', 'merge'], method)) {
		return secondKind !== 'missing' && secondKind !== 'object'
	}
	if (
		Array.contains(
			['catchTag', 'catchReason', 'withSpan', 'withSpanScoped', 'setCookieUnsafe', 'expireCookieUnsafe'],
			method
		)
	) {
		return firstKind !== 'string' && firstKind !== 'array'
	}
	return !Array.contains(['function', 'object'], firstKind)
}

export function dataFirst(context: Context, node: ESTree.Node): node is ESTree.CallExpression {
	if (node.type !== 'CallExpression') return false
	const callee = node.callee
	return (
		callee.type === 'MemberExpression' &&
		!node.optional &&
		!tagFirst(node.callee) &&
		Option.isNone(pipelineOf(context, node)) &&
		!(node.parent.type === 'CallExpression' && node.parent.callee === node) &&
		!Array.some(node.arguments, argument => argument.type === 'SpreadElement') &&
		Option.exists(dual(context, callee), fn => {
			const index = stringArgument(callee)
			if (index !== undefined) {
				const argument = node.arguments[index]
				return (
					node.arguments.length >= fn.length || (argument !== undefined && argumentKind(context, argument) === 'string')
				)
			}
			if (Number.isGreaterThan(fn.length, 0)) return node.arguments.length >= fn.length
			return predicateDataFirst(context, callee, node.arguments)
		})
	)
}

function immutable(context: Context, node: ESTree.Node) {
	if (Array.contains(['ThisExpression', 'Literal', 'ArrowFunctionExpression', 'FunctionExpression'], node.type)) {
		return true
	}
	if (node.type !== 'Identifier') return false
	return Option.exists(
		variableFromScope({name: node.name, scope: context.sourceCode.getScope(node)}),
		variable =>
			Array.every(variable.references, reference => !reference.isWrite() || reference.init) &&
			Array.some(
				variable.defs,
				definition =>
					Array.contains(['ImportBinding', 'Parameter', 'ClassName', 'FunctionName'], definition.type) ||
					(definition.node.type === 'VariableDeclarator' &&
						definition.node.parent.type === 'VariableDeclaration' &&
						definition.node.parent.kind === 'const')
			)
	)
}

export function effectModuleMember(context: Context, node: ESTree.Node) {
	return (
		node.type === 'MemberExpression' &&
		!node.computed &&
		node.object.type === 'Identifier' &&
		Record.has(MODULES, node.object.name) &&
		isImportBinding({
			context,
			importedName: node.object.name,
			node: node.object,
			source: moduleSource(node.object.name)
		})
	)
}

export function stable(context: Context, node: ESTree.Node, allowPropertyReads = false): boolean {
	return pipe(
		Match.value(node),
		Match.when({type: Match.is('TSAsExpression', 'TSSatisfiesExpression', 'TSInstantiationExpression')}, value =>
			stable(context, value.expression, allowPropertyReads)
		),
		Match.when({type: 'TemplateLiteral'}, value =>
			Array.every(value.expressions, expression => stable(context, expression, allowPropertyReads))
		),
		Match.when(
			{type: Match.is('BinaryExpression', 'LogicalExpression')},
			value => stable(context, value.left, allowPropertyReads) && stable(context, value.right, allowPropertyReads)
		),
		Match.when(
			{type: 'UnaryExpression'},
			value => value.operator !== 'delete' && stable(context, value.argument, allowPropertyReads)
		),
		Match.when(
			{type: 'ConditionalExpression'},
			value =>
				stable(context, value.test, allowPropertyReads) &&
				stable(context, value.consequent, allowPropertyReads) &&
				stable(context, value.alternate, allowPropertyReads)
		),
		Match.when(
			{type: 'CallExpression'},
			value =>
				(stableConstructor(context, value) ||
					(Option.isSome(dual(context, value.callee)) && !dataFirst(context, value))) &&
				Array.every(value.arguments, arg => stable(context, arg, allowPropertyReads))
		),
		Match.when({type: 'ArrayExpression'}, value =>
			Array.every(value.elements, element => element === null || stable(context, element, allowPropertyReads))
		),
		Match.when({type: 'ObjectExpression'}, value =>
			Array.every(
				value.properties,
				property =>
					property.type === 'Property' && !property.computed && stable(context, property.value, allowPropertyReads)
			)
		),
		Match.when(
			{computed: false, type: 'MemberExpression'},
			value =>
				transaction(context, value) ||
				effectModuleMember(context, value) ||
				(allowPropertyReads && stable(context, value.object, allowPropertyReads))
		),
		Match.orElse(value => immutable(context, value))
	)
}

// A property read is a reportable operand, but its getter must not move across another operation in a fix.
export function reportable(context: Context, node: ESTree.Node) {
	return stable(context, node, true)
}

// A direct call reads its callee before the subject and calls a member on its object, so only an immutable binding, an Effect module's export or a built step keeps the result.
export function inertCallee(context: Context, node: ESTree.Node) {
	if (node.type === 'Identifier') return immutable(context, node)
	if (node.type === 'CallExpression') return stable(context, node)
	return effectModuleMember(context, node) || transaction(context, node)
}
