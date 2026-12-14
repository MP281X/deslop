import {Array, DateTime, Equal, Function, HashMap, HashSet, Option, Record, Result, Struct, Tuple, pipe} from 'effect'

import {PaneRead} from '@deslop/components/panes'
import {TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {noteRow} from '#home/screen.ts'
import {Lesson} from '#notes/contract.ts'
import type {NoteItem, Page, RuleChange, TagName} from '#notes/contract.ts'

// Whether the detail may say it has nothing to show: only once the notes are read. Until then it waits on them, or offers their failure and Retry.
export const absenceConfirmed = PaneRead.is('Ready')

function lineOf(rule: {readonly heading: string; readonly rule: string}) {
	return {key: `${rule.heading}:${rule.rule}`, lesson: Lesson.of(rule), rule: rule.rule, title: rule.heading}
}

function distinct(changes: readonly (typeof RuleChange.json.Type)[]) {
	return pipe(
		changes,
		Array.map(lineOf),
		Array.dedupeWith((first, second) => Equal.equals(first.lesson, second.lesson))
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
	const marked = HashSet.fromIterable(Array.map(recent, change => Lesson.of(change)))
	const rules = Option.match(page, {onNone: Array.empty<Page['rules'][number]>, onSome: found => found.rules})
	const byId = Record.fromIterableBy(notes, Struct.get('id'))
	const citations = HashMap.fromIterable(Array.map(rules, rule => Tuple.make(Lesson.of(rule), rule.notes)))
	function cited(line: ReturnType<typeof lineOf>) {
		return {
			...line,
			cited: pipe(
				HashMap.get(citations, line.lesson),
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
			Array.filter(line => !HashSet.has(marked, line.lesson)),
			Array.map(cited)
		)
	}
}
