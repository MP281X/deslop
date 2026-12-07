import {Array, Graph, HashSet, Option, Predicate, Record, Schema, String, pipe} from 'effect'

import type {Context, ESTree, Fix, Fixer, Scope, Token, Variable} from 'vite-plus/lint/plugins'

const LENGTH_TESTS: Record.ReadonlyRecord<string, LengthTest> = {
	'!== 0': 'nonEmpty',
	'< 1': 'empty',
	'<= 0': 'empty',
	'=== 0': 'empty',
	'> 0': 'nonEmpty',
	'>= 1': 'nonEmpty'
}

export const TEST_RUNNERS = /^(?:@effect\/vitest|vitest|vite-plus\/test)$/u

type LengthTest = typeof LengthTest.Type
const LengthTest = Schema.Literals(['empty', 'nonEmpty'])

// Names, literals and the openings of calls, arrays and objects run no code, so a getter cannot run before a moved read.
export function inert(token: Token) {
	if (Array.contains(['Boolean', 'Identifier', 'Null', 'Numeric', 'String'], token.type)) return true
	if (token.type === 'Keyword') return Array.contains(['const', 'new', 'return'], token.value)
	return token.type === 'Punctuator' && Array.contains(['(', ',', ':', '=', '[', '{'], token.value)
}

export function variableFromScope(input: {name: string; scope: Scope | null}): Option.Option<Variable> {
	if (input.scope === null) return Option.none()
	const scope = input.scope
	return Option.orElse(Option.fromNullishOr(scope.set.get(input.name)), () =>
		variableFromScope({name: input.name, scope: scope.upper})
	)
}

// A name the code declares or reads; a built-in global such as Option that the file never reads is free to take.
export function boundVariable(input: {name: string; scope: Scope | null}) {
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
		Option.map(reference => reference.identifier)
	)
}

export function variableOf(context: Context, node: ESTree.IdentifierReference) {
	return variableFromScope({name: node.name, scope: context.sourceCode.getScope(node)})
}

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

function readImportedNames(program: ESTree.Program) {
	const names = importNames(program.body)
	importedNames.set(program, names)
	return names
}

