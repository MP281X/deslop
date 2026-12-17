import {Array, Cause, Equal, Function, Option, Record, Result, Schema, String, Struct, pipe} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import type {Component} from 'effect/ui'

import {inZone} from '@deslop/components/format'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {isDropped} from '@deslop/runtime/client/live-stream'
import {isSavedRead} from '@deslop/runtime/client/snapshot'

import {
	Action,
	StashRoute,
	articleOf,
	navigation,
	parentOf,
	queryParam,
	sourceTag,
	newestTag,
	tagOf,
	rangeOf
} from '#reads'

import {
	Message,
	paneOf,
	settle,
	shownNotes,
	tagMatches,
	tagOfRowId,
	valueOf,
	viewOf,
	withoutRemoved
} from '#home/screen.ts'
import type {Model} from '#home/screen.ts'
import {savedMatches} from '#home/shared.ts'
import {NoteId} from '#notes/contract.ts'
import type {NoteItem, TagName} from '#notes/contract.ts'
import {libraryRow} from '#notes/screen.ts'
import {rulesCiting} from '#rules/shared.ts'

export function selected(id: string): Option.Option<Message> {
	if (String.startsWith(id, 'save:')) {
		return Option.map(Schema.decodeOption(NoteId)(String.slice(id, 5)), found => Message.OpenArticle({id: found}))
	}
	return Option.map(tagOfRowId(id), tag => Message.Open({tag}))
}
// What a finished search found, none while nothing is searched or the search still runs, so the detail keeps its save until the matches land.
function searchFound(model: Model) {
	const query = String.trim(model.search.text)
	if (String.isEmpty(query)) return Option.none<readonly NoteItem[]>()
	if (isSavedRead(model.notes)) return Option.some(savedMatches(shownNotes(model), query))
	return AsyncResult.value(withoutRemoved(model.search.result, model.waiting))
}

// The save the detail shows: the one chosen, else on the home's saves the newest ready one, the list's first row that opens, so the open Duo's second screen is the row the list selects. Over the tags, the detail opens on a tag. A search narrows both to what it found: no match leaves the detail empty, as the list is.
export function shownArticle(model: Model) {
	const matches = searchFound(model)
	return pipe(
		articleOf(model.route),
		Option.filter(id =>
			Option.match(matches, {onNone: Function.constTrue, onSome: Array.some(note => note.id === id)})
		),
		Option.orElse(() =>
			StashRoute.isAnyOf(['Home'])(model.route) && viewOf(model.route) === 'saves'
				? pipe(
						Option.getOrElse(matches, () => shownNotes(model)),
						Array.findFirst(note => note.status === 'ready'),
						Option.map(Struct.get('id'))
					)
				: Option.none<NoteId>()
		)
	)
}

// The tags of the save the detail shows, whose pages say which rules it added.
export function shownArticleTags(model: Model) {
	return pipe(
		shownArticle(model),
		Option.flatMap(id => Array.findFirst(shownNotes(model), note => note.id === id)),
		Option.map(Struct.get('tags'))
	)
}

// An opened save shows its summary at once and its body in place when it lands; the summary is all there is only when the body will not come.
export function reading(model: Model, now: DateTime.Utc) {
	const id = shownArticle(model)
	const item = Array.findFirst(shownNotes(model), note => Option.contains(id, note.id))
	const read = paneOf(model.notes)
	const body = AsyncResult.value(model.article)
	const offline =
		isSavedRead(model.notes) ||
		isSavedRead(model.article) ||
		(AsyncResult.isFailure(model.article) && isDropped(Cause.squash(model.article.cause)))
	// A save the search leaves out empties the detail, as it does the list; one the notes lack is gone, a quiet state each platform words.
	const missing =
		PaneRead.is('Ready')(read) &&
		Option.exists(articleOf(model.route), open => !Array.some(valueOf(model.notes), note => note.id === open))
	const loaded = Option.match(item, {
		onNone: Function.constant(read),
		onSome: () => (offline || AsyncResult.isInitial(model.article) ? READY : paneOf(model.article))
	})
	return {
		article: Option.map(item, note => {
			const content = note.status === 'ready' ? Option.getOrElse(body, Function.constant('')) : ''
			const row = libraryRow(note, now)
			const summary = String.trim(row.description)
			return {
				body: summary === String.trim(content) ? '' : content,
				duplicate: note.status === 'ready' && Option.contains(model.duplicate, note.id),
				note: {...row, description: summary === String.trim(row.title) ? '' : row.description},
				// The rules this save added on its tags' pages, each in its place there.
				rules: rulesCiting(
					Array.filterMap(note.tags, tag =>
						pipe(model.rulePages, Record.get(tag), Result.fromOption(Function.constVoid))
					),
					note.id
				),
				saved: `${row.day} · ${inZone(note.createdAt, 'minute')}`,
				summaryOnly: note.status === 'ready' && offline && Option.isNone(body),
				// Its tags, each opening its rules and sources, which land with the body.
				tags: note.status === 'ready' && !offline && Option.isNone(body) ? [] : note.tags
			}
		}),
		articleMissing: missing,
		articleOpen: Option.isSome(articleOf(model.route)),
		articleRead: loaded
	}
}
export const isDetail = StashRoute.isAnyOf(['Tag', 'Article'])

