import {Array, Option, Record, Schema, String, Struct, pipe} from 'effect'

import {plainText} from '#notes/content.ts'
import {Organization} from '#notes/contract.ts'
import type {TagName} from '#notes/contract.ts'

function label(tag: string) {
	return pipe(
		tag,
		String.toLowerCase,
		String.normalize('NFC'),
		plainText,
		String.replace(/^#+/u, ''),
		String.replaceAll(' ', '-')
	)
}

// Keep Unicode words distinct. Strip an English-looking plural only from a plain ASCII word.
function tagKey(tag: string) {
	const key = pipe(tag, String.toLowerCase, String.normalize('NFC'), String.replaceAll(/[^\p{L}\p{M}\p{N}+#]/gu, ''))
	return String.replace(/^([a-z]{2,}[a-rt-z])s$/u, '$1')(key)
}

export type ProviderOrganization = typeof ProviderOrganization.Type
export const ProviderOrganization = Schema.Struct({
	...Organization.fields,
	definitions: Schema.Array(Schema.Struct({definition: Schema.String, tag: Schema.String})),
	tags: Schema.Array(Schema.String).check(Schema.isMinLength(1), Schema.isMaxLength(3))
})

export function normalizeOrganization(found: ProviderOrganization) {
	return Schema.decodeEffect(Organization)({
		...found,
		definitions: pipe(
			found.definitions,
			Array.map(item => ({definition: plainText(item.definition), tag: label(item.tag)})),
			Array.filter(item => String.isNonEmpty(tagKey(item.tag)))
		),
		tags: pipe(
			found.tags,
			Array.map(label),
			Array.filter(tag => String.isNonEmpty(tagKey(tag))),
			Array.dedupeWith((left, right) => tagKey(left) === tagKey(right))
		)
	})
}

// A tag as the tags in use spell it, when one shares its key.
function spelled(byKey: Record.ReadonlyRecord<string, Array.NonEmptyArray<TagName>>, tag: TagName) {
	return pipe(byKey, Record.get(tagKey(tag)), Option.match({onNone: () => tag, onSome: Array.headNonEmpty}))
}

// The organization's tags as the tags in use spell them, each with the first definition the AI gave it.
export function reconcileOrganization(organization: Organization, inUse: readonly TagName[]) {
	const byKey = pipe(
		inUse,
		Array.filter(tag => String.isNonEmpty(tagKey(tag))),
		Array.groupBy(tag => tagKey(tag))
	)
	// Read from the last, so the first definition of a tag is the one kept.
	const definitions = Record.fromEntries(
		Array.reverse(
			Array.map(organization.definitions, item => [spelled(byKey, item.tag), Option.some(item.definition)] as const)
		)
	)
	return {
		organization: Struct.omit(organization, ['definitions', 'tags']),
		tags: Array.map(Array.dedupe(Array.map(organization.tags, tag => spelled(byKey, tag))), name => ({
			definition: Option.flatten(Record.get(definitions, name)),
			name
		}))
	}
}
