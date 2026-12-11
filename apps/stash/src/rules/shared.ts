import {Array, Function, HashSet, Option, Record, String, pipe} from 'effect'

import type {Rule, RuleChangeKind} from '#notes/contract.ts'

const KINDS = {added: 'added', changed: 'changed', removed: 'removed'} as const satisfies Record<string, RuleChangeKind>

// Past this many notes a tag splits in two; under the other it folds into its nearest, once it had time to grow.
export const SPLIT_ABOVE = 60
export const FOLD_UNDER = 5
export const FOLD_GRACE_DAYS = 14

// What a new revision of a page did to its rules: a rule whose words are new was added, one gone was removed, and an added and a removed one under the same heading are one rule changed.
export function ruleChanges(before: readonly Rule[], after: readonly Rule[]) {
	const old = HashSet.fromIterable(Array.map(before, rule => rule.rule))
	const kept = HashSet.fromIterable(Array.map(after, rule => rule.rule))
	const added = Array.filter(after, rule => !HashSet.has(old, rule.rule))
	const removed = Array.filter(before, rule => !HashSet.has(kept, rule.rule))
	const removedHeadings = HashSet.fromIterable(Array.map(removed, rule => rule.heading))
	const changedHeadings = pipe(
		added,
		Array.map(rule => rule.heading),
		Array.filter(heading => HashSet.has(removedHeadings, heading)),
		HashSet.fromIterable
	)
	return [
		...Array.map(added, rule => ({
			heading: rule.heading,
			kind: HashSet.has(changedHeadings, rule.heading) ? KINDS.changed : KINDS.added,
			rule: rule.rule
		})),
		...pipe(
			removed,
			Array.filter(rule => !HashSet.has(changedHeadings, rule.heading)),
			Array.map(rule => ({heading: rule.heading, kind: KINDS.removed, rule: rule.rule}))
		)
	]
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
				Array.groupBy(page.rules, rule => rule.heading),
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
			...Array.match(page.rules, {onEmpty: () => ['No rules yet.'], onNonEmpty: () => []})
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
