import {Array, Option, String} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {matches, propertyKey} from '#lib/ast.ts'
import {importedMember} from '#lib/imports.ts'

const MESSAGE =
	"An id names one kind of thing: brand it, as in `Schema.String.pipe(Schema.brand('NoteId'))`, or make it a literal union with `Schema.Literals([...])`."

// `id`, `ids`, `noteId`, `noteIds`.
const ID = /^(?:ids?|[a-z][A-Za-z\d]*Ids?)$/u

const STRINGS = ['NonEmptyString', 'String', 'Trimmed']

// A plain string schema, bare or inside a wrapper such as Schema.Array, Schema.OptionFromNullOr or Model.FieldOption.
function looseString(context: Context, node: ESTree.Node): boolean {
	if (node.type === 'MemberExpression') {
		return Array.some(STRINGS, propertyName => importedMember({context, importedName: 'Schema', node, propertyName}))
	}
	if (node.type !== 'CallExpression' || node.callee.type === 'Super' || node.arguments.length !== 1) return false
	const [inner] = node.arguments
	return (
		inner !== undefined &&
		inner.type !== 'SpreadElement' &&
		(importedMember({context, importedName: 'Schema', node: node.callee}) ||
			importedMember({context, importedName: 'Model', node: node.callee, source: 'effect/schema'})) &&
		looseString(context, inner)
	)
}

// The name of the declaration a node sits in, the nearest one first.
function declaredNames(node: ESTree.Node): string[] {
	if (node.parent === null) return []
	return [
		...((node.parent.type === 'VariableDeclarator' || node.parent.type === 'ClassDeclaration') &&
		node.parent.id?.type === 'Identifier'
			? [node.parent.id.name]
			: []),
		...declaredNames(node.parent)
	]
}

export const typedId = defineRule({
	create: context => ({
		ObjectExpression: node => {
			if (Array.some(declaredNames(node), String.startsWith('Legacy'))) return
			for (const property of node.properties) {
				if (
					property.type === 'Property' &&
					Option.exists(propertyKey(property), matches(ID)) &&
					looseString(context, property.value)
				) {
					context.report({message: MESSAGE, node: property.value})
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
export type NoteId = typeof NoteId.Type
export const NoteId = Schema.String.pipe(Schema.brand('NoteId'))
export type Note = typeof Note.Type
export const Note = Schema.Struct({id: NoteId, range: Schema.Literals(['day', 'week']), title: Schema.String})
// What migration 0002 reads of a note saved before ids were branded.
export type LegacyNote = typeof LegacyNote.Type
export const LegacyNote = Schema.Struct({id: Schema.String})`
					}
				],
				rejected: [
					{
						'sample.ts': `import {Schema} from 'effect'
export type Note = typeof Note.Type
export const Note = Schema.Struct({id: Schema.String, tagIds: Schema.Array(Schema.NonEmptyString)})`
					}
				]
			}
		},
		type: 'problem'
	}
})
