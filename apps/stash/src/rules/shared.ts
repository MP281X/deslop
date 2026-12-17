import {Array, Function, HashSet, Number, Option, Record, Result, String, Struct, pipe} from 'effect'

import {noneYetOf} from '@deslop/components/format'

import {Lesson, Rule} from '#notes/contract.ts'
import type {NoteId, Page, RuleChangeKind} from '#notes/contract.ts'

const KINDS = {added: 'added', changed: 'changed', removed: 'removed'} as const satisfies Record<string, RuleChangeKind>

// A tag's page that has nothing to show, as the web titles it.
export const NO_RULES = noneYetOf('rules')
// The groups of a change's rules, on the web and the iPhone.
export const RULE_GROUPS = {added: 'Added', changed: 'Changed'} as const

// Past this many notes a tag splits in two; under the other it folds into its nearest, once it had time to grow.
export const SPLIT_ABOVE = 60
export const FOLD_UNDER = 5
export const FOLD_GRACE_DAYS = 14

// What a new revision of a page did to its rules: a rule whose words are new was added, one gone was removed, an added and a removed one under the same heading are one rule changed, and the same words under another heading are that rule changed. Only citations differing changes no rule.
export function ruleChanges(before: readonly Rule[], after: readonly Rule[]) {
	const old = HashSet.fromIterable(Array.map(before, Struct.get('rule')))
	const placed = HashSet.fromIterable(Array.map(before, rule => Lesson.of(rule)))
	const kept = HashSet.fromIterable(Array.map(after, Struct.get('rule')))
	const added = Array.filter(after, rule => !HashSet.has(old, rule.rule))
	const moved = Array.filter(after, rule => HashSet.has(old, rule.rule) && !HashSet.has(placed, Lesson.of(rule)))
	const removed = Array.filter(before, rule => !HashSet.has(kept, rule.rule))
	const removedHeadings = HashSet.fromIterable(Array.map(removed, Struct.get('heading')))
	const changedHeadings = pipe(
		added,
		Array.map(Struct.get('heading')),
		Array.filter(heading => HashSet.has(removedHeadings, heading)),
		HashSet.fromIterable
	)
	return [
		...Array.map(added, rule => ({
			heading: rule.heading,
			kind: HashSet.has(changedHeadings, rule.heading) ? KINDS.changed : KINDS.added,
			rule: rule.rule
		})),
		...Array.map(moved, rule => ({heading: rule.heading, kind: KINDS.changed, rule: rule.rule})),
		...pipe(
			removed,
			Array.filter(rule => !HashSet.has(changedHeadings, rule.heading)),
			Array.map(rule => ({heading: rule.heading, kind: KINDS.removed, rule: rule.rule}))
		)
	]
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

// What an opened save heads the rules it added with, on the web and the iPhone.
export const ADDED_RULES = 'Rules it added'

// The rules a note added: each rule of the pages given that cites it, with its place among its page's rules, as "2 of 14", in the pages' order.
export function rulesCiting(pages: readonly Page[], id: NoteId) {
	return Array.flatMap(pages, page =>
		Array.filterMap(page.rules, (rule, index) =>
			Array.contains(rule.notes, id)
				? Result.succeed({
						heading: rule.heading,
						key: `${page.tag}:${index}`,
						place: `${Number.increment(index)} of ${page.rules.length}`,
						rule: rule.rule,
						tag: page.tag
					})
				: Result.failVoid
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
