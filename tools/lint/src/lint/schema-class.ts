import {Array, Option, Predicate, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {matches, memberName, statementDeclaration, typeWrapped} from '#lib/ast.ts'
import {importedMember, isImportBinding} from '#lib/imports.ts'

const SUPPRESSION =
	'or keep it structural with `// oxlint-disable-next-line @deslop/lint/schema-class -- <why it must stay a plain record>`'

const isRefinement = matches(/^(?:annotate|annotateKey|brand|check)$/u)

function schemaMember(input: {context: Context; name: (name: string) => boolean; node: ESTree.Node}) {
	return (
		input.node.type === 'MemberExpression' &&
		importedMember({context: input.context, importedName: 'Schema', node: input.node}) &&
		Option.exists(memberName(input.node), input.name)
	)
}

// `Schema.check(...)`, `Schema.annotate(...)` or `Schema.brand(...)` in a pipe keeps the record a record.
function refinement(context: Context, node: ESTree.Node) {
	return node.type === 'CallExpression' && schemaMember({context, name: isRefinement, node: node.callee})
}

// The call a named schema is underneath its annotations, checks and brands: its Schema.Struct, or the mapFields over another schema.
function recordBase(context: Context, node: ESTree.Node): Option.Option<ESTree.CallExpression> {
	const bare = Option.getOrElse(typeWrapped(node), () => node)
	if (bare !== node) return recordBase(context, bare)
	if (node.type !== 'CallExpression') return Option.none()
	const [first, ...rest] = node.arguments
	if (
		node.callee.type === 'Identifier' &&
		isImportBinding({context, importedName: 'pipe', node: node.callee, source: 'effect'}) &&
		Predicate.isNotUndefined(first) &&
		first.type !== 'SpreadElement' &&
		Array.every(rest, argument => refinement(context, argument))
	) {
		return recordBase(context, first)
	}
	if (node.callee.type !== 'MemberExpression') return Option.none()
	const method = memberName(node.callee)
	if (
		schemaMember({context, name: name => name === 'Struct', node: node.callee}) ||
		Option.contains(method, 'mapFields')
	) {
		return Option.some(node)
	}
	if (node.callee.object.type === 'Super') return Option.none()
	if (
		Option.exists(method, isRefinement) ||
		(Option.contains(method, 'pipe') && Array.every(node.arguments, argument => refinement(context, argument)))
	) {
		return recordBase(context, node.callee.object)
	}
	return Option.none()
}

function mapped(base: ESTree.CallExpression) {
	return base.callee.type === 'MemberExpression' && Option.contains(memberName(base.callee), 'mapFields')
}

// `Schema.Opaque<A>()(Schema.Struct({...}))` names a record the same way.
function opaqueStruct(context: Context, superClass: ESTree.Expression) {
	if (superClass.type !== 'CallExpression' || superClass.callee.type !== 'CallExpression') return false
	const maker: ESTree.Node = superClass.callee.callee
	return (
		schemaMember({context, name: name => name === 'Opaque', node: Option.getOrElse(typeWrapped(maker), () => maker)}) &&
		pipe(
			Array.get(superClass.arguments, 0),
			Option.flatMap(argument => recordBase(context, argument)),
			Option.exists(base => !mapped(base))
		)
	)
}

function classFor(name: string) {
	return `class ${name} extends Schema.Class<${name}, {readonly brand: unique symbol}>('<scope>/${name}')({...}) {}`
}

function reportVariable(context: Context, variable: ESTree.VariableDeclarator) {
	if (variable.id.type !== 'Identifier' || Predicate.isNull(variable.init) || !matches(/^[A-Z]/u)(variable.id.name)) {
		return
	}
	const name = variable.id.name
	Option.map(recordBase(context, variable.init), base =>
		context.report({
			message: mapped(base)
				? `\`${name}\` maps another schema's fields into an unbranded Struct; declare \`${classFor(name)}\` over the mapped fields, ${SUPPRESSION}.`
				: `Declare \`${classFor(name)}\` for this named record, ${SUPPRESSION}. An inline Schema.Struct stays structural.`,
			node: variable
		})
	)
}

export const schemaClass = defineRule({
	create: context => ({
		'Program:exit': program => {
			for (const statement of program.body) {
				const declaration = statementDeclaration(statement)
				if (declaration?.type === 'VariableDeclaration') {
					for (const variable of declaration.declarations) reportVariable(context, variable)
				}
				if (
					declaration?.type === 'ClassDeclaration' &&
					Predicate.isNotNull(declaration.id) &&
					Predicate.isNotNull(declaration.superClass) &&
					opaqueStruct(context, declaration.superClass)
				) {
					context.report({
						message: `Declare \`${classFor(declaration.id.name)}\` instead of Schema.Opaque over Schema.Struct; values decode to the branded class.`,
						node: declaration.superClass
					})
				}
			}
		}
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `import {Schema} from 'effect'
export class Note extends Schema.Class<Note, {readonly brand: unique symbol}>('notes/Note')({title: Schema.String}) {}
export type Notes = typeof Notes.Type
export const Notes = Schema.Array(Schema.Struct({note: Note, pinned: Schema.Boolean}))`
					},
					{
						'sample.ts': `import {Schema} from 'effect'
export type ProviderBody = typeof ProviderBody.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- the provider's JSON body is decoded once and only its fields are read
export const ProviderBody = Schema.Struct({body: Schema.String})`
					}
				],
				rejected: [
					{
						'sample.ts': `import {Schema} from 'effect'
export type Note = typeof Note.Type
export const Note = Schema.Struct({title: Schema.String}).annotate({description: 'A note'})`
					},
					{
						'sample.ts': `import {Schema} from 'effect'
export class Note extends Schema.Opaque<Note, {readonly brand: unique symbol}>()(Schema.Struct({title: Schema.String})) {}`
					},
					{
						'sample.ts': `import {Schema} from 'effect'
export class Note extends Schema.Class<Note, {readonly brand: unique symbol}>('notes/Note')({body: Schema.String, title: Schema.String}) {}
export type Draft = typeof Draft.Type
export const Draft = Note.mapFields(fields => ({title: fields.title}))`
					}
				]
			}
		},
		type: 'problem'
	}
})
