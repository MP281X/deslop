import {Array, Option, Record, pipe} from 'effect'
import type {DateTime} from 'effect'

import {countOf} from '@deslop/runtime/shared/format'

import {noteRow} from '#home/screen.ts'
import type {NoteItem, Page, TagName} from '#notes/contract.ts'

// A tag's page as its screen shows it: the rules under their headings, each with how many notes it cites, then the tag's notes, newest first.
export function tagPage(page: Option.Option<Page>, notes: readonly NoteItem[], tag: TagName, now: DateTime.Utc) {
	const tagged = Array.filter(notes, note => Array.contains(note.tags, tag))
	return {
		headings: pipe(
			Option.match(page, {onNone: Array.empty<Page['rules'][number]>, onSome: found => found.rules}),
			Array.groupBy(rule => rule.heading),
			Record.toEntries,
			Array.map(entry => ({
				heading: entry[0],
				rules: Array.map(entry[1], rule => ({cited: rule.notes.length, rule: rule.rule}))
			}))
		),
		notes: Array.map(tagged, note => noteRow(note, now)),
		tag,
		title: `${tag} · ${countOf(tagged.length)} notes`,
		written: Option.isSome(page)
	}
}

export type TagPage = ReturnType<typeof tagPage>
