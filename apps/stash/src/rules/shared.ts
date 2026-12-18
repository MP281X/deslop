import {Array, Function, HashSet, Option, Record, String, Struct, pipe} from 'effect'

import {noneYetOf} from '@deslop/components/format'

import {Rule} from '#notes/contract.ts'

// A tag's page that has nothing to show, as the web titles it.
export const NO_RULES = noneYetOf('rules')
// Past this many notes a tag splits in two; under the other it folds into its nearest, once it had time to grow.
export const SPLIT_ABOVE = 60
export const FOLD_UNDER = 5
export const FOLD_GRACE_DAYS = 14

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
