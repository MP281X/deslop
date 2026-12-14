import {Array, HashSet, Option, Predicate, Record, Schema, String, Struct, Tuple, pipe} from 'effect'

import {NamedTag, Organization, Rule, TagSymbol, tagSymbolOf} from '#notes/contract.ts'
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
	if (Predicate.isNotUndefined(chosen) && Schema.is(TagSymbol)(chosen)) return chosen
	return tagSymbolOf(item.tag)
}

export function normalizeOrganization(found: ProviderOrganization) {
	return Schema.decodeEffect(Organization)({
		definitions: pipe(
			found.definitions,
			Array.map(item => {
				const tag = tagLabel(item.tag)
				return {definition: plainText(item.definition), symbol: symbolOf({symbol: item.symbol, tag}), tag}
			}),
			Array.filter(item => String.isNonEmpty(tagKey(item.tag)))
		),
		lessons: Array.take(found.lessons, 6),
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
	// Read from the last, so the first definition of a tag is the one kept.
	const definitions = Record.fromEntries(
		Array.reverse(Array.map(organization.definitions, item => Tuple.make(spelled(byKey, item.tag), Option.some(item))))
	)
	return {
		organization: Struct.omit(organization, ['definitions', 'tags']),
		tags: Array.map(Array.dedupe(Array.map(organization.tags, tag => spelled(byKey, tag))), name => {
			const found = Option.flatten(Record.get(definitions, name))
			return NamedTag.make({
				definition: Option.map(found, Struct.get('definition')),
				name,
				symbol: Option.map(found, Struct.get('symbol'))
			})
		})
	}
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
