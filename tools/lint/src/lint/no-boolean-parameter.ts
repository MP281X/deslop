import {Array, Option, Predicate, String, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree, Fixer} from 'vite-plus/lint/plugins'

import {outermost} from '#lib/ast.ts'
import {effectMethod} from '#lib/imports.ts'
import {isOptional} from '#lib/one-use.ts'

const MESSAGE =
	'Move this flag into a named key of an options object (`{open}`), so no call passes a bare true or false.'

type FunctionNode = ESTree.Function | ESTree.ArrowFunctionExpression

type Flag = {
	readonly binding: ESTree.BindingIdentifier
	readonly fallback: Option.Option<string>
	readonly key: string
	readonly optional: boolean
	readonly parameter: ESTree.ParamPattern
}

function booleanType(node: ESTree.TSType): boolean {
	if (node.type === 'TSBooleanKeyword') return true
	if (node.type === 'TSLiteralType') return node.literal.type === 'Literal' && Predicate.isBoolean(node.literal.value)
	if (node.type === 'TSParenthesizedType') return booleanType(node.typeAnnotation)
	// An optional flag is still a flag; a union with another value type carries data.
	if (node.type === 'TSUnionType') {
		return (
			Array.some(node.types, booleanType) &&
			Array.every(
				node.types,
				member =>
					booleanType(member) ||
					member.type === 'TSUndefinedKeyword' ||
					member.type === 'TSNullKeyword' ||
					(member.type === 'TSTypeReference' &&
						member.typeName.type === 'Identifier' &&
						member.typeName.name === 'Absent')
			)
		)
	}
	return false
}

// A flag argument makes every caller pass a bare `true` or `false`, which reads as nothing at the call site.
function booleanParameter(node: ESTree.ParamPattern): boolean {
	if (node.type === 'TSParameterProperty') return booleanParameter(node.parameter)
	if (node.type === 'AssignmentPattern') {
		return (node.right.type === 'Literal' && Predicate.isBoolean(node.right.value)) || booleanParameter(node.left)
	}
	if (node.type === 'RestElement') return false
	return Option.exists(Option.fromNullishOr(node.typeAnnotation), annotation => booleanType(annotation.typeAnnotation))
}

// `Effect.fn(body)`, `Effect.fn('name')(body)` and `Effect.fnUntraced(body)` define the function they wrap.
function effectFunctionBody(context: Context, node: FunctionNode) {
	if (node.parent.type !== 'CallExpression' || node.parent.arguments[0] !== node) return false
	return (
		Option.exists(effectMethod({context, node: node.parent}), name => Array.contains(['fn', 'fnUntraced'], name)) ||
		(node.parent.callee.type === 'CallExpression' &&
			Option.contains(effectMethod({context, node: node.parent.callee}), 'fn'))
	)
}

// A callback passed inline as an argument or a property value takes the parameters its target's type declares.
function inlineCallback(context: Context, node: FunctionNode): boolean {
	if (node.type === 'FunctionDeclaration') return false
	if (node.parent.type === 'Property') return !node.parent.method && node.parent.value === node
	if (node.parent.type === 'CallExpression') {
		return Array.contains(node.parent.arguments, node) && !effectFunctionBody(context, node)
	}
	return node.parent.type === 'ArrowFunctionExpression' && inlineCallback(context, node.parent)
}

// The expression that defines a function: itself, or the Effect.fn call around its body.
function definition(context: Context, node: FunctionNode) {
	if (effectFunctionBody(context, node)) return outermost(node.parent)
	return node
}

// The name of a function no other module can reach: a declaration or a `const`, not exported.
function localName(context: Context, node: FunctionNode) {
	if (node.type === 'FunctionDeclaration') {
		if (node.parent.type === 'ExportNamedDeclaration' || node.parent.type === 'ExportDefaultDeclaration') {
			return Option.none()
		}
		return Option.fromNullishOr(node.id)
	}
	const wrapped = outermost(definition(context, node))
	if (
		wrapped.parent?.type !== 'VariableDeclarator' ||
		wrapped.parent.id.type !== 'Identifier' ||
		wrapped.parent.parent.type !== 'VariableDeclaration' ||
		wrapped.parent.parent.kind !== 'const' ||
		wrapped.parent.parent.parent.type === 'ExportNamedDeclaration' ||
		(node.parent.type === 'CallExpression' && node.parent.arguments.length !== 1)
	) {
		return Option.none()
	}
	return Option.some(wrapped.parent.id)
}

