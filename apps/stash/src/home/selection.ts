import {Array, DateTime, Equal, Option, Order, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {READY} from '@deslop/components/panes'
import type {PaneRead} from '@deslop/components/panes'
import {isSavedRead} from '@deslop/runtime/client/snapshot'

import {StashRoute, articleOf, tagOf} from '#reads'

import {Message, noteRow, paneOf, tagOfRowId, valueOf} from './screen.ts'
import type {Model} from './screen.ts'

import {NoteId} from '#notes/contract.ts'
import type {TagName} from '#notes/contract.ts'

export function selected(id: string): Option.Option<Message> {
	if (String.startsWith(id, 'save:')) {
		return Option.map(Schema.decodeOption(NoteId)(String.slice(id, 5)), found => Message.OpenArticle({id: found}))
	}
	return Option.map(tagOfRowId(id), tag => Message.Open({tag}))
}
export function reading(model: Model, now: DateTime.Utc) {
	const id = articleOf(model.route)
	const item = Array.findFirst(valueOf(model.notes), note => Option.contains(id, note.id))
	const read = paneOf(model.notes)
	const loaded = Option.match(item, {
		onNone: () =>
			read.loading || Option.isSome(read.problem) ? read : {...READY, problem: Option.some('Save unavailable')},
		onSome: () => (isSavedRead(model.notes) ? READY : paneOf(model.article))
	})
	return {
		article: Option.map(item, note => ({
			body: Option.getOrElse(AsyncResult.value(model.article), () => note.summary),
			note: noteRow(note, now),
			tags: note.tags
		})),
		articleOpen: Option.isSome(id),
		articleRead: loaded
	}
}
export const isDetail = StashRoute.isAnyOf(['Tag', 'Article'])

export const LOADING: PaneRead = {...READY, loading: true}

// Until the feed first answers, the detail has no tag of its own yet: it waits, rather than open on the newest note's tag and leave it when the feed lands.
export function feedPending(model: Model) {
	return Option.isNone(tagOf(model.route)) && AsyncResult.isInitial(model.feed) && !isSavedRead(model.notes)
}

// The tag whose page the detail pane shows: the one chosen, else the one the feed changed last, else the newest note's, so the open Duo's second screen is never empty.
export function shownTag(model: Model) {
	if (Option.isSome(articleOf(model.route)) || feedPending(model)) return Option.none<TagName>()
	return Option.orElse(tagOf(model.route), () =>
		Array.match(valueOf(model.feed), {
			onEmpty: () =>
				pipe(
					valueOf(model.notes),
					Array.findFirst(note => Array.isReadonlyArrayNonEmpty(note.tags)),
					Option.flatMap(note => Array.head(note.tags))
				),
			onNonEmpty: changes =>
				Option.some(
					Array.max(
						changes,
						Order.mapInput(DateTime.Order, change => change.createdAt)
					).tag
				)
		})
	)
}

// A different tag's page starts unread.
export function showing(model: Model, next: Model) {
	if (!Equal.equals(articleOf(next.route), articleOf(model.route))) {
		return {...next, article: AsyncResult.initial(), page: AsyncResult.initial()} satisfies Model
	}
	if (Equal.equals(shownTag(next), shownTag(model))) return next
	return {...next, page: AsyncResult.initial()} satisfies Model
}
