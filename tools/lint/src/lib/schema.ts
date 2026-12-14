import {Array, Graph, HashSet, Option, Predicate, Record, Struct, Tuple, pipe} from 'effect'

import type {Context, ESTree, Variable} from 'vite-plus/lint/plugins'

import {
	childNodes,
	matches,
	memberName,
	memberRoot,
	statementDeclaration,
	typeWrapped,
	variableFromScope
} from '#lib/ast.ts'
import {importedMember, isImportBinding} from '#lib/imports.ts'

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

// Schema members that return no schema: filters, filter makers, and the `to*` derivations that leave Schema for another module's value.
const isNonSchemaMember = matches(
	/^(?:is[A-Z]\w*|make(?:Filter(?:Group)?|Is[A-Z]\w*)|to(?!(?:Type|Encoded|TaggedUnion|Codec[A-Z]\w*)$)[A-Z]\w*)$/u
)

// Methods every schema has that return another schema.
const isSchemaMethod = matches(/^(?:annotate|annotateKey|check|mapElements|mapFields|mapMembers|pipe|rebuild)$/u)

// The modules whose members build schemas, and which members do.
const SCHEMA_MODULES = [
	{
		importedName: 'Schema',
		member: (name: string) => !isSchemaOperationName(name) && !isNonSchemaMember(name),
		source: 'effect'
	},
	{importedName: 'UiSchema', member: (name: string) => name === 'TaggedEnum', source: 'effect/ui'},
	{importedName: 'AsyncResult', member: (name: string) => name === 'Schema', source: 'effect/reactivity'}
]

// The module a schema-building member such as `Schema.Struct`, `UiSchema.TaggedEnum` or `AsyncResult.Schema` belongs to.
function schemaModule(context: Context, node: ESTree.Node) {
	if (node.type !== 'MemberExpression' || node.object.type !== 'Identifier') return Option.none()
	const name = memberName(node)
	const object: ESTree.IdentifierReference = node.object
	return Array.findFirst(
		SCHEMA_MODULES,
		module =>
			Option.exists(name, module.member) &&
			isImportBinding({context, importedName: module.importedName, node: object, source: module.source})
	)
}

function schemaMember(context: Context, node: ESTree.Node) {
	return Option.exists(schemaModule(context, node), module => module.importedName === 'Schema')
}

// A Schema combinator applied in a pipe, such as Schema.brand('Id') or Schema.check(...), which makes the piped value a schema.
function schemaCombinator(context: Context, node: ESTree.Node): boolean {
	const bare = Option.getOrElse(typeWrapped(node), () => node)
	if (bare !== node) return schemaCombinator(context, bare)
	if (node.type === 'CallExpression') return schemaCombinator(context, node.callee)
	return schemaMember(context, node)
}

function importedSchema(context: Context, expression: ESTree.Expression) {
	const root = memberRoot(expression)
	return (
		root.type === 'Identifier' &&
		matches(/^[A-Z]/u)(root.name) &&
		Option.exists(variableFromScope({name: root.name, scope: context.sourceCode.getScope(root)}), variable =>
			Array.some(variable.defs, definition => definition.type === 'ImportBinding')
		)
	)
}

function schemaSteps(context: Context, steps: ESTree.CallExpression['arguments']) {
	return (
		Array.isArrayNonEmpty(steps) &&
		Array.every(steps, argument => argument.type !== 'SpreadElement' && schemaCombinator(context, argument))
	)
}

function localValue(variable: Variable) {
	// A type alias shares the binding but does not determine the schema.
	const values = Array.filter(variable.defs, definition => definition.node.type !== 'TSTypeAliasDeclaration')
	if (values.length !== 1) return
	const definition = values[0]?.node
	if (definition?.type === 'ClassDeclaration') return definition.superClass
	if (
		definition?.type === 'VariableDeclarator' &&
		definition.parent.type === 'VariableDeclaration' &&
		definition.parent.kind === 'const'
	) {
		return definition.init
	}
	return undefined
}