// A flag the fix can move: a plain or optional name, or a name defaulted to a boolean literal that callers then spell out.
function flagOf(context: Context, parameter: ESTree.ParamPattern) {
	if (parameter.type === 'Identifier') {
		return Option.some({
			binding: parameter,
			fallback: Option.none(),
			key: context.sourceCode.getText(parameter),
			optional: isOptional(parameter),
			parameter
		})
	}
	if (
		parameter.type !== 'AssignmentPattern' ||
		parameter.left.type !== 'Identifier' ||
		parameter.right.type !== 'Literal' ||
		!Predicate.isBoolean(parameter.right.value)
	) {
		return Option.none()
	}
	const name = parameter.left.name
	return Option.some({
		binding: parameter.left,
		fallback: Option.some(context.sourceCode.getText(parameter.right)),
		key: Option.match(Option.fromNullishOr(parameter.left.typeAnnotation), {
			onNone: () => `${name}: boolean`,
			onSome: () => context.sourceCode.getText(parameter.left)
		}),
		optional: false,
		parameter
	})
}

// A reference that calls the function by name from outside its own body.
function outsideCall(identifier: ESTree.Node, node: FunctionNode) {
	if (
		identifier.parent?.type !== 'CallExpression' ||
		identifier.parent.callee !== identifier ||
		(identifier.range[0] >= node.range[0] && identifier.range[1] <= node.range[1])
	) {
		return Option.none()
	}
	return Option.some(identifier.parent)
}

// The call's flag arguments as one object, in parameter order so they evaluate in the order they did.
function callFix(input: {call: ESTree.CallExpression; context: Context; first: number; fixer: Fixer; flags: Flag[]}) {
	if (
		input.call.optional ||
		input.call.arguments.length < input.first ||
		input.call.arguments.length > input.first + input.flags.length ||
		Array.some(input.call.arguments, argument => argument.type === 'SpreadElement') ||
		// A flag a caller may omit takes its default for any argument that turns out undefined, so only a literal moves as it is.
		Array.some(
			input.flags,
			(flag, index) =>
				(flag.optional || Option.isSome(flag.fallback)) &&
				pipe(
					input.call.arguments,
					Array.get(input.first + index),
					Option.exists(argument => argument.type !== 'Literal' || !Predicate.isBoolean(argument.value))
				)
		)
	) {
		return Option.none()
	}
	const keys = Array.map(input.flags, (flag, index) => ({
		flag,
		text: pipe(
			input.call.arguments,
			Array.get(input.first + index),
			Option.match({
				onNone: () => Option.map(flag.fallback, fallback => `${flag.binding.name}: ${fallback}`),
				onSome: value => {
					if (value.type === 'Identifier' && value.name === flag.binding.name) return Option.some(flag.binding.name)
					return Option.some(`${flag.binding.name}: ${input.context.sourceCode.getText(value)}`)
				}
			})
		)
	}))
	if (Array.some(keys, entry => Option.isNone(entry.text) && !entry.flag.optional)) return Option.none()
	const object = `{${pipe(
		keys,
		Array.map(entry => entry.text),
		Array.getSomes,
		Array.join(', ')
	)}}`
	const given = Array.drop(input.call.arguments, input.first)
	if (Array.isReadonlyArrayNonEmpty(given)) {
		return Option.some(
			input.fixer.replaceTextRange([Array.headNonEmpty(given).range[0], Array.lastNonEmpty(given).range[1]], object)
		)
	}
	if (Array.isReadonlyArrayNonEmpty(input.call.arguments)) {
		return Option.some(input.fixer.insertTextAfter(Array.lastNonEmpty(input.call.arguments), `, ${object}`))
	}
	return Option.some(input.fixer.insertTextBeforeRange([input.call.range[1] - 1, input.call.range[1]], object))
}

