import {Array, Option, Order, String, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree, Fixer, Reference} from 'vite-plus/lint/plugins'

import {boundVariable, insideGenerator, isFunction, optionKeys, rootName, variableOf} from '#lib/ast.ts'
import {importedMember} from '#lib/imports.ts'

type Match = {
	call: ESTree.CallExpression
	none: ESTree.Node
	some: ESTree.Node
	statement: ESTree.ReturnStatement | ESTree.ExpressionStatement
	subject: ESTree.Expression
	yielded: boolean
}

// The Option the Some branch reads: the subject itself when TypeScript narrows its path, else a const named after the branch's parameter.
type Narrowed = {binding: string; closures: boolean; test: string}

function branch(node: ESTree.ObjectExpression, key: string) {
	return Array.findFirst(node.properties, property => {
		if (
			property.type !== 'Property' ||
			property.computed ||
			property.method ||
			property.key.type !== 'Identifier' ||
			property.key.name !== key
		) {
			return Option.none()
		}
		return Option.some(property.value)
	})
}

// The statement that runs the match: `return Option.match(…)`, `return yield* Option.match(…)` or `yield* Option.match(…)`.
function statementOf(node: ESTree.CallExpression) {
	if (node.parent.type === 'YieldExpression' && node.parent.delegate) return node.parent.parent
	return node.parent
}

function optionMatch(context: Context, node: ESTree.CallExpression) {
	const subject = node.arguments[0]
	const cases = node.arguments[1]
	const statement = statementOf(node)
	const yielded = statement !== node.parent
	if (
		node.arguments.length !== 2 ||
		subject === undefined ||
		subject.type === 'SpreadElement' ||
		cases?.type !== 'ObjectExpression' ||
		!importedMember({context, importedName: 'Option', node: node.callee, propertyName: 'match'}) ||
		!insideGenerator(node) ||
		optionKeys(cases).length !== 2 ||
		(statement.type !== 'ReturnStatement' && (statement.type !== 'ExpressionStatement' || !yielded))
	) {
		return Option.none()
	}
	return Option.map(Option.all({none: branch(cases, 'onNone'), some: branch(cases, 'onSome')}), found => ({
		call: node,
		none: found.none,
		some: found.some,
		statement,
		subject,
		yielded
	}))
}

// `() => Effect.void`: a None case that does nothing, so the statement narrows to Some instead of returning early.
function voidCase(context: Context, node: ESTree.Node) {
	return (
		node.type === 'ArrowFunctionExpression' &&
		Array.isArrayEmpty(node.params) &&
		node.body.type === 'MemberExpression' &&
		importedMember({context, importedName: 'Effect', node: node.body, propertyName: 'void'})
	)
}

function insideClosure(reference: Reference, body: ESTree.Node) {
	function climb(node: ESTree.Node): boolean {
		if (node === body || node.parent === null) return false
		return isFunction(node) || climb(node.parent)
	}
	return climb(reference.identifier)
}

function substituted(input: {body: ESTree.Node; references: Reference[]; text: string; value: string}) {
	return pipe(
		input.references,
		Array.map(reference => {
			if (reference.identifier.parent.type === 'Property' && reference.identifier.parent.shorthand) {
				return {node: reference.identifier.parent, text: `${reference.identifier.name}: ${input.value}`}
			}
			return {node: reference.identifier, text: input.value}
		}),
		Array.sort(Order.flip(Order.mapInput(Order.Number, (edit: {node: ESTree.Node}) => edit.node.range[0]))),
		Array.reduce(
			input.text,
			(result, edit) =>
				`${String.slice(result, 0, edit.node.range[0] - input.body.range[0])}${edit.text}${String.slice(result, edit.node.range[1] - input.body.range[0])}`
		)
	)
}

// A branch's expression with its parameter read as the narrowed Option's value, or Option.none when it holds statements.
function branchText(context: Context, node: ESTree.Node, narrowed: Narrowed) {
	if (node.type === 'Identifier' || (node.type === 'MemberExpression' && Option.isSome(rootName(node)))) {
		return Option.some(`${context.sourceCode.getText(node)}(${narrowed.test}.value)`)
	}
	if (
		node.type !== 'ArrowFunctionExpression' ||
		node.async ||
		node.body.type === 'BlockStatement' ||
		node.body.type === 'SequenceExpression' ||
		node.params.length > 1
	) {
		return Option.none()
	}
	const body = node.body
	const text = context.sourceCode.getText(body)
	const parameter = node.params[0]
	if (parameter === undefined) return Option.some(text)
	if (parameter.type !== 'Identifier') return Option.none()
	return pipe(
		context.sourceCode.getDeclaredVariables(node),
		Array.findFirst(variable => variable.name === parameter.name),
		Option.map(variable => variable.references),
		Option.filter(
			references => narrowed.closures || !Array.some(references, reference => insideClosure(reference, body))
		),
		Option.map(references => substituted({body, references, text, value: `${narrowed.test}.value`}))
	)
}