// Until the feed first answers, the detail has no tag of its own yet: it waits, rather than open on the newest note's tag and leave it when the feed lands.
function feedPending(model: Model) {
	return Option.isNone(tagOf(model.route)) && AsyncResult.isInitial(model.feed) && !isSavedRead(model.notes)
}

// The detail's read: the notes', still loading while the feed it opens on is pending, unless the notes already failed.
export function shownRead(model: Model) {
	const notes = paneOf(model.notes)
	return feedPending(model) && !PaneRead.is('Failed')(notes) ? LOADING : notes
}

// The tag whose page the detail pane shows: the one chosen, else with no save to show the one the feed changed last, so the open Duo's second screen is never empty unless a search found nothing.
export function shownTag(model: Model) {
	const parent = sourceTag(model.route)
	if (Option.isSome(parent)) return parent
	if (Option.isSome(shownArticle(model)) || feedPending(model)) return Option.none<TagName>()
	return Option.orElse(tagOf(model.route), () =>
		Option.match(searchFound(model), {
			onNone: () => newestTag(valueOf(model.feed), shownNotes(model)),
			// A search opens on what it found: the first tag it names, else its first match's tag, none when nothing matched.
			onSome: found =>
				Option.orElse(Array.head<TagName>(tagMatches(valueOf(model.notes), String.trim(model.search.text))), () =>
					Array.findFirst(found, note => Array.head(note.tags))
				)
		})
	)
}

// A different tag's page starts unread.
export function showing(model: Model, next: Model) {
	const changed = Equal.equals(shownArticle(next), shownArticle(model))
		? next
		: {...next, article: AsyncResult.initial(), rulePages: {}}
	if (Equal.equals(shownTag(next), shownTag(model))) return changed
	return {...changed, excerpts: {}, expanded: {}, page: AsyncResult.initial()} satisfies Model
}

export function articleSearch(model: Model) {
	// Search spans every tag. Only a sibling opened from the tag's list inherits that tag.
	const tag = String.isEmpty(String.trim(model.search.text))
		? Option.orElse(sourceTag(model.route), () => shownTag(model))
		: Option.none<TagName>()
	return {q: queryParam(model.search.text), range: Option.some(rangeOf(model.route)), tag}
}

export function openArticle($: Component.Step<Model, Message, never>, id: NoteId, tag = articleSearch($.model).tag) {
	if (Option.contains(articleOf($.model.route), id)) return $.model
	const route = StashRoute.Article({
		params: {id},
		search: {q: queryParam($.model.search.text), range: Option.some(rangeOf($.model.route)), tag}
	})
	return $.run(navigation.issue('select', $.model.route, route))
}

export function back($: Component.Step<Model, Message, never>) {
	return $.run(navigation.issue('back', $.model.route, parentOf($.model.route)))
}

export function settled($: Component.Step<Model, Message, never>, input: Extract<Message, {_tag: 'Settled'}>) {
	const next = $.set(settle($.model, input.action, input.problem))
	if (!Action.isAnyOf(['Capture'])(input.action) || !Option.contains($.model.capturing, input.action.id)) {
		return next
	}
	const done = next.evolve({capturing: Option.none()})
	if (Option.contains(input.saved, input.action.id)) return done
	return Option.match(input.saved, {
		onNone: () => done,
		onSome: id => openArticle(done.evolve({duplicate: input.saved}), id)
	})
}

// The label over a save's summary when only the summary was kept for offline reading.
export const OFFLINE_SUMMARY = 'Offline · Summary'
