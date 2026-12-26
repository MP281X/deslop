import {Array, HashSet, Option, Record, Schema, String, Struct, pipe} from 'effect'

import {NamedTag, Organization, Rule} from '#notes/contract.ts'
import type {NoteId, TagName} from '#notes/contract.ts'
import {plainText} from '#notes/shared.ts'
import {tagLabel} from '#rules/shared.ts'

// Keep Unicode words distinct. Strip an English-looking plural only from a plain ASCII word.
function tagKey(tag: string) {
	return pipe(
		tag,
		String.toLowerCase,
		String.normalize('NFC'),
		String.replaceAll(/[^\p{L}\p{M}\p{N}+#]/gu, ''),
		String.replace(/^(?<singular>[a-z]{2,}[a-rt-z])s$/u, '$<singular>')
	)
}

export type ProviderOrganization = typeof ProviderOrganization.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- a provider answer: a class root makes structured output repeat the schema under $defs in every request
export const ProviderOrganization = Schema.Struct({
	// The answer comes in this order, and the rest is easier told once the note is written.
	...Struct.pick(Organization.fields, ['title', 'summary', 'note']),
	definitions: Schema.Array(Schema.Struct({definition: Schema.String, tag: Schema.String})),
	lessons: Schema.Array(Schema.Struct({heading: Schema.String, rule: Schema.String})),
	tags: Schema.Array(Schema.String).check(Schema.isMinLength(1), Schema.isMaxLength(3))
})

export function normalizeOrganization(found: ProviderOrganization) {
	return Schema.decodeEffect(Organization)({
		definitions: pipe(
			found.definitions,
			Array.map(item => ({definition: plainText(item.definition), tag: tagLabel(item.tag)})),
			Array.filter(item => String.isNonEmpty(tagKey(item.tag)))
		),
		lessons: Array.take(found.lessons, 6),
		note: String.trim(found.note),
		summary: found.summary,
		tags: pipe(
			found.tags,
			Array.map(tagLabel),
			Array.filter(tag => String.isNonEmpty(tagKey(tag))),
			Array.dedupeWith((left, right) => tagKey(left) === tagKey(right))
		),
		title: found.title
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
	return Array.map(Array.dedupe(Array.map(organization.tags, tag => spelled(byKey, tag))), name =>
		NamedTag.make({
			definition: pipe(
				organization.definitions,
				Array.findFirst(item => spelled(byKey, item.tag) === name),
				Option.map(Struct.get('definition'))
			),
			name
		})
	)
}

// The rules a page answer gave, each citing only the notes the page knows, in their order; a rule left citing none is dropped.
export function cited(
	rules: readonly {readonly heading: string; readonly notes: readonly string[]; readonly rule: string}[],
	ids: readonly NoteId[]
) {
	return Array.filterMap(rules, rule => {
		const named = HashSet.fromIterable(rule.notes)
		return Rule.citing(
			rule,
			Array.filter(ids, id => HashSet.has(named, id))
		)
	})
}
