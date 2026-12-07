import {Array, DateTime, Function, HashSet, Option, Record, Result, pipe} from 'effect'

import {countFormat} from '@deslop/runtime/shared/format'
import {TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {noteRow} from '#home/screen.ts'
import type {NoteItem, Page, RuleChange, TagName} from '#notes/contract.ts'

// A tag's page as its screen shows it: the rules under their headings, then the tag's notes, newest first. Each rule keeps the cited notes Stash still has, in the order it cites them, and the post a single citation opens; several are listed under the rule once its citation is tapped.
export function tagPage(
	page: Option.Option<Page>,
	notes: readonly NoteItem[],
	tag: TagName,
	now: DateTime.Utc,
	citing: Option.Option<string>,
	focus: Option.Option<{readonly heading: string; readonly rule: string}>
) {
	const tagged = Array.filter(notes, note => Array.contains(note.tags, tag))
	const byId = Record.fromIterableBy(notes, note => note.id)
	const counted = `${countFormat.format(tagged.length)} notes`
	return {
		counted,
		headings: pipe(
			Option.match(page, {onNone: Array.empty<Page['rules'][number]>, onSome: found => found.rules}),
			Array.groupBy(rule => rule.heading),
			Record.toEntries,
			Array.map(entry => ({
				heading: entry[0],
				rules: Array.map(entry[1], (rule, index) => {
					const key = `${entry[0]}:${index}`
					const cited = pipe(
						rule.notes,
						Array.filterMap(id => pipe(byId, Record.get(id), Result.fromOption(Function.constVoid))),
						Array.map(note => noteRow(note, now))
					)
					return {
						cited,
						// The rule a row of the feed opened the page at.
						focused: Option.exists(focus, found => found.heading === entry[0] && found.rule === rule.rule),
						key,
						open: Option.contains(citing, key),
						post: pipe(
							Array.head(cited),
							Option.filter(() => cited.length === 1),
							Option.flatMap(row => Option.all({id: Option.some(row.id), link: row.link}))
						),
						rule: rule.rule
					}
				})
			}))
		),
		notes: Array.map(tagged, note => noteRow(note, now)),
		tag,
		title: `${tag} · ${counted}`,
		written: Option.isSome(page)
	}
}

export type TagPage = ReturnType<typeof tagPage>

function lineOf(rule: {readonly heading: string; readonly rule: string}) {
	return {key: `${rule.heading}:${rule.rule}`, rule: rule.rule, title: rule.heading}
}

function distinct(changes: readonly (typeof RuleChange.json.Type)[]) {
	return pipe(
		changes,
		Array.map(lineOf),
		Array.dedupeWith((first, second) => first.key === second.key)
	)
}

// A tag's rules for its detail: those a page revision added over the range, those it rewrote, then the rest of its page, newest change first. Each rule keeps the notes it cites that Stash still has, and the detail ends with the tag's notes, newest first.
export function ruleSections(
	page: Option.Option<Page>,
	changes: readonly (typeof RuleChange.json.Type)[],
	notes: readonly NoteItem[],
	tag: TagName,
	range: TimeFrame,
	now: DateTime.Utc
) {
	const since = DateTime.subtractDuration(now, TIME_FRAME_DURATIONS[range])
	const recent = Array.filter(
		changes,
		change =>
			change.tag === tag && change.kind !== 'removed' && DateTime.isGreaterThanOrEqualTo(change.createdAt, since)
	)
	const marked = HashSet.fromIterable(Array.map(recent, change => lineOf(change).key))
	const rules = Option.match(page, {onNone: Array.empty<Page['rules'][number]>, onSome: found => found.rules})
	const byId = Record.fromIterableBy(notes, note => note.id)
	const citations = Record.fromIterableWith(rules, rule => [lineOf(rule).key, rule.notes] as const)
	function cited(line: ReturnType<typeof lineOf>) {
		return {
			...line,
			cited: pipe(
				Record.get(citations, line.key),
				Option.getOrElse(Array.empty<NoteItem['id']>),
				Array.filterMap(id => pipe(byId, Record.get(id), Result.fromOption(Function.constVoid))),
				Array.map(note => noteRow(note, now))
			)
		}
	}
	return {
		added: Array.map(distinct(Array.filter(recent, change => change.kind === 'added')), cited),
		changed: Array.map(distinct(Array.filter(recent, change => change.kind === 'changed')), cited),
		notes: pipe(
			notes,
			Array.filter(note => Array.contains(note.tags, tag)),
			Array.map(note => noteRow(note, now))
		),
		rest: pipe(
			rules,
			Array.map(lineOf),
			Array.filter(line => !HashSet.has(marked, line.key)),
			Array.map(cited)
		)
	}
}
