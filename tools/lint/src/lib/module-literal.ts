import {Number, Array, Option, Predicate, String, Struct, pipe} from 'effect'

import type {Context, ESTree, Variable} from 'vite-plus/lint/plugins'

import {typeWrapped, variableFromScope} from '#lib/ast.ts'

function literal(node: ESTree.Node): boolean {
	if (node.type === 'Literal') return Predicate.isNotNull(node.value)
	if (node.type === 'TemplateLiteral') return Array.isArrayEmpty(node.expressions)
	if (node.type === 'UnaryExpression') return node.operator === '-' && literal(node.argument)
	if (node.type === 'BinaryExpression') return literal(node.left) && literal(node.right)
	if (node.type === 'ArrayExpression') {
		return Array.every(
			node.elements,
			element => Predicate.isNotNull(element) && element.type !== 'SpreadElement' && literal(element)
		)
	}
	if (node.type === 'ObjectExpression') {
		return Array.every(
			node.properties,
			property =>
				property.type === 'Property' && !property.computed && property.kind === 'init' && literal(property.value)
		)
	}
	return Option.exists(typeWrapped(node), literal)
}

export function literalConstant(statement: ESTree.Node) {
	if (statement.type !== 'VariableDeclaration' || statement.kind !== 'const' || statement.declarations.length !== 1) {
		return Option.none()
	}
	const [node] = statement.declarations
	if (node?.id.type !== 'Identifier' || Predicate.isNull(node.init) || !literal(node.init)) return Option.none()
	return Option.some({id: node.id, node})
}

function primitive(node: ESTree.Node): boolean {
	if (node.type === 'Literal') return !Predicate.hasProperty(node, 'regex')
	return (
		Array.contains(['BinaryExpression', 'TemplateLiteral', 'UnaryExpression'], node.type) ||
		Option.exists(typeWrapped(node), primitive)
	)
}

// The only read of a private module primitive.
function modulePrimitiveRead(context: Context, node: ESTree.VariableDeclarator) {
	if (
		node.parent.type !== 'VariableDeclaration' ||
		node.parent.kind !== 'const' ||
		node.parent.parent.type !== 'Program' ||
		node.parent.declarations.length !== 1 ||
		node.id.type !== 'Identifier' ||
		Predicate.isNotNull(node.id.typeAnnotation) ||
		Predicate.isNull(node.init) ||
		!literal(node.init) ||
		!primitive(node.init)
	) {
		return Option.none()
	}
	const id = node.id
	return pipe(
		variableFromScope({name: id.name, scope: context.sourceCode.getScope(node)}),
		Option.map(variable => Array.filter(variable.references, reference => reference.identifier !== id)),
		Option.filter(references => references.length === 1),
		Option.flatMap(Array.head),
		Option.filter(reference => reference.isRead() && !reference.isWrite()),
		Option.map(Struct.get('identifier')),
		Option.filter(
			read =>
				read.parent.type !== 'ExportSpecifier' &&
				read.parent.type !== 'ExportDefaultDeclaration' &&
				!String.startsWith(read.parent.type, 'TS')
		)
	)
}

export function singleUseModulePrimitive(context: Context, node: ESTree.VariableDeclarator) {
	return Option.isSome(modulePrimitiveRead(context, node))
}

function constAssertion(node: ESTree.Node) {
	return (
		node.type === 'TSAsExpression' &&
		node.typeAnnotation.type === 'TSTypeReference' &&
		node.typeAnnotation.typeName.type === 'Identifier' &&
		node.typeAnnotation.typeName.name === 'const'
	)
}