// A name narrows inside callbacks only while nothing reassigns it; a property path narrows only outside them.
function narrowing(context: Context, match: Match) {
	if (match.subject.type === 'Identifier') {
		return Option.some<Narrowed>({
			binding: '',
			closures: Option.exists(variableOf(context, match.subject), variable =>
				Array.every(variable.references, reference => !reference.isWrite() || reference.init)
			),
			test: match.subject.name
		})
	}
	if (match.subject.type === 'MemberExpression' && Option.isSome(rootName(match.subject))) {
		return Option.some<Narrowed>({binding: '', closures: false, test: context.sourceCode.getText(match.subject)})
	}
	// A statement keeps running after the match, so only a returned match may bind a new name.
	if (match.statement.type !== 'ReturnStatement' || match.some.type !== 'ArrowFunctionExpression') return Option.none()
	const parameter = match.some.params[0]
	if (
		parameter?.type !== 'Identifier' ||
		Option.isSome(boundVariable({name: parameter.name, scope: context.sourceCode.getScope(match.statement)}))
	) {
		return Option.none()
	}
	return Option.some<Narrowed>({
		binding: `const ${parameter.name} = ${context.sourceCode.getText(match.subject)}\n`,
		closures: true,
		test: parameter.name
	})
}

function yieldPrefix(match: Match) {
	if (match.yielded) return 'yield* '
	return ''
}

function rewrite(context: Context, match: Match) {
	if (
		match.statement.parent.type !== 'BlockStatement' ||
		Array.isArrayNonEmpty(context.sourceCode.getCommentsInside(match.statement)) ||
		match.call.callee.type !== 'MemberExpression'
	) {
		return Option.none()
	}
	const option = context.sourceCode.getText(match.call.callee.object)
	const prefix = yieldPrefix(match)
	return Option.flatMap(narrowing(context, match), subject =>
		Option.map(
			Option.all({none: branchText(context, match.none, subject), some: branchText(context, match.some, subject)}),
			texts => {
				if (match.statement.type === 'ExpressionStatement') {
					return `${subject.binding}if (${option}.isSome(${subject.test})) ${prefix}${texts.some}`
				}
				return `${subject.binding}if (${option}.isNone(${subject.test})) return ${prefix}${texts.none}\nreturn ${prefix}${texts.some}`
			}
		)
	)
}

function fix(context: Context, fixer: Fixer, match: Match) {
	return Option.match(rewrite(context, match), {
		onNone: () => [],
		onSome: text => [fixer.replaceText(match.statement, text)]
	})
}

function messageOf(match: Match) {
	if (match.statement.type === 'ReturnStatement') {
		return 'In a generator, return early with `if (Option.isNone(x)) return …`, then read `x.value`.'
	}
	return 'In a generator, run the Some case under `if (Option.isSome(x))` and read `x.value`.'
}

export const optionEarlyReturn = defineRule({
	create: context => ({
		CallExpression: node => {
			pipe(
				optionMatch(context, node),
				Option.filter(match => match.statement.type === 'ReturnStatement' || voidCase(context, match.none)),
				Option.map(match => context.report({fix: fixer => fix(context, fixer, match), message: messageOf(match), node}))
			)
		}
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `import {Effect, Function, Option, String} from 'effect'
export const title = Effect.fn('Notes.title')(function* (name: Option.Option<string>) {
	if (Option.isNone(name)) return 'Untitled'
	return yield* Effect.succeed(name.value)
})
export function label(name: Option.Option<string>) { return Option.match(name, {onNone: Function.constant('Untitled'), onSome: String.capitalize}) }`
					}
				],
				fixes: [
					{
						'sample.ts': `import {Effect, Option} from 'effect'
export const title = Effect.fn('Notes.title')(function* (name: Option.Option<string>) {
	return yield* Option.match(name, {onNone: () => Effect.succeed('Untitled'), onSome: value => Effect.succeed(value)})
})`
					}
				]
			}
		},
		fixable: 'code',
		type: 'suggestion'
	}
})
