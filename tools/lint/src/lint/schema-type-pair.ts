import {Number, Array, MutableList, Option, Predicate, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree, Fixer} from 'vite-plus/lint/plugins'

import {matches, statementDeclaration, typeAlias, variableFromScope} from '#lib/ast.ts'
import {isInferredType, isSchemaDefinition, schemaCycleNames, schemaSchemaType, suspendedTypeName} from '#lib/schema.ts'

type Names = {cycleNames: string[]; exported: string[]; queries: ESTree.TSTypeQuery[]}

type SchemaStatement = {
	context: Context
	name: string
	program: ESTree.Program
	statement: ESTree.Statement
	variable: ESTree.VariableDeclarator
}

// `typeof Note.Type` outside its pair repeats the derivation the alias names.
function queriedSchema(node: ESTree.TSTypeQuery) {
	if (
		node.exprName.type !== 'TSQualifiedName' ||
		node.exprName.left.type !== 'Identifier' ||
		node.exprName.right.name !== 'Type' ||
		!matches(/^[A-Z]/u)(node.exprName.left.name) ||
		(node.parent.type === 'TSTypeAliasDeclaration' && isInferredType({name: node.parent.id.name, node}))
	) {
		return Option.none()
	}
	return Option.some(node.exprName.left.name)
}

// An `export {Note}` list or a second declaration of the name would make an added `export` a duplicate or a redeclaration.
function exportable(input: SchemaStatement & {exported: string[]}) {
	const declaration = statementDeclaration(input.statement)
	return (
		declaration?.type === 'VariableDeclaration' &&
		declaration.declarations.length === 1 &&
		!Array.contains(input.exported, input.name) &&
		Option.exists(
			variableFromScope({name: input.name, scope: input.context.sourceCode.getScope(input.variable)}),
			variable => Array.countBy(variable.defs, definition => definition.node.type !== 'TSTypeAliasDeclaration') === 1
		)
	)
}

function removeStatement(context: Context, fixer: Fixer, statement: ESTree.Statement | ESTree.ModuleDeclaration) {
	return fixer.removeRange([
		statement.range[0],
		context.sourceCode.getTokenAfter(statement, {includeComments: true})?.range[0] ?? statement.range[1]
	])
}

function reportSchemaAnnotations(context: Context, id: ESTree.BindingIdentifier, init: ESTree.Expression) {
	if (init.type === 'TSSatisfiesExpression' && schemaSchemaType({context, node: init.typeAnnotation})) {
		context.report({message: 'Infer this schema instead of restating Schema.Schema.', node: init})
	}
	if (
		Predicate.isNotNullish(id.typeAnnotation) &&
		schemaSchemaType({context, node: id.typeAnnotation.typeAnnotation})
	) {
		context.report({message: 'Infer this schema instead of annotating Schema.Schema.', node: id})
	}
}

// Both halves of the pair are exported, wherever the Schema lives, so a reader imports the type by the Schema's name.
function reportUnexported(
	input: SchemaStatement & {alias: ESTree.Statement | ESTree.ModuleDeclaration; exported: string[]}
) {
	const unexported = Array.filter(
		[input.alias, input.statement],
		(node): node is ESTree.TSTypeAliasDeclaration | ESTree.VariableDeclaration =>
			node.type === 'TSTypeAliasDeclaration' || node.type === 'VariableDeclaration'
	)
	if (Array.isArrayEmpty(unexported)) return
	input.context.report({
		fix: fixer => {
			if (!exportable(input)) return []
			return Array.map(unexported, node => fixer.insertTextBefore(node, 'export '))
		},
		message: `Export both \`type ${input.name}\` and the \`${input.name}\` Schema where they are declared.`,
		node: input.variable
	})
}

function reportRecursiveSchema(
	input: SchemaStatement & {alias: Option.Option<ESTree.TSTypeAliasDeclaration>; exported: string[]},
	typeStatement: Option.Option<ESTree.Statement | ESTree.ModuleDeclaration>
) {
	if (input.variable.id.type !== 'Identifier') return
	if (
		Option.exists(input.alias, declaration => !isInferredType({name: input.name, node: declaration.typeAnnotation}))
	) {
		Option.map(typeStatement, alias => reportUnexported({...input, alias}))
	} else {
		input.context.report({
			message: `Write \`export type ${input.name} = ...\` by hand immediately before this recursive Schema; typeof ${input.name}.Type is circular.`,
			node: input.variable.id
		})
	}
	if (Predicate.isNotNullish(input.variable.id.typeAnnotation)) {
		input.context.report({
			message: 'Annotate the Schema.suspend thunk, not the recursive Schema.',
			node: input.variable.id
		})
	}
}

