import {Array, HashSet, Option, Predicate, String, Struct, pipe} from 'effect'

import type {Context, ESTree, Fix, Fixer} from 'vite-plus/lint/plugins'

import {memberName, variableFromScope, variableOf} from '#lib/ast.ts'

// The names a file's imports bind, read once per file so a name no import binds skips scope analysis.
const importedNames = new WeakMap<ESTree.Program, string[]>()

// An ambient `declare module 'name' {}` block can hold imports of its own.
function importNames(statements: ESTree.Statement[]): string[] {
	return Array.flatMap(statements, statement => {
		if (statement.type === 'ImportDeclaration') {
			return Array.map(statement.specifiers, specifier => specifier.local.name)
		}
		if (statement.type === 'TSModuleDeclaration' && statement.body?.type === 'TSModuleBlock') {
			return importNames(statement.body.body)
		}
		return []
	})
}

function importsOf(context: Context, node: ESTree.IdentifierReference) {
	const names = importedNames.get(context.sourceCode.ast) ?? importNames(context.sourceCode.ast.body)
	importedNames.set(context.sourceCode.ast, names)
	if (!Array.contains(names, node.name)) return []
	return Option.match(variableOf(context, node), {
		onNone: () => [],
		onSome: variable =>
			Array.flatMap(variable.defs, definition => {
				if (definition.type !== 'ImportBinding' || definition.parent?.type !== 'ImportDeclaration') return []
				return [{source: definition.parent.source.value, specifier: definition.node}]
			})
	})
}

export function isImportBinding(input: {
	context: Context
	importedName?: string
	node: ESTree.IdentifierReference
	source: string | RegExp
}) {
	return Array.some(importsOf(input.context, input.node), binding => {
		if (Predicate.isString(input.source) && binding.source !== input.source) return false
		if (Predicate.isRegExp(input.source) && !input.source.test(binding.source)) return false
		return (
			Predicate.isUndefined(input.importedName) ||
			(binding.specifier.type === 'ImportSpecifier' &&
				binding.specifier.imported.type === 'Identifier' &&
				binding.specifier.imported.name === input.importedName)
		)
	})
}

function importedName(specifier: ESTree.ImportDeclarationSpecifier) {
	if (specifier.type !== 'ImportSpecifier' || specifier.imported.type !== 'Identifier') return ''
	return specifier.imported.name
}

// A fix that calls an Effect module such as Predicate uses the file's import of it, or adds it in its sorted place to the file's named import from 'effect', or a new import before the first statement, which makes the fix span from the import to the call, so the file's other fixes needing it follow on the next fix run; a name bound to something else has no fix.
export function effectImport(input: {
	context: Context
	fixer: Fixer
	name: string
	node: ESTree.Node
}): Option.Option<Fix[]> {
	return pipe(
		variableFromScope({name: input.name, scope: input.context.sourceCode.getScope(input.node)}),
		// A built-in global such as Array is the one the preset replaces with Effect's.
		Option.filter(variable => Array.isArrayNonEmpty(variable.defs)),
		Option.match({
			onNone: () =>
				pipe(
					input.context.sourceCode.ast.body,
					Array.findFirst(
						statement =>
							statement.type === 'ImportDeclaration' &&
							statement.source.value === 'effect' &&
							statement.importKind !== 'type' &&
							Array.every(statement.specifiers, specifier => specifier.type === 'ImportSpecifier')
					),
					Option.flatMap(statement => {
						if (statement.type !== 'ImportDeclaration') return Option.none()
						return pipe(
							Array.findFirst(statement.specifiers, specifier => String.Order(importedName(specifier), input.name) > 0),
							Option.map(specifier => input.fixer.insertTextBefore(specifier, `${input.name}, `)),
							Option.orElse(() =>
								Option.map(Array.last(statement.specifiers), specifier =>
									input.fixer.insertTextAfter(specifier, `, ${input.name}`)
								)
							)
						)
					}),
					Option.orElse(() =>
						pipe(
							input.context.sourceCode.ast.body,
							Array.findFirst(
								statement => statement.type !== 'ExpressionStatement' || Predicate.isNullish(statement.directive)
							),
							Option.map(statement =>
								input.fixer.insertTextBefore(
									statement,
									`import {${input.name}} from 'effect'\n${statement.type === 'ImportDeclaration' ? '' : '\n'}`
								)
							)
						)
					),
					Option.map(Array.of)
				),
			onSome: variable =>
				Option.liftPredicate(Array.empty<Fix>(), () =>
					Array.some(
						variable.defs,
						definition =>
							definition.type === 'ImportBinding' &&
							definition.parent?.type === 'ImportDeclaration' &&
							definition.parent.source.value === 'effect' &&
							definition.parent.importKind !== 'type' &&
							definition.node.type === 'ImportSpecifier' &&
							definition.node.importKind !== 'type' &&
							definition.node.imported.type === 'Identifier' &&
							definition.node.imported.name === input.name
					)
				)
		})
	)
}

