import {Array, Function, HashSet, Option, Record, Schema, String, Struct, pipe} from 'effect'

import {noneYetOf} from '@deslop/components/format'

import {Rule, TagEntry} from '#notes/contract.ts'

// A tag's page that has nothing to show, as the web titles it.
export const NO_RULES = noneYetOf('rules')
// Past this many notes a tag splits in two, neither half with fewer than the other.
export const SPLIT_ABOVE = 60
export const HALF_OF_A_SPLIT = 5

export class TagRow extends TagEntry.extend<TagRow>('stash/TagRow')({
	newest: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis),
	writtenAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis)
}) {
	// The tag as the organizer weighs it, without when it was last written.
	static entry(row: TagRow) {
		return TagEntry.make(Struct.pick(row, Struct.keys(TagEntry.fields)))
	}
}

// The rules citing only the notes that still exist, in their order; a rule left citing none is dropped.
export function citingLive(rules: readonly Rule[], live: HashSet.HashSet<string>) {
	return Array.filterMap(rules, rule =>
		Rule.citing(
			rule,
			Array.filter(rule.notes, id => HashSet.has(live, id))
		)
	)
}

// A page as an agent reads it: its rules by heading, each citing the notes it came from.
export function pageMarkdown(
	page: {readonly definition: Option.Option<string>; readonly rules: readonly Rule[]; readonly tag: string},
	titles: Record.ReadonlyRecord<string, string>
) {
	return Array.join(
		[
			`# ${page.tag}`,
			...Option.toArray(page.definition),
			...pipe(
				Array.groupBy(page.rules, Struct.get('heading')),
				Record.toEntries,
				Array.map(entry =>
					Array.join(
						[
							`## ${entry[0]}`,
							...Array.map(
								entry[1],
								rule =>
									`- ${rule.rule} (${pipe(
										rule.notes,
										Array.map(
											id => `${pipe(titles, Record.get(id), Option.getOrElse(Function.constant('a note')))} [${id}]`
										),
										Array.join('; ')
									)})`
							)
						],
						'\n'
					)
				)
			),
			...Array.match(page.rules, {onEmpty: () => [`${NO_RULES}.`], onNonEmpty: () => []})
		],
		'\n\n'
	)
}

// A tag as the organizer writes it: lowercase, without a leading #, words joined by hyphens, and c++ or c# keeping its marks.
export function tagLabel(tag: string) {
	return pipe(
		tag,
		String.toLowerCase,
		String.normalize('NFC'),
		String.trim,
		String.replace(/^#+/u, ''),
		String.replaceAll(/\s+/gu, '-')
	)
}

// A tag's name as the AI may spell it, made a tag: lowercase words joined by hyphens.
export function tagSpelling(name: string) {
	return pipe(
		name,
		String.toLowerCase,
		String.trim,
		String.replaceAll(/[^\p{L}\p{N}]+/gu, '-'),
		String.replaceAll(/^-|-$/gu, '')
	)
}