function reportSchemaVariable(
	input: Names & {
		context: Context
		program: ESTree.Program
		statement: ESTree.Statement
		variable: ESTree.VariableDeclarator
	}
) {
	if (input.variable.id.type !== 'Identifier' || Predicate.isNull(input.variable.init)) return
	const name = input.variable.id.name
	if (!matches(/^[A-Z]/u)(name)) return
	const typeStatement = pipe(
		input.program.body,
		Array.findFirstIndex(statement => statement === input.statement),
		Option.filter(index => index > 0),
		Option.flatMap(index => Array.get(input.program.body, Number.decrement(index)))
	)
	const alias = pipe(
		typeStatement,
		Option.flatMap(typeAlias),
		Option.filter(declaration => declaration.id.name === name)
	)
	const inferred = Option.exists(alias, declaration => isInferredType({name, node: declaration.typeAnnotation}))
	if (!inferred && !isSchemaDefinition({context: input.context, node: input.variable.init})) return
	const target = {...input, alias, name}
	if (Array.contains(input.cycleNames, name)) {
		reportRecursiveSchema(target, typeStatement)
		return
	}
	reportSchemaAnnotations(input.context, input.variable.id, input.variable.init)
	if (inferred) {
		Option.map(typeStatement, statement => reportUnexported({...target, alias: statement}))
		return
	}
	const queried = Array.filter(
		input.queries,
		query =>
			Option.contains(queriedSchema(query), name) &&
			Option.exists(
				variableFromScope({name, scope: input.context.sourceCode.getScope(query)}),
				variable => variable.scope.block.type === 'Program'
			)
	)
	// The module's other declarations of the name: a hand-written type, or an alias away from the Schema.
	const misplaced = Array.filter(input.program.body, statement => {
		const declaration = statementDeclaration(statement)
		return (
			(declaration?.type === 'TSTypeAliasDeclaration' || declaration?.type === 'TSInterfaceDeclaration') &&
			declaration.id.name === name
		)
	})
	input.context.report({
		// The alias goes in front of the Schema and its leading comments; the file's `typeof Name.Type` queries read it in the same edit, unless a parameter, local or type parameter of that name sits between them and the module's binding.
		fix: fixer => {
			// A hand-written type of the same name may differ from what the Schema derives, so only a person can merge them.
			if (
				!exportable(target) ||
				!Array.every(misplaced, statement =>
					Option.exists(typeAlias(statement), declaration => isInferredType({name, node: declaration.typeAnnotation}))
				)
			) {
				return []
			}
			const start = pipe(
				input.context.sourceCode.getCommentsBefore(input.statement),
				Array.head,
				Option.getOrElse(() => input.statement)
			).range[0]
			return [
				fixer.insertTextBeforeRange([start, start], `export type ${name} = typeof ${name}.Type\n`),
				// The export keyword goes after the Schema's leading comments.
				...(input.statement.type === 'ExportNamedDeclaration'
					? []
					: [fixer.insertTextBefore(input.statement, 'export ')]),
				...Array.map(misplaced, statement => removeStatement(input.context, fixer, statement)),
				...Array.map(queried, query => fixer.replaceText(query, name))
			]
		},
		message: Array.isArrayNonEmpty(misplaced)
			? `Replace the other \`${name}\` type with \`export type ${name} = typeof ${name}.Type\` immediately before this Schema, and export both.`
			: `Place \`export type ${name} = typeof ${name}.Type\` immediately before this Schema, and export both.`,
		node: input.variable
	})
}

export const schemaTypePair = defineRule({
	create: context => {
		const exported = MutableList.make<string>()
		const queries = MutableList.make<ESTree.TSTypeQuery>()
		const seeds = MutableList.make<string>()
		return {
			CallExpression: node => {
				Option.map(suspendedTypeName({context, node}), name => MutableList.append(seeds, name))
			},
			ExportSpecifier: node => {
				if (node.local.type === 'Identifier') MutableList.append(exported, node.local.name)
			},
			'Program:exit': program => {
				const names = {
					cycleNames: schemaCycleNames({context, program, seeds: MutableList.toArray(seeds)}),
					exported: MutableList.toArray(exported),
					queries: MutableList.toArray(queries)
				}
				for (const statement of program.body) {
					const declaration = statementDeclaration(statement)
					if (declaration?.type === 'VariableDeclaration') {
						for (const variable of declaration.declarations) {
							reportSchemaVariable({...names, context, program, statement, variable})
						}
					}
				}
			},
			TSTypeQuery: node => {
				MutableList.append(queries, node)
			}
		}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'src/notes/schema.ts': `import {Schema} from 'effect'
export type Title = typeof Title.Type
export const Title = Schema.NonEmptyString`
					},
					{
						'sample.ts': `import {Schema} from 'effect'
export type Title = typeof Title.Type
export const Title = Schema.NonEmptyString
export type Titles = typeof Titles.Type
export const Titles = Schema.Array(Title)
export function first(titles: Titles): Title { return titles[0] ?? '' }`
					},
					{
						'sample.ts': `import {Schema} from 'effect'
import {AsyncResult} from 'effect/reactivity'
export type TitleRead = typeof TitleRead.Type
export const TitleRead = AsyncResult.Schema({success: Schema.String})`
					}
				],
				fixes: [
					{
						'src/notes/schema.ts': `import {Schema} from 'effect'
type Title = typeof Title.Type
const Title = Schema.NonEmptyString
export function shout(title: Title) { return \`\${title}!\` }`
					},
					{
						'sample.ts': `import {Schema} from 'effect'
export const Title = Schema.NonEmptyString
export function shout(title: typeof Title.Type) { return \`\${title}!\` }`
					},
					{
						'sample.ts': `import {Schema} from 'effect'
import {Title} from './title.ts'
export const ShortTitle = Title.check(Schema.isMaxLength(80))`,
						'title.ts': `import {Schema} from 'effect'
export type Title = typeof Title.Type
export const Title = Schema.NonEmptyString`
					}
				],
				rejected: [
					{
						'sample.ts': `import {Schema} from 'effect'
export interface Title { readonly value: string }
export const Title = Schema.NonEmptyString`
					}
				]
			}
		},
		fixable: 'code',
		type: 'problem'
	}
})