// The value as template text; a raw template would turn a carriage return into a line feed, so it stays escaped.
function templateText(init: ESTree.Expression) {
	if (init.type !== 'TemplateLiteral' && init.type !== 'Literal') return Option.none()
	const value = init.type === 'Literal' ? init.value : init.quasis[0]?.value.cooked
	if (!Predicate.isString(value) && !Predicate.isNumber(value)) return Option.none()
	// A dollar at the end or brace at the start can introduce interpolation across adjacent edits.
	return Option.some(
		pipe(
			`${value}`,
			String.replaceAll(/[`\\]|\$\{/gu, '\\$&'),
			String.replaceAll('\r', '\\r'),
			String.replace(/^\{/u, '\\u007b'),
			String.replace(/\$$/u, '\\u0024')
		)
	)
}

// The `${…}` around a read inside an untagged template.
function placeholder(context: Context, read: Variable['references'][number]['identifier']) {
	if (read.parent.type !== 'TemplateLiteral' || read.parent.parent.type === 'TaggedTemplateExpression') {
		return Option.none()
	}
	return Option.zipWith(
		pipe(context.sourceCode.text, String.slice(0, read.range[0]), String.match(/\$\{\s*$/u)),
		pipe(context.sourceCode.text, String.slice(read.range[1]), String.match(/^\s*\}/u)),
		(before, after) => [read.range[0] - before[0].length, read.range[1] + after[0].length] satisfies [number, number]
	)
}

function operandText(context: Context, init: ESTree.Expression, read: Variable['references'][number]['identifier']) {
	const text = context.sourceCode.getText(init)
	if (read.parent.type === 'Property' && read.parent.shorthand) return `${read.name}: ${text}`
	if (
		Array.contains(
			[
				'ArrayExpression',
				'AssignmentExpression',
				'Property',
				'ReturnStatement',
				'SwitchCase',
				'TemplateLiteral',
				'VariableDeclarator'
			],
			read.parent.type
		) ||
		((read.parent.type === 'CallExpression' || read.parent.type === 'NewExpression') && read.parent.callee !== read) ||
		init.type === 'TemplateLiteral' ||
		(init.type === 'Literal' && (Predicate.isString(init.value) || read.parent.type !== 'MemberExpression'))
	) {
		return text
	}
	return `(${text})`
}

// A comment beside the declaration documents why the value has a name, as for a limit.
function documented(context: Context, declaration: ESTree.Node) {
	return (
		Array.isArrayNonEmpty(context.sourceCode.getCommentsBefore(declaration)) ||
		Array.some(
			context.sourceCode.getCommentsAfter(declaration),
			comment => comment.loc.start.line === declaration.loc.end.line
		)
	)
}

// A one-use module primitive to inline, with the edit that moves its value to the read: text joins an untagged template, an operand stays grouped and a shorthand property keeps its key.
function inlinableModulePrimitive(context: Context, node: ESTree.VariableDeclarator) {
	if (node.parent.parent?.type !== 'Program' || Predicate.isNull(node.init) || documented(context, node.parent)) {
		return Option.none()
	}
	const init = node.init
	const end = node.parent.range[1]
	return Option.flatMap(modulePrimitiveRead(context, node), read => {
		// Any other assertion names a type that the read's scope could shadow.
		if (Option.isSome(typeWrapped(init)) && !constAssertion(init)) {
			context.report({
				message: 'Inline this constant and preserve the referenced type in the new scope.',
				node: node.id
			})
			return Option.none()
		}
		return Option.some({
			declaration: [
				node.parent.range[0],
				pipe(context.sourceCode.text, String.charAt(end), Option.contains('\n')) ? Number.increment(end) : end
			] satisfies [number, number],
			edit: pipe(
				templateText(init),
				Option.zipWith(placeholder(context, read), (text, range) => ({range, text})),
				Option.getOrElse(() => ({range: read.range, text: operandText(context, init, read)}))
			),
			node: node.id
		})
	})
}

// Oxlint sees overlapping spans from declaration to read, so submit all disjoint edits together.
export function checkModulePrimitives(context: Context, declarations: readonly ESTree.VariableDeclarator[]) {
	const edits = Array.getSomes(Array.map(declarations, node => inlinableModulePrimitive(context, node)))
	if (!Array.isArrayNonEmpty(edits)) return
	const names = pipe(
		edits,
		Array.map(item => context.sourceCode.getText(item.node)),
		Array.join(', ')
	)
	context.report({
		fix: fixer =>
			Array.flatMap(edits, item => [
				fixer.removeRange(item.declaration),
				fixer.replaceTextRange(item.edit.range, item.edit.text)
			]),
		message: `Inline each module value at its only read (${names}). Document the reason for a named limit.`,
		node: edits[0].node
	})
}
