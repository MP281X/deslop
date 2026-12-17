import {Array, Option, Predicate, String, Struct, pipe} from 'effect'

import type {Context, ESTree, Scope, Token, Variable} from 'vite-plus/lint/plugins'

// Names, literals and the openings of calls, arrays and objects run no code, so a getter cannot run before a moved read.
export function inert(token: Token) {
	if (Array.contains(['Boolean', 'Identifier', 'Null', 'Numeric', 'String'], token.type)) return true
	if (token.type === 'Keyword') return Array.contains(['const', 'new', 'return'], token.value)
	return token.type === 'Punctuator' && Array.contains(['(', ',', ':', '=', '[', '{'], token.value)
}

export function variableFromScope(input: {name: string; scope: Scope}): Option.Option<Variable> {
	return Option.orElse(Option.fromNullishOr(input.scope.set.get(input.name)), () =>
		Option.flatMap(Option.fromNullishOr(input.scope.upper), upper =>
			variableFromScope({name: input.name, scope: upper})
		)
	)
}

// A name the code declares or reads; a built-in global such as Option that the file never reads is free to take.
export function boundVariable(input: {name: string; scope: Scope}) {
	return Option.filter(
		variableFromScope(input),
		variable => Array.isArrayNonEmpty(variable.defs) || Array.isArrayNonEmpty(variable.references)
	)
}

export function readsOf(input: {context: Context; name: string; node: ESTree.Node}) {
	return Option.map(
		variableFromScope({name: input.name, scope: input.context.sourceCode.getScope(input.node)}),
		variable => Array.filter(variable.references, reference => reference.isRead())
	)
}

export function singleRead(input: {context: Context; name: string; node: ESTree.Node}) {
	return pipe(
		readsOf(input),
		Option.filter(reads => reads.length === 1),
		Option.flatMap(Array.head),
		Option.map(Struct.get('identifier'))
	)
}

export function variableOf(context: Context, node: ESTree.IdentifierReference) {
	return variableFromScope({name: node.name, scope: context.sourceCode.getScope(node)})
}

export function typeWrapped(node: ESTree.Node) {
	if (
		node.type === 'TSAsExpression' ||
		node.type === 'TSInstantiationExpression' ||
		node.type === 'TSNonNullExpression' ||
		node.type === 'TSSatisfiesExpression' ||
		node.type === 'TSTypeAssertion'
	) {
		return Option.some(node.expression)
	}
	return Option.none()
}

export function outermost(node: ESTree.Node): ESTree.Node {
	return pipe(
		Option.fromNullishOr(node.parent),
		Option.filter(parent => Option.isSome(typeWrapped(parent))),
		Option.match({onNone: () => node, onSome: outermost})
	)
}

export function returnedExpression(node: ESTree.Function | ESTree.ArrowFunctionExpression) {
	if (Predicate.isNull(node.body)) return
	if (node.body.type !== 'BlockStatement') return node.body
	if (node.body.body.length !== 1 || node.body.body[0]?.type !== 'ReturnStatement') return
	return node.body.body[0].argument
}

// Follow local immutable aliases only; imports, parameters, mutable bindings and cycles remain unknown.
export function resolveBinding(context: Context, node: ESTree.Node, seen: Variable[] = []): ESTree.Node {
	const expression = Option.getOrElse(typeWrapped(node), () => node)
	if (expression !== node) return resolveBinding(context, expression, seen)
	if (node.type !== 'Identifier') return node
	return pipe(
		variableFromScope({name: node.name, scope: context.sourceCode.getScope(node)}),
		Option.filter(
			variable =>
				variable.defs.length === 1 &&
				!Array.some(seen, previous => previous === variable) &&
				!Array.some(variable.references, reference => reference.isWrite() && !reference.init)
		),
		Option.match({
			onNone: () => node,
			onSome: variable => {
				const definition = variable.defs[0]
				if (definition?.node.type === 'FunctionDeclaration') return definition.node
				if (
					definition?.node.type !== 'VariableDeclarator' ||
					definition.node.parent.type !== 'VariableDeclaration' ||
					definition.node.parent.kind !== 'const' ||
					Predicate.isNull(definition.node.init)
				) {
					return node
				}
				return resolveBinding(context, definition.node.init, [...seen, variable])
			}
		})
	)
}