function dropsEveryRead(variables: ReturnType<Context['sourceCode']['getDeclaredVariables']>, dropped: ESTree.Node[]) {
	const references = Array.flatMap(variables, Struct.get('references'))
	if (Array.isArrayEmpty(references)) return false
	const reads = HashSet.fromIterable(Array.map(dropped, read => read.range[0]))
	return Array.every(references, reference => HashSet.has(reads, reference.identifier.range[0]))
}

// The 'effect' import lists without the names whose every read the fixes drop.
export function droppedEffectImports(input: {context: Context; dropped: ESTree.Node[]; fixer: Fixer}) {
	return Array.flatMap(input.context.sourceCode.ast.body, statement => {
		if (statement.type !== 'ImportDeclaration' || statement.source.value !== 'effect') return []
		const kept = Array.filter(
			statement.specifiers,
			specifier => !dropsEveryRead(input.context.sourceCode.getDeclaredVariables(specifier), input.dropped)
		)
		if (kept.length === statement.specifiers.length) return []
		if (Array.isArrayEmpty(kept)) return [input.fixer.remove(statement)]
		return pipe(
			Option.all([Array.head(statement.specifiers), Array.last(statement.specifiers)]),
			Option.map(edges =>
				input.fixer.replaceTextRange(
					[edges[0].range[0], edges[1].range[1]],
					pipe(
						kept,
						Array.map(specifier => input.context.sourceCode.getText(specifier)),
						Array.join(', ')
					)
				)
			),
			Option.toArray
		)
	})
}

// Every fold of Effect's Array and Stream.
export const FOLDS = ['mapAccum', 'reduce', 'reduceRight', 'scan', 'scanRight']

export type ImportedMemberOptions = {
	context: Context
	importedName: string
	node: ESTree.Expression
	propertyName?: string
	source?: string
}

export function importedMember(
	input: ImportedMemberOptions
): input is ImportedMemberOptions & {node: ESTree.MemberExpression} {
	return (
		input.node.type === 'MemberExpression' &&
		input.node.object.type === 'Identifier' &&
		(Predicate.isUndefined(input.propertyName) || Option.contains(memberName(input.node), input.propertyName)) &&
		isImportBinding({
			context: input.context,
			importedName: input.importedName,
			node: input.node.object,
			source: input.source ?? 'effect'
		})
	)
}

export function effectMethod(input: {context: Context; node: ESTree.CallExpression}) {
	if (
		input.node.callee.type !== 'MemberExpression' ||
		!importedMember({context: input.context, importedName: 'Effect', node: input.node.callee})
	) {
		return Option.none<string>()
	}
	return memberName(input.node.callee)
}

// The function `Effect.fn(body)`, `Effect.fn('name')(body)` or `Effect.fnUntraced(body)` defines: our own, as a declared function is.
export function effectFunctionBody(context: Context, node: ESTree.Node) {
	if (node.parent?.type !== 'CallExpression' || node.parent.arguments[0] !== node) return false
	return (
		Option.exists(effectMethod({context, node: node.parent}), name => name === 'fn' || name === 'fnUntraced') ||
		(node.parent.callee.type === 'CallExpression' &&
			Option.contains(effectMethod({context, node: node.parent.callee}), 'fn'))
	)
}
