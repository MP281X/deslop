import {Array, HashSet, Option, Record, Result, Schema, String, Struct, pipe} from 'effect'

import {plainText} from '#notes/content.ts'
import {Organization, TagSymbol, tagSymbolOf} from '#notes/contract.ts'
import type {NoteId, TagName} from '#notes/contract.ts'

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
	return pipe(
		tag,
		String.toLowerCase,
		String.normalize('NFC'),
		String.replaceAll(/[^\p{L}\p{M}\p{N}+#]/gu, ''),
		String.replace(/^(?<singular>[a-z]{2,}[a-rt-z])s$/u, '$<singular>')
	)
}

export type ProviderOrganization = typeof ProviderOrganization.Type
export const ProviderOrganization = Schema.Struct({
	...Organization.fields,
	definitions: Schema.Array(
		Schema.Struct({definition: Schema.String, symbol: Schema.OptionFromUndefinedOr(Schema.String), tag: Schema.String})
	),
	lessons: Schema.Array(Schema.Struct({heading: Schema.String, rule: Schema.String})),
	tags: Schema.Array(Schema.String).check(Schema.isMinLength(1), Schema.isMaxLength(3))
})

// The symbol a new tag wears: the one the organizer chose when it is one the app draws, else a stable mark for its name.
function symbolOf(item: {readonly symbol: Option.Option<string>; readonly tag: string}) {
	const chosen = Option.getOrUndefined(item.symbol)
	if (chosen !== undefined && Schema.is(TagSymbol)(chosen)) return chosen
	return tagSymbolOf(item.tag)
}

export function normalizeOrganization(found: ProviderOrganization) {
	return Schema.decodeEffect(Organization)({
		...found,
		definitions: pipe(
			found.definitions,
			Array.map(item => {
				const tag = label(item.tag)
				return {definition: plainText(item.definition), symbol: symbolOf({symbol: item.symbol, tag}), tag}
			}),
			Array.filter(item => String.isNonEmpty(tagKey(item.tag)))
		),
		lessons: Array.take(found.lessons, 6),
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
		Array.reverse(Array.map(organization.definitions, item => [spelled(byKey, item.tag), Option.some(item)] as const))
	)
	return {
		organization: Struct.omit(organization, ['definitions', 'tags']),
		tags: Array.map(Array.dedupe(Array.map(organization.tags, tag => spelled(byKey, tag))), name => {
			const found = Option.flatten(Record.get(definitions, name))
			return {
				definition: Option.map(found, item => item.definition),
				name,
				symbol: Option.map(found, item => item.symbol)
			}
		})
	}
}

// The rules a page answer gave, each citing only the notes the page knows, in their order; a rule left citing none is dropped.
export function cited<R extends {readonly notes: readonly string[]}>(rules: readonly R[], ids: readonly NoteId[]) {
	return Array.filterMap(rules, rule => {
		const named = HashSet.fromIterable(rule.notes)
		return pipe(
			ids,
			Array.filter(id => HashSet.has(named, id)),
			Array.match({onEmpty: () => Result.failVoid, onNonEmpty: notes => Result.succeed({...rule, notes})})
		)
	})
}