export function rootName(node: ESTree.Node): Option.Option<string> {
	if (node.type === 'Identifier') return Option.some(node.name)
	if (node.type === 'MemberExpression' && !node.computed && !node.optional) return rootName(node.object)
	return Option.none()
}

export function memberRoot(node: ESTree.Expression): ESTree.Expression {
	if (node.type === 'MemberExpression') return memberRoot(node.object)
	return node
}

export function memberName(node: ESTree.MemberExpression) {
	if (!node.computed && node.property.type === 'Identifier') return Option.some(node.property.name)
	if (node.computed && node.property.type === 'Literal' && Predicate.isString(node.property.value)) {
		return Option.some(node.property.value)
	}
	return Option.none()
}

// `<…>.<name>.make(…)`, one case of the native Modifier union.
export function modifierCase(node: ESTree.Node, name: string) {
	return (
		node.type === 'CallExpression' &&
		node.callee.type === 'MemberExpression' &&
		Option.contains(memberName(node.callee), 'make') &&
		node.callee.object.type === 'MemberExpression' &&
		Option.contains(memberName(node.callee.object), name)
	)
}

export function isFunction(node: ESTree.Node) {
	return Array.contains(['ArrowFunctionExpression', 'FunctionDeclaration', 'FunctionExpression'], node.type)
}

// Whether the nearest function around a node is a generator, as Effect.gen and Effect.fn bodies are.
export function insideGenerator(node: ESTree.Node): boolean {
	if (Predicate.isNull(node.parent)) return false
	if (node.parent.type === 'FunctionExpression' || node.parent.type === 'FunctionDeclaration') {
		return node.parent.generator
	}
	if (node.parent.type === 'ArrowFunctionExpression') return false
	return insideGenerator(node.parent)
}

export function propertyKey(property: ESTree.ObjectExpression['properties'][number]) {
	if (property.type !== 'Property' || property.computed) return Option.none<string>()
	if (property.key.type === 'Identifier') return Option.some(property.key.name)
	if (property.key.type === 'Literal' && Predicate.isString(property.key.value)) return Option.some(property.key.value)
	return Option.none<string>()
}

export function optionKeys(node: ESTree.Node) {
	if (node.type !== 'ObjectExpression') return Array.empty<string>()
	return Array.getSomes(Array.map(node.properties, propertyKey))
}

export function matches(regExp: RegExp) {
	return (text: string) => Option.isSome(String.match(text, regExp))
}

export function statementDeclaration(statement: ESTree.Statement | ESTree.ModuleDeclaration) {
	if (statement.type === 'ExportNamedDeclaration') return statement.declaration
	return statement
}

export function typeAlias(statement: ESTree.Statement | ESTree.ModuleDeclaration) {
	const declaration = statementDeclaration(statement)
	if (declaration?.type !== 'TSTypeAliasDeclaration') return Option.none()
	return Option.some(declaration)
}

function isNode(value: unknown): value is ESTree.Node {
	return Predicate.hasProperty(value, 'type') && Predicate.isString(value.type)
}

export function childNodes(context: Context, node: ESTree.Node) {
	return pipe(
		context.sourceCode.visitorKeys[node.type] ?? [],
		Array.flatMap(key => {
			if (!Predicate.hasProperty(node, key)) return []
			return Array.ensure(node[key])
		}),
		Array.filter(isNode)
	)
}

