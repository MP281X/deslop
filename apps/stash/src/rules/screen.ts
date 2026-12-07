import {Array, Function, Option, Record, Result, pipe} from 'effect'
import type {DateTime} from 'effect'

import {countFormat} from '@deslop/runtime/shared/format'

import {noteRow} from '#home/screen.ts'
import type {NoteItem, Page, TagName} from '#notes/contract.ts'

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