function derivedSchema(context: Context, callee: ESTree.MemberExpression, args: ESTree.CallExpression['arguments']) {
	if (callee.object.type === 'Super' || !importedSchema(context, callee.object)) return false
	return !Option.contains(memberName(callee), 'pipe') || schemaSteps(context, args)
}

function schemaExpression(input: {context: Context; node: ESTree.Node; seen: Variable[]}): boolean {
	const node = input.node
	const bare = Option.getOrElse(typeWrapped(node), () => node)
	if (bare !== node) return schemaExpression({...input, node: bare})
	if (node.type === 'ChainExpression') return schemaExpression({...input, node: node.expression})
	if (node.type === 'Identifier') {
		const scope = input.context.sourceCode.getScope(node)
		return Option.exists(variableFromScope({name: node.name, scope}), variable => {
			const value = localValue(variable)
			return (
				Predicate.isNotNullish(value) &&
				!Array.contains(input.seen, variable) &&
				schemaExpression({...input, node: value, seen: [...input.seen, variable]})
			)
		})
	}

	if (node.type === 'MemberExpression') return schemaMember(input.context, node)
	if (node.type !== 'CallExpression') return false
	const callee = Option.getOrElse(typeWrapped(node.callee), () => node.callee)
	const [first, ...rest] = node.arguments
	if (callee.type === 'Identifier') {
		// `pipe(Note, Schema.brand('Id'))` derives from a schema the file may import; `pipe(value, Schema.decodeUnknownSync(Note))` runs one.
		return (
			isImportBinding({context: input.context, importedName: 'pipe', node: callee, source: 'effect'}) &&
			Predicate.isNotUndefined(first) &&
			first.type !== 'SpreadElement' &&
			(schemaExpression({...input, node: first}) || schemaSteps(input.context, rest))
		)
	}
	// A curried Schema call such as `Schema.check(...)(Schema.Finite)` is a schema when its maker is.
	if (callee.type === 'CallExpression') return schemaExpression({...input, node: callee})
	if (callee.type !== 'MemberExpression') return false
	if (Option.isSome(schemaModule(input.context, callee))) return true
	if (!Option.exists(memberName(callee), isSchemaMethod) || callee.object.type === 'Super') return false
	return schemaExpression({...input, node: callee.object}) || derivedSchema(input.context, callee, node.arguments)
}

// A schema this file defines: a Schema, UiSchema or AsyncResult schema constructor, a combinator over one, or a schema method on a schema this module defines or imports; not a filter, an operation or a value a schema makes.
export function isSchemaDefinition(input: {context: Context; node: ESTree.Expression}): boolean {
	return schemaExpression({context: input.context, node: input.node, seen: []})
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
	if (node.type !== 'TSTypeReference' || Predicate.isNull(node.typeArguments)) return Option.none<string>()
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
		return Option.map(Option.fromNullishOr(member.typeAnnotation), Struct.get('typeAnnotation'))
	}
	return Option.map(Option.fromNullishOr(member.returnType), Struct.get('typeAnnotation'))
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
		if (declarator.id.type !== 'Identifier' || Predicate.isNull(declarator.init)) return Array.empty<NameEdges>()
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
	const names = pipe(edges, Array.map(Struct.get('name')), Array.dedupe)
	const graph = Graph.directed<string, 'reads'>(mutable => {
		const indices = Record.fromIterableWith(names, name => Tuple.make(name, Graph.addNode(mutable, name)))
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
	const seeds = HashSet.fromIterable(input.seeds)
	return pipe(
		Graph.stronglyConnectedComponents(graph),
		Array.map(component => Array.getSomes(Array.map(component, index => Graph.getNode(graph, index)))),
		Array.filter(component => {
			const members = HashSet.fromIterable(component)
			return (
				(component.length > 1 ||
					Array.some(edges, edge => HashSet.has(members, edge.name) && Array.contains(edge.targets, edge.name))) &&
				Array.some(component, name => HashSet.has(seeds, name))
			)
		}),
		Array.flatten
	)
}