// Whether a node or a node below it matches; `throughFunctions` decides whether callbacks count, since a loop does not run its callbacks itself.
export function containsNode(input: {
	context: Context
	matches: (node: ESTree.Node) => boolean
	node: ESTree.Node
	throughFunctions: boolean
}): boolean {
	if (input.matches(input.node)) return true
	if (!input.throughFunctions && isFunction(input.node)) return false
	return Array.some(childNodes(input.context, input.node), child => containsNode({...input, node: child}))
}

export function suspends(context: Context, node: ESTree.Node): boolean {
	if (node.type === 'YieldExpression' || node.type === 'AwaitExpression') return true
	if (Array.contains(['ArrowFunctionExpression', 'FunctionDeclaration', 'FunctionExpression'], node.type)) return false
	return Array.some(childNodes(context, node), child => suspends(context, child))
}

// Between the slot and its statement, or an expression-bodied arrow, only markup, a declaration, an await or a yield may stand, so the moved value is not buried in an expression.
function surface(node: ESTree.Node): boolean {
	if (
		Array.contains(['ExpressionStatement', 'ReturnStatement', 'VariableDeclaration'], node.type) ||
		(node.type === 'ArrowFunctionExpression' && node.expression)
	) {
		return true
	}
	if (
		Predicate.isNullish(node.parent) ||
		!Array.contains(
			[
				'AwaitExpression',
				'JSXAttribute',
				'JSXElement',
				'JSXExpressionContainer',
				'JSXFragment',
				'JSXOpeningElement',
				'VariableDeclarator',
				'YieldExpression'
			],
			node.type
		)
	) {
		return false
	}
	return surface(node.parent)
}

// A value spanning several lines reads well inlined only as a whole slot near the surface of its statement (an argument, a JSX child, a returned value), and never when it waits on a step of its own.
export function readable(input: {context: Context; init: ESTree.Node; read: ESTree.Node}) {
	if (!String.includes(input.context.sourceCode.getText(input.init), '\n')) return true
	const slot = outermost(input.read)
	if (Predicate.isNullish(slot.parent) || suspends(input.context, input.init)) return false
	if (slot.parent.type === 'JSXExpressionContainer' || slot.parent.type === 'ReturnStatement') return true
	return (
		Predicate.isNotNullish(slot.parent.parent) &&
		((slot.parent.type === 'CallExpression' && slot.parent.callee !== slot) ||
			slot.parent.type === 'ArrayExpression') &&
		surface(slot.parent.parent)
	)
}

function hasSingleStatementExpression(node: ESTree.Function | ESTree.ArrowFunctionExpression) {
	if (Predicate.isNull(node.body)) return false
	if (node.body.type !== 'BlockStatement') return true
	if (node.body.body.length !== 1) return false
	const statement = node.body.body[0]
	return (
		statement?.type === 'ExpressionStatement' ||
		(statement?.type === 'ReturnStatement' && Predicate.isNotNull(statement.argument))
	)
}

export function bindingName(node: ESTree.Function | ESTree.ArrowFunctionExpression) {
	if (node.type === 'FunctionDeclaration') return Option.fromNullishOr(node.id?.name)
	if (node.parent.type === 'VariableDeclarator' && node.parent.id.type === 'Identifier') {
		return Option.some(node.parent.id.name)
	}
	return Option.none()
}

export function boundReads(input: {context: Context; node: ESTree.Function | ESTree.ArrowFunctionExpression}) {
	return Option.flatMap(bindingName(input.node), name => readsOf({context: input.context, name, node: input.node}))
}

export function singleUseThunk(input: {context: Context; node: ESTree.Function | ESTree.ArrowFunctionExpression}) {
	if (
		Array.isReadonlyArrayNonEmpty(input.node.params) ||
		Predicate.isNotNull(input.node.typeParameters) ||
		!hasSingleStatementExpression(input.node)
	) {
		return false
	}
	return Option.exists(boundReads(input), reads => reads.length === 1)
}