// Reads of a flag inside the body become reads of the options object's key; a default writes the parameter itself once.
function readFixes(input: {context: Context; fixer: Fixer; flag: Flag; node: FunctionNode}) {
	const variable = pipe(
		input.context.sourceCode.getDeclaredVariables(input.node),
		Array.findFirst(declared => Array.contains(declared.identifiers, input.flag.binding)),
		Option.getOrUndefined
	)
	if (variable === undefined) return Option.none()
	const references = Array.filter(variable.references, reference => reference.identifier !== input.flag.binding)
	if (Array.some(references, reference => reference.isWrite())) return Option.none()
	return Option.some(
		Array.map(references, reference => {
			if (reference.identifier.parent.type === 'Property' && reference.identifier.parent.shorthand) {
				return input.fixer.replaceText(
					reference.identifier.parent,
					`${input.flag.binding.name}: options.${input.flag.binding.name}`
				)
			}
			return input.fixer.replaceText(reference.identifier, `options.${input.flag.binding.name}`)
		})
	)
}

// A local function called only by name in this file takes its trailing flags as one options object.
function groupFlags(input: {context: Context; fixer: Fixer; node: FunctionNode}) {
	// The object takes the name `options`, and `arguments` would see one argument fewer.
	if (
		input.node.body === null ||
		Option.isSome(String.match(input.context.sourceCode.getText(input.node), /\b(?:options|arguments)\b/u))
	) {
		return Option.none()
	}
	return pipe(
		input.node.params,
		Array.findFirstIndex(booleanParameter),
		Option.flatMap(first => {
			const trailing = Array.drop(input.node.params, first)
			const flags = pipe(
				trailing,
				Array.map(parameter => flagOf(input.context, parameter)),
				Array.getSomes
			)
			if (
				!Array.isArrayNonEmpty(flags) ||
				flags.length !== trailing.length ||
				!Array.every(trailing, booleanParameter)
			) {
				return Option.none()
			}
			const name = Option.getOrUndefined(localName(input.context, input.node))
			if (name === undefined) return Option.none()
			const variable = pipe(
				input.context.sourceCode.getDeclaredVariables(name.parent),
				Array.findFirst(declared => Array.contains(declared.identifiers, name)),
				Option.getOrUndefined
			)
			if (variable === undefined) return Option.none()
			return pipe(
				// A `const` declaration writes its own name once; every other reference must call it.
				variable.references,
				Array.filter(reference => reference.identifier !== name),
				Array.map(reference => outsideCall(reference.identifier, input.node)),
				Option.all,
				Option.flatMap(calls =>
					Option.all({
						calls: Option.all(
							Array.map(calls, call => callFix({call, context: input.context, first, fixer: input.fixer, flags}))
						),
						reads: Option.all(
							Array.map(flags, flag => readFixes({context: input.context, fixer: input.fixer, flag, node: input.node}))
						)
					})
				),
				Option.map(fixes => [
					input.fixer.replaceTextRange(
						[Array.headNonEmpty(flags).parameter.range[0], Array.lastNonEmpty(flags).parameter.range[1]],
						`options: {${pipe(
							flags,
							Array.map(flag => `readonly ${flag.key}`),
							Array.join('; ')
						)}}`
					),
					...fixes.calls,
					...Array.flatten(fixes.reads)
				])
			)
		})
	)
}

export const noBooleanParameter = defineRule({
	create: context => {
		function check(node: FunctionNode) {
			if (inlineCallback(context, node)) return
			pipe(
				node.params,
				Array.filter(booleanParameter),
				Array.forEach((parameter, index) => {
					if (index > 0) {
						context.report({message: MESSAGE, node: parameter})
						return
					}
					context.report({
						fix: fixer => Option.getOrElse(groupFlags({context, fixer, node}), () => []),
						message: MESSAGE,
						node: parameter
					})
				})
			)
		}
		return {
			ArrowFunctionExpression: check,
			FunctionDeclaration: check,
			FunctionExpression: check,
			TSDeclareFunction: check
		}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `import {Array} from 'effect'
export function heading(text: string, options: {readonly large: boolean}) { return [text, options.large] }
export const marked = Array.map([1, 2], (value, index) => [value, index])`
					}
				],
				fixes: [
					{
						'sample.ts': `function heading(text: string, large: boolean, quiet = false) { return [large, quiet, text] }
export const headings = [heading('a', true), heading('b', false, true)]`
					}
				]
			}
		},
		fixable: 'code',
		type: 'problem'
	}
})
