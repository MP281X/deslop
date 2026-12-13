import {Array, Graph, HashSet, Option, Record, pipe} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {childNodes, matches, memberName, statementDeclaration} from '#lib/ast.ts'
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