function importsOf(context: Context, node: ESTree.IdentifierReference) {
	if (
		!Array.contains(importedNames.get(context.sourceCode.ast) ?? readImportedNames(context.sourceCode.ast), node.name)
	) {
		return []
	}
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
			input.importedName === undefined ||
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
export function effectImport(input: {context: Context; fixer: Fixer; name: string; node: ESTree.Node}) {
	const imports: Option.Option<Fix[]> = pipe(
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
							Option.map(statement => input.fixer.insertTextBefore(statement, `import {${input.name}} from 'effect'\n`))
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
	return imports
}

// The 'effect' import lists without the names whose every read the fixes drop.
export function droppedEffectImports(input: {context: Context; dropped: ESTree.Node[]; fixer: Fixer}) {
	return Array.flatMap(input.context.sourceCode.ast.body, statement => {
		if (statement.type !== 'ImportDeclaration' || statement.source.value !== 'effect') return []
		const kept = Array.filter(
			statement.specifiers,
			specifier =>
				!Array.every(input.context.sourceCode.getDeclaredVariables(specifier), variable =>
					Array.every(variable.references, reference =>
						Array.some(input.dropped, read => read === reference.identifier)
					)
				) ||
				Array.every(input.context.sourceCode.getDeclaredVariables(specifier), variable =>
					Array.isArrayEmpty(variable.references)
				)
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
	if (node.body === null) return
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
					definition.node.init === null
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

export type Pipeline = {
	method: boolean
	node: ESTree.CallExpression
	steps: ESTree.Expression[]
	subject: ESTree.Expression
}

// Removes one named import, with its comma, or the whole declaration when it imports nothing else.
export function removeSpecifier(input: {context: Context; fixer: Fixer; specifier: ESTree.ImportSpecifier}) {
	if (input.specifier.parent.type === 'ImportDeclaration' && input.specifier.parent.specifiers.length === 1) {
		return input.fixer.remove(input.specifier.parent)
	}
	const before = input.context.sourceCode.getTokenBefore(input.specifier)
	if (before?.value === ',') return input.fixer.removeRange([before.range[0], input.specifier.range[1]])
	const after = input.context.sourceCode.getTokenAfter(input.specifier)
	return input.fixer.removeRange([input.specifier.range[0], after?.range[1] ?? input.specifier.range[1]])
}

// A pipeline: Effect's `pipe(subject, ...steps)`, or the method `subject.pipe(...steps)`.
export function pipeline(context: Context, node: ESTree.Node): Option.Option<Pipeline> {
	if (node.type !== 'CallExpression' || node.optional) return Option.none()
	const args = Array.filter(
		node.arguments,
		(argument): argument is ESTree.Expression => argument.type !== 'SpreadElement'
	)
	if (args.length !== node.arguments.length) return Option.none()
	if (
		node.callee.type === 'Identifier' &&
		isImportBinding({context, importedName: 'pipe', node: node.callee, source: 'effect'})
	) {
		return Option.map(Array.head(args), subject => ({method: false, node, steps: Array.drop(args, 1), subject}))
	}
	if (
		node.callee.type === 'MemberExpression' &&
		!node.callee.computed &&
		!node.callee.optional &&
		node.callee.object.type !== 'Super' &&
		Option.contains(memberName(node.callee), 'pipe')
	) {
		return Option.some({method: true, node, steps: args, subject: node.callee.object})
	}
	return Option.none()
}

// The pipeline that applies `node` as a step, never as its subject.
export function pipelineOf(context: Context, node: ESTree.Node) {
	return Option.filter(pipeline(context, node.parent ?? node), piped => Array.contains(piped.steps, node))
}

// The pipeline `node` takes part in, as its subject or one of its steps.
export function enclosingPipeline(context: Context, node: ESTree.Node) {
	return pipe(
		[node.parent, node.parent?.parent],
		Array.flatMap(candidate =>
			pipe(
				Option.fromNullishOr(candidate),
				Option.flatMap(parent => pipeline(context, parent)),
				Option.toArray
			)
		),
		Array.findFirst(piped => piped.subject === node || Array.contains(piped.steps, node))
	)
}

// The steps a pipeline applies after `node`, its subject or one of its steps.
export function laterSteps(context: Context, node: ESTree.Node) {
	return pipe(
		enclosingPipeline(context, node),
		Option.map(piped =>
			pipe(
				piped.steps,
				Array.findFirstIndex(step => step === node),
				Option.match({onNone: () => piped.steps, onSome: index => Array.drop(piped.steps, index + 1)})
			)
		),
		Option.getOrElse(() => Array.empty<ESTree.Expression>())
	)
}

type Chain = {calls: ESTree.CallExpression[]; members: string[]; root: ESTree.IdentifierReference}

function chainOf(node: ESTree.Expression | ESTree.Super): Option.Option<Chain> {
	if (node.type === 'Identifier') return Option.some({calls: [], members: [], root: node})
	if (node.type === 'MemberExpression') {
		return Option.flatMap(memberName(node), name =>
			Option.map(chainOf(node.object), chain => ({...chain, members: Array.append(chain.members, name)}))
		)
	}
	if (node.type === 'CallExpression') {
		return Option.map(chainOf(node.callee), chain => ({...chain, calls: Array.append(chain.calls, node)}))
	}
	return Option.none()
}

// A test API is a registration function imported from the test runner, or the parameter a layer passes its tests, as in `it.layer(Live)(test => …)`.
function isTestApi(context: Context, node: ESTree.IdentifierReference): boolean {
	if (
		Array.some(['describe', 'it', 'layer', 'suite', 'test'], name =>
			isImportBinding({context, importedName: name, node, source: TEST_RUNNERS})
		)
	) {
		return true
	}
	return Option.exists(variableOf(context, node), variable =>
		Array.some(
			variable.defs,
			definition =>
				definition.type === 'Parameter' &&
				definition.node.parent?.type === 'CallExpression' &&
				Array.some(definition.node.parent.arguments, argument => argument === definition.node) &&
				Option.exists(
					chainOf(definition.node.parent.callee),
					chain =>
						(chain.root.name === 'layer' || Array.contains(chain.members, 'layer')) && isTestApi(context, chain.root)
				)
		)
	)
}

export function testHook(context: Context, node: ESTree.Expression | ESTree.Super) {
	return (
		node.type === 'Identifier' &&
		Array.some(['afterAll', 'afterEach', 'beforeAll', 'beforeEach'], name =>
			isImportBinding({context, importedName: name, node, source: TEST_RUNNERS})
		)
	)
}

export function testChain(context: Context, node: ESTree.Expression | ESTree.Super) {
	return Option.filter(chainOf(node), chain => isTestApi(context, chain.root))
}

// The native vitest rules read registrations on any root named it, test or describe, but no @effect/vitest member such as `it.effect`.
export function hasEffectMember(members: string[]) {
	return Array.some(members, member =>
		Array.contains(['effect', 'flakyTest', 'layer', 'live', 'prop', 'scoped', 'scopedLive'], member)
	)
}

export function isFunction(node: ESTree.Node) {
	return Array.contains(['ArrowFunctionExpression', 'FunctionDeclaration', 'FunctionExpression'], node.type)
}

function propertyKey(property: ESTree.ObjectExpression['properties'][number]) {
	if (property.type !== 'Property' || property.computed) return Option.none<string>()
	if (property.key.type === 'Identifier') return Option.some(property.key.name)
	if (property.key.type === 'Literal' && Predicate.isString(property.key.value)) return Option.some(property.key.value)
	return Option.none<string>()
}

export function optionKeys(node: ESTree.Node) {
	if (node.type !== 'ObjectExpression') return Array.empty<string>()
	return Array.getSomes(Array.map(node.properties, propertyKey))
}

function isTestClockMember(context: Context, node: ESTree.Node, propertyName: string) {
	return (
		node.type === 'MemberExpression' &&
		node.object.type === 'Identifier' &&
		Option.contains(memberName(node), propertyName) &&
		isImportBinding({context, importedName: 'TestClock', node: node.object, source: 'effect/testing'})
	)
}

export function isTestClockCall(context: Context, node: ESTree.Node, propertyName: string) {
	return node.type === 'CallExpression' && isTestClockMember(context, node.callee, propertyName)
}

function runsLive(context: Context, call: ESTree.CallExpression) {
	return (
		isTestClockMember(context, call.callee, 'withLive') ||
		Array.some(call.arguments, argument => isTestClockMember(context, argument, 'withLive'))
	)
}

// `it.live`, `it.scopedLive` and a layer built with `excludeTestServices: true` leave the TestClock out.
function liveTester(chain: Chain) {
	return (
		Array.some(chain.members, member => member === 'live' || member === 'scopedLive') ||
		Array.some(chain.calls, call =>
			Array.some(
				call.arguments,
				argument =>
					argument.type === 'ObjectExpression' &&
					Array.some(
						argument.properties,
						property =>
							Option.contains(propertyKey(property), 'excludeTestServices') &&
							property.type === 'Property' &&
							property.value.type === 'Literal' &&
							property.value.value === true
					)
			)
		)
	)
}

// Whether a node runs on the real clock rather than the TestClock that `it.effect` provides.
export function onRealClock(context: Context, node: ESTree.Node): boolean {
	if (Predicate.isNullish(node.parent)) return false
	if (
		node.parent.type === 'CallExpression' &&
		(runsLive(context, node.parent) ||
			(Array.some(node.parent.arguments, argument => argument === node) &&
				Option.exists(testChain(context, node.parent.callee), liveTester)))
	) {
		return true
	}
	return onRealClock(context, node.parent)
}

export function importedMember(input: {
	context: Context
	importedName: string
	node: ESTree.Expression
	propertyName?: string
	source?: string
}): input is {
	context: Context
	importedName: string
	node: ESTree.MemberExpression
	propertyName?: string
	source?: string
} {
	return (
		input.node.type === 'MemberExpression' &&
		input.node.object.type === 'Identifier' &&
		(input.propertyName === undefined || Option.contains(memberName(input.node), input.propertyName)) &&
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

function isWriteTarget(node: ESTree.Node) {
	if (node.parent === null) return false
	return (
		((node.parent.type === 'AssignmentExpression' || node.parent.type === 'AssignmentPattern') &&
			node.parent.left === node) ||
		node.parent.type === 'ArrayPattern' ||
		node.parent.type === 'RestElement' ||
		(node.parent.type === 'Property' && node.parent.value === node && node.parent.parent.type === 'ObjectPattern') ||
		((node.parent.type === 'ForInStatement' || node.parent.type === 'ForOfStatement') && node.parent.left === node) ||
		node.parent.type === 'UpdateExpression' ||
		(node.parent.type === 'UnaryExpression' && node.parent.operator === 'delete')
	)
}

export function isFilteredCount(input: {context: Context; node: ESTree.Node}) {
	if (
		input.node.type !== 'MemberExpression' ||
		input.node.optional ||
		!Option.contains(memberName(input.node), 'length') ||
		input.node.object.type !== 'CallExpression'
	) {
		return false
	}
	const target = outermost(input.node)
	return (
		!input.node.object.optional &&
		input.node.object.callee.type === 'MemberExpression' &&
		!input.node.object.callee.optional &&
		input.node.object.arguments.length === 2 &&
		Array.every(input.node.object.arguments, argument => argument.type !== 'SpreadElement') &&
		importedMember({
			context: input.context,
			importedName: 'Array',
			node: input.node.object.callee,
			propertyName: 'filter'
		}) &&
		!isWriteTarget(target)
	)
}

// Whether a comparison of a length with a literal asks for emptiness; eqeqeq and yoda leave the length on the left.
export function lengthTest(node: ESTree.BinaryExpression | ESTree.PrivateInExpression) {
	if (node.right.type !== 'Literal' || !Predicate.isNumber(node.right.value)) return Option.none()
	return Record.get(LENGTH_TESTS, `${node.operator} ${node.right.value}`)
}

export function matches(regExp: RegExp) {
	return (text: string) => Option.isSome(String.match(text, regExp))
}

const isSchemaOperationName = matches(
	/^(?:(?:decode|encode)(?:Unknown)?(?:Effect|Exit|Option|Promise|Result|Sync)|asserts|is)$/u
)

export function isSchemaOperationCall(input: {context: Context; node: ESTree.CallExpression}) {
	if (
		input.node.callee.type !== 'MemberExpression' ||
		!importedMember({context: input.context, importedName: 'Schema', node: input.node.callee})
	) {
		return false
	}
	return Option.exists(memberName(input.node.callee), isSchemaOperationName)
}

function expressionRoot(node: ESTree.Expression): ESTree.Expression {
	if (node.type === 'MemberExpression') return expressionRoot(node.object)
	if (node.type === 'CallExpression' && node.callee.type !== 'Super') return expressionRoot(node.callee)
	if (node.type === 'ChainExpression') return expressionRoot(node.expression)
	if (node.type === 'TSInstantiationExpression') return expressionRoot(node.expression)
	if (node.type === 'TSSatisfiesExpression') return expressionRoot(node.expression)
	return node
}

function expressionUsesSchema(context: Context, node: ESTree.Expression) {
	const root = expressionRoot(node)
	return root.type === 'Identifier' && isImportBinding({context, importedName: 'Schema', node: root, source: 'effect'})
}

// The Schema constructor a definition reaches through calls, instantiations, chains and satisfies clauses.
function schemaDefinitionMember(node: ESTree.Expression): Option.Option<ESTree.MemberExpression> {
	if (node.type === 'CallExpression' && node.callee.type !== 'Super') return schemaDefinitionMember(node.callee)
	if (node.type === 'ChainExpression') return schemaDefinitionMember(node.expression)
	if (node.type === 'TSInstantiationExpression') return schemaDefinitionMember(node.expression)
	if (node.type === 'TSSatisfiesExpression') return schemaDefinitionMember(node.expression)
	if (node.type === 'MemberExpression') {
		if (node.object.type === 'Identifier') return Option.some(node)
		if (node.object.type !== 'Super') return schemaDefinitionMember(node.object)
	}
	return Option.none()
}

const isDerivedSchemaName = matches(/^(?:is|to)[A-Z]/u)
const isFilterSchemaName = matches(/^makeFilter(?:Group)?$/u)

// A schema this file defines: a Schema constructor or class, not a derivation, filter or operation.
export function isSchemaDefinition(input: {context: Context; node: ESTree.Expression}): boolean {
	if (
		input.node.type === 'CallExpression' &&
		input.node.callee.type === 'Identifier' &&
		isImportBinding({context: input.context, importedName: 'pipe', node: input.node.callee, source: 'effect'}) &&
		input.node.arguments[0] !== undefined &&
		input.node.arguments[0].type !== 'SpreadElement'
	) {
		return isSchemaDefinition({context: input.context, node: input.node.arguments[0]})
	}
	if (input.node.type === 'TSSatisfiesExpression') {
		return isSchemaDefinition({context: input.context, node: input.node.expression})
	}
	if (
		input.node.type === 'CallExpression' &&
		input.node.callee.type === 'MemberExpression' &&
		!importedMember({context: input.context, importedName: 'Schema', node: input.node.callee}) &&
		Option.contains(memberName(input.node.callee), 'make')
	) {
		return false
	}
	if (!expressionUsesSchema(input.context, input.node)) return false
	return Option.exists(schemaDefinitionMember(input.node), member => {
		if (!importedMember({context: input.context, importedName: 'Schema', node: member})) return false
		return Option.exists(
			memberName(member),
			name => !isSchemaOperationName(name) && !isDerivedSchemaName(name) && !isFilterSchemaName(name)
		)
	})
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

export function isInferredType(input: {name: string; node: ESTree.TSType}) {
	return (
		input.node.type === 'TSTypeQuery' &&
		input.node.exprName.type === 'TSQualifiedName' &&
		input.node.exprName.left.type === 'Identifier' &&
		input.node.exprName.left.name === input.name &&
		input.node.exprName.right.name === 'Type'
	)
}

function schemaQualifiedType(input: {context: Context; node: ESTree.TSType; propertyName: string}) {
	return (
		input.node.type === 'TSTypeReference' &&
		input.node.typeName.type === 'TSQualifiedName' &&
		input.node.typeName.left.type === 'Identifier' &&
		input.node.typeName.left.name === 'Schema' &&
		input.node.typeName.right.name === input.propertyName &&
		isImportBinding({context: input.context, importedName: 'Schema', node: input.node.typeName.left, source: 'effect'})
	)
}

export function schemaSchemaType(input: {context: Context; node: ESTree.TSType}) {
	return schemaQualifiedType({context: input.context, node: input.node, propertyName: 'Schema'})
}

function isSchemaCodecType(input: {context: Context; node: ESTree.TSType}) {
	return (
		schemaQualifiedType({context: input.context, node: input.node, propertyName: 'Codec'}) || schemaSchemaType(input)
	)
}

function typeArgumentName(node: ESTree.TSType) {
	if (node.type !== 'TSTypeReference' || node.typeArguments === null) return Option.none<string>()
	return pipe(
		node.typeArguments.params,
		Array.get(0),
		Option.flatMap(parameter => {
			if (parameter.type !== 'TSTypeReference' || parameter.typeName.type !== 'Identifier') return Option.none<string>()
			return Option.some(parameter.typeName.name)
		})
	)
}

// The type a `Schema.suspend((): Schema.Codec<T> => ...)` thunk names, which seeds the search for recursive schemas.
export function suspendedTypeName(input: {context: Context; node: ESTree.CallExpression}) {
	if (
		input.node.callee.type === 'Super' ||
		!importedMember({context: input.context, importedName: 'Schema', node: input.node.callee, propertyName: 'suspend'})
	) {
		return Option.none()
	}
	return pipe(
		Array.get(input.node.arguments, 0),
		Option.flatMap(argument => {
			if (argument.type !== 'ArrowFunctionExpression' && argument.type !== 'FunctionExpression') return Option.none()
			return Option.fromNullishOr(argument.returnType)
		}),
		Option.filter(returnType => isSchemaCodecType({context: input.context, node: returnType.typeAnnotation})),
		Option.flatMap(returnType => typeArgumentName(returnType.typeAnnotation))
	)
}

function memberType(member: ESTree.TSSignature) {
	if (member.type === 'TSIndexSignature') return Option.some(member.typeAnnotation.typeAnnotation)
	if (member.type === 'TSPropertySignature') {
		return Option.map(Option.fromNullishOr(member.typeAnnotation), annotation => annotation.typeAnnotation)
	}
	return Option.map(Option.fromNullishOr(member.returnType), annotation => annotation.typeAnnotation)
}

// The one type inside a type that only wraps it.
function wrappedType(node: ESTree.TSType | ESTree.TSTupleElement) {
	if (node.type === 'TSArrayType' || node.type === 'TSNamedTupleMember') return Option.some(node.elementType)
	if (
		node.type === 'TSTypeOperator' ||
		node.type === 'TSParenthesizedType' ||
		node.type === 'TSOptionalType' ||
		node.type === 'TSRestType'
	) {
		return Option.some(node.typeAnnotation)
	}
	if (node.type === 'TSFunctionType' || node.type === 'TSConstructorType') {
		return Option.some(node.returnType.typeAnnotation)
	}
	return Option.none()
}

// The type a chain of wrappers holds.
function unwrapped(node: ESTree.TSType | ESTree.TSTupleElement): ESTree.TSType | ESTree.TSTupleElement {
	return Option.match(wrappedType(node), {onNone: () => node, onSome: unwrapped})
}

function referencedTypeNames(wrapper: ESTree.TSType | ESTree.TSTupleElement): string[] {
	const node = unwrapped(wrapper)
	if (node.type === 'TSTypeReference') {
		const argumentNames = pipe(
			Option.fromNullishOr(node.typeArguments),
			Option.map(typeArguments => Array.flatMap(typeArguments.params, referencedTypeNames)),
			Option.getOrElse(() => Array.empty<string>())
		)
		if (node.typeName.type !== 'Identifier') return argumentNames
		return Array.prepend(argumentNames, node.typeName.name)
	}
	if (node.type === 'TSUnionType' || node.type === 'TSIntersectionType') {
		return Array.flatMap(node.types, referencedTypeNames)
	}
	if (node.type === 'TSTemplateLiteralType') return Array.flatMap(node.types, referencedTypeNames)
	if (node.type === 'TSTupleType') return Array.flatMap(node.elementTypes, referencedTypeNames)
	if (node.type === 'TSIndexedAccessType') {
		return Array.appendAll(referencedTypeNames(node.objectType), referencedTypeNames(node.indexType))
	}
	if (node.type === 'TSConditionalType') {
		return Array.flatMap([node.checkType, node.extendsType, node.trueType, node.falseType], referencedTypeNames)
	}
	if (node.type === 'TSMappedType') {
		return pipe(
			[node.constraint, node.nameType, node.typeAnnotation],
			Array.map(child => Option.fromNullishOr(child)),
			Array.getSomes,
			Array.flatMap(referencedTypeNames)
		)
	}
	if (node.type === 'TSTypeLiteral') {
		return pipe(node.members, Array.map(memberType), Array.getSomes, Array.flatMap(referencedTypeNames))
	}
	return Array.empty<string>()
}

type NameEdges = {name: string; targets: string[]}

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

export function isTestFile(context: Context) {
	return matches(/\.test\.[cm]?[jt]sx?$/u)(context.filename)
}

export function isTimerCall(context: Context, node: ESTree.Node) {
	return (
		node.type === 'CallExpression' &&
		node.callee.type === 'Identifier' &&
		Array.contains(['setImmediate', 'setInterval', 'setTimeout'], node.callee.name) &&
		!Option.exists(variableOf(context, node.callee), variable => Array.isArrayNonEmpty(variable.defs))
	)
}

// A step that waits on a clock: a timer, Effect.sleep or Effect.delay, Stream.tick, or a schedule that spaces its runs in time.
export function isClockWait(context: Context, node: ESTree.Node) {
	if (isTimerCall(context, node)) return true
	if (node.type !== 'MemberExpression') return false
	return (
		Array.some(['delay', 'sleep'], propertyName =>
			importedMember({context, importedName: 'Effect', node, propertyName})
		) ||
		importedMember({context, importedName: 'Stream', node, propertyName: 'tick'}) ||
		Array.some(['exponential', 'fibonacci', 'fixed', 'spaced', 'windowed'], propertyName =>
			importedMember({context, importedName: 'Schedule', node, propertyName})
		)
	)
}

function referenceNames(context: Context, node: ESTree.Node): string[] {
	const nested = pipe(
		childNodes(context, node),
		Array.filter(
			child =>
				!(node.type === 'Property' && !node.computed && child === node.key) &&
				!(node.type === 'MemberExpression' && !node.computed && child === node.property)
		),
		Array.flatMap(child => referenceNames(context, child))
	)
	if (node.type !== 'Identifier') return nested
	return Array.prepend(nested, node.name)
}

function schemaEdges(context: Context, statement: ESTree.Statement | ESTree.ModuleDeclaration) {
	const declaration = statementDeclaration(statement)
	if (declaration?.type === 'TSTypeAliasDeclaration') {
		if (isInferredType({name: declaration.id.name, node: declaration.typeAnnotation})) return Array.empty<NameEdges>()
		return [{name: declaration.id.name, targets: referencedTypeNames(declaration.typeAnnotation)}]
	}
	if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') return Array.empty<NameEdges>()
	return Array.flatMap(declaration.declarations, declarator => {
		if (declarator.id.type !== 'Identifier' || declarator.init === null) return Array.empty<NameEdges>()
		return [{name: declarator.id.name, targets: referenceNames(context, declarator.init)}]
	})
}

export function schemaCycleNames(input: {context: Context; program: ESTree.Program; seeds: string[]}) {
	if (
		Array.isArrayEmpty(input.seeds) ||
		!Array.some(
			input.program.body,
			statement =>
				statement.type === 'ImportDeclaration' &&
				statement.source.value === 'effect' &&
				Array.some(
					statement.specifiers,
					specifier =>
						specifier.type === 'ImportSpecifier' &&
						specifier.imported.type === 'Identifier' &&
						specifier.imported.name === 'Schema'
				)
		)
	) {
		return Array.empty<string>()
	}
	const edges = Array.flatMap(input.program.body, statement => schemaEdges(input.context, statement))
	const names = pipe(
		edges,
		Array.map(edge => edge.name),
		Array.dedupe
	)
	const graph = Graph.directed<string, 'reads'>(mutable => {
		const indices = Record.fromIterableWith(names, name => [name, Graph.addNode(mutable, name)] as const)
		for (const edge of edges) {
			for (const target of edge.targets) {
				pipe(
					indices,
					Record.get(edge.name),
					Option.zipWith(Record.get(indices, target), (source, sink) => Graph.addEdge(mutable, source, sink, 'reads'))
				)
			}
		}
	})
	return pipe(
		Graph.stronglyConnectedComponents(graph),
		Array.map(component => Array.getSomes(Array.map(component, index => Graph.getNode(graph, index)))),
		Array.filter(component => {
			const members = HashSet.fromIterable(component)
			return (
				(component.length > 1 ||
					Array.some(edges, edge => HashSet.has(members, edge.name) && Array.contains(edge.targets, edge.name))) &&
				Array.some(component, name => Array.contains(input.seeds, name))
			)
		}),
		Array.flatten
	)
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
	if (node.body === null) return false
	if (node.body.type !== 'BlockStatement') return true
	if (node.body.body.length !== 1) return false
	const statement = node.body.body[0]
	return (
		statement?.type === 'ExpressionStatement' || (statement?.type === 'ReturnStatement' && statement.argument !== null)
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
		input.node.typeParameters !== null ||
		!hasSingleStatementExpression(input.node)
	) {
		return false
	}
	return Option.exists(boundReads(input), reads => reads.length === 1)
}

// One Effect function in a composition, named by its module and function; `call` holds the arguments a rewrite carries over, data included, when one call holds them all.
function effectStep(
	context: Context,
	callee: ESTree.Node,
	step: {call: Option.Option<ESTree.CallExpression>; node: ESTree.Node; operands: ESTree.Node[]}
) {
	if (
		callee.type !== 'MemberExpression' ||
		callee.object.type !== 'Identifier' ||
		!isImportBinding({context, node: callee.object, source: 'effect'})
	) {
		return Option.none()
	}
	const module = callee.object.name
	return Option.map(memberName(callee), name => ({...step, module, name}))
}

// A pipe step: `Module.name` or `Module.name(...operands)`.
function pipeStep(context: Context, node: ESTree.Node) {
	if (node.type === 'CallExpression') {
		return effectStep(context, node.callee, {call: Option.some(node), node, operands: node.arguments})
	}
	return effectStep(context, node, {call: Option.none(), node, operands: []})
}

// A function applied to its data: data-first `Module.name(data, ...operands)` or data-last `Module.name(...operands)(data)`.
function appliedStep(context: Context, node: ESTree.Node) {
	if (node.type !== 'CallExpression') return Option.none()
	const subject = Array.head(node.arguments)
	if (node.callee.type === 'CallExpression') {
		if (node.arguments.length !== 1) return Option.none()
		return Option.all({
			data: subject,
			step: effectStep(context, node.callee.callee, {
				call: Option.none(),
				node: node.callee,
				operands: node.callee.arguments
			})
		})
	}
	return Option.all({
		data: subject,
		step: effectStep(context, node.callee, {call: Option.some(node), node, operands: Array.drop(node.arguments, 1)})
	})
}

// Two Effect functions applied one after the other: nested as `Outer(Inner(data))`, or adjacent pipe steps; `start` and `end` span both.
export function composedSteps(context: Context, node: ESTree.CallExpression) {
	if (
		node.callee.type === 'Identifier' &&
		isImportBinding({context, importedName: 'pipe', node: node.callee, source: 'effect'})
	) {
		const steps = Array.map(node.arguments, (argument, index) => {
			if (index === 0) return Option.map(appliedStep(context, argument), applied => applied.step)
			return pipeStep(context, argument)
		})
		return pipe(
			steps,
			Array.zip(Array.drop(steps, 1)),
			Array.map(pair =>
				Option.map(Option.all({inner: pair[0], outer: pair[1]}), adjacent => ({
					...adjacent,
					end: adjacent.outer.node.range[1],
					nested: false,
					report: adjacent.outer.node,
					start: adjacent.inner.node.range[0]
				}))
			),
			Array.getSomes
		)
	}
	return pipe(
		appliedStep(context, node),
		Option.flatMap(outer =>
			Option.map(appliedStep(context, outer.data), inner => ({
				end: node.range[1],
				inner: inner.step,
				nested: true,
				outer: outer.step,
				report: node,
				start: node.range[0]
			}))
		),
		Option.toArray
	)
}

// The source text of a call's arguments, for a rewrite that keeps them.
export function argumentsText(context: Context, node: ESTree.CallExpression) {
	return pipe(
		node.arguments,
		Array.map(argument => context.sourceCode.getText(argument)),
		Array.join(', ')
	)
}
