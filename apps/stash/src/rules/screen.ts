import {
	Array,
	DateTime,
	Function,
	HashMap,
	MutableHashSet,
	Option,
	Record,
	Result,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {dayOf} from '@deslop/components/format'
import {PaneRead} from '@deslop/components/panes'
import {TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {Model} from '#home/screen.ts'
import {Lesson} from '#notes/contract.ts'
import type {NoteId, NoteItem, Page, RuleChange, TagName} from '#notes/contract.ts'
import {libraryRow} from '#notes/screen.ts'
import {inlineRuns, markdownBlocks, plainText, runsText} from '#notes/shared.ts'

// Whether the detail may say it has nothing to show: only once the notes are read. Until then it waits on them, or shows the read failure.
export const absenceConfirmed = PaneRead.is('Ready')

function lineOf(rule: {readonly heading: string; readonly rule: string}) {
	return {
		key: `${rule.heading.length}:${rule.heading}:${rule.rule}`,
		lesson: Lesson.of(rule),
		rule: rule.rule,
		title: rule.heading
	}
}

// A tag's rules for its detail: those a page revision added over the range, those it rewrote, then the rest of its page, newest change first. Each rule keeps the notes it cites that Stash still has, and the detail ends with the tag's notes, newest first.
export function ruleSections(
	page: Option.Option<Page>,
	changes: readonly (typeof RuleChange.json.Type)[],
	notes: readonly NoteItem[],
	tag: TagName,
	range: TimeFrame,
	state: {readonly excerpts: Model['excerpts']; readonly expanded: Model['expanded']; readonly now: DateTime.Utc}
) {
	const since = DateTime.subtractDuration(state.now, TIME_FRAME_DURATIONS[range])
	const rules = Option.match(page, {onNone: Array.empty<Page['rules'][number]>, onSome: found => found.rules})
	const byId = Record.fromIterableBy(notes, Struct.get('id'))
	const citations = HashMap.fromIterable(Array.map(rules, rule => Tuple.make(Lesson.of(rule), rule.notes)))
	// The feed is newest first. Only the latest change to a lesson still on this page can label it.
	const marked = MutableHashSet.empty<Lesson>()
	const recent = Array.filter(changes, change => {
		if (change.tag !== tag || DateTime.isLessThan(change.createdAt, since)) return false
		const lesson = Lesson.of(change)
		if (!HashMap.has(citations, lesson) || MutableHashSet.has(marked, lesson)) return false
		MutableHashSet.add(marked, lesson)
		return true
	})
	function cited(line: ReturnType<typeof lineOf>) {
		return {
			...line,
			cited: pipe(
				HashMap.get(citations, line.lesson),
				Option.getOrElse(Array.empty<NoteItem['id']>),
				Array.filterMap(id => pipe(byId, Record.get(id), Result.fromOption(Function.constVoid))),
				Array.map(note => {
					const key = `${line.key}:${note.id}`
					return {
						expanded: Record.has(state.expanded, key),
						key,
						note: libraryRow(note, state.now),
						tag,
						text: state.excerpts[note.id] ?? 'Loading…'
					}
				})
			)
		}
	}

	return {
		added: pipe(
			recent,
			Array.filter(change => change.kind === 'added'),
			Array.map(Function.flow(lineOf, cited))
		),
		changed: pipe(
			recent,
			Array.filter(change => change.kind === 'changed'),
			Array.map(Function.flow(lineOf, cited))
		),
		notes: pipe(
			notes,
			Array.filter(note => Array.contains(note.tags, tag)),
			Array.map(note => libraryRow(note, state.now))
		),
		rest: pipe(
			rules,
			Array.map(lineOf),
			Array.filter(line => !MutableHashSet.has(marked, line.lesson)),
			Array.map(cited)
		),
		updated: pipe(
			page,
			Option.flatMap(Struct.get('updatedAt')),
			Option.map(at => {
				const zone = DateTime.zoneMakeLocal()
				const day = dayOf(DateTime.setZone(at, zone), state.now)
				return day === dayOf(DateTime.setZone(state.now, zone), state.now) ? 'Updated today' : `Updated ${day}`
			})
		)
	}
}

// Read the same prose as the article, skipping headings, image-only blocks and Markdown syntax.
export function excerpt(body: string, id: NoteId) {
	const owner = {id, picture: Option.none<string>()}
	return pipe(
		markdownBlocks(String.slice(body, 0, 4096), {owner}),
		Array.filter(block => block.kind !== 'heading' && block.kind !== 'rule'),
		Array.flatMap(block => (Array.isReadonlyArrayNonEmpty(block.items) ? block.items : [block.text])),
		Array.map(line => plainText(runsText(inlineRuns(line, owner)))),
		Array.findFirst(String.isNonEmpty),
		Option.match({
			onNone: Function.constant('No excerpt available'),
			onSome: line => (line.length <= 240 ? line : `${String.trimEnd(String.slice(line, 0, 240))}…`)
		})
	)
}
