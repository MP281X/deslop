import {Array, Boolean, Cause, DateTime, Function, Match, Option, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'

import {deleteItem} from '@deslop/components/components'
import type {ToolbarAction} from '@deslop/components/model'
import {blockingFailure, isDeniedCause, needsSignInCause} from '@deslop/runtime/client/live-stream'
import {SAVED_VIEW, isSavedRead} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'
import {dayOf} from '@deslop/runtime/shared/format'
import {Account} from '@deslop/runtime/shared/schema'

import {StashRoute, kindOfRoute, noteOf} from '#reads'

import {Kind, NoteDetail, NoteId, NoteItem, NotesError, TagName} from './contract.ts'
import {
	CaptureAttempt,
	openTarget,
	issueOf,
	kindOf,
	kinds,
	coverPath,
	sourceLabelOf,
	subjectOf,
	tagCounts
} from './shared.ts'

import {MENU_KINDS, queueDates, sourcesOf} from '#listing/screen.ts'

const ReadAccount = AsyncResult.Schema({error: AuthError, success: Account})
type ReadFailure = typeof ReadFailure.Type
const ReadFailure = Schema.Union([
	AuthError,
	NotesError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])
const ReadNotes = AsyncResult.Schema({error: ReadFailure, success: Schema.Array(NoteItem.json)})
const ReadDetail = AsyncResult.Schema({error: ReadFailure, success: NoteDetail})
const ReadGallery = AsyncResult.Schema({error: ReadFailure, success: Schema.Array(Schema.String)})

// Keep one projection for each live queue read; typing a draft does not change its rows.
const queues = new WeakMap<
	typeof ReadNotes.Type,
	{at: number; pointKey: string; pending: boolean; notes: readonly NoteItem[]; dates: ReturnType<typeof queueDates>}
>()

// What the screen keeps of the notes: the reads, the note open and the filters on the queue, the draft and what the last action said.
export const notesFields = {
	account: ReadAccount,
	attempt: Schema.UndefinedOr(CaptureAttempt),
	composing: Schema.Boolean,
	deletion: Schema.optionalKey(
		Schema.UndefinedOr(Schema.Struct({generation: Schema.Int, id: NoteId, name: Schema.String}))
	),
	detail: ReadDetail,
	draft: Schema.String,
	gallery: ReadGallery,
	generation: Schema.UndefinedOr(Schema.Int),
	interactiveNote: Schema.optionalKey(NoteId),
	kind: Schema.UndefinedOr(Kind),
	notes: ReadNotes,
	pending: Schema.Boolean,
	problem: Schema.UndefinedOr(Schema.String),
	revision: Schema.Int,
	route: StashRoute,
	save: Schema.UndefinedOr(Schema.Struct({problem: Schema.UndefinedOr(Schema.String)})),
	savedSignOut: Schema.optionalKey(Schema.Boolean),
	search: Schema.Struct({result: ReadNotes, revision: Schema.Int, text: Schema.String}),
	selectedId: Schema.UndefinedOr(NoteId),
	tag: Schema.UndefinedOr(TagName)
}

export type NotesModel = typeof NotesModel.Type
export const NotesModel = Schema.Struct(notesFields)

export function allNotes(state: NotesModel) {
	return Option.getOrElse(AsyncResult.value(state.notes), Array.empty<NoteItem>)
}

export function searchQuery(state: NotesModel) {
	return String.trim(state.search.text)
}

export function queueRead(state: NotesModel) {
	if (String.isEmpty(searchQuery(state))) return state.notes
	return state.search.result
}

export function queueNotes(state: NotesModel) {
	return Option.getOrElse(AsyncResult.value(queueRead(state)), Array.empty<NoteItem>)
}

function visibleNotes(state: NotesModel) {
	return Array.filter(
		queueNotes(state),
		note =>
			(state.kind === undefined || kindOf(note) === state.kind) &&
			(state.tag === undefined || Array.contains(note.tags, state.tag))
	)
}

// An explicit note opens before the queue. An implicit note follows the current queue filters.
export function select(model: NotesModel): NotesModel {
	const selectedId = StashRoute.match(model.route, {
		Home: route =>
			route.search.note ?? Option.getOrUndefined(Option.map(Array.head(visibleNotes(model)), item => item.id)),
		NotFound: Function.constUndefined
	})
	if (selectedId === model.selectedId) return model
	return {
		...model,
		detail: AsyncResult.initial(),
		gallery: AsyncResult.initial(),
		revision: model.revision + 1,
		selectedId
	}
}

export function changeSearch(state: NotesModel, text: string): NotesModel {
	if (String.trim(text) === searchQuery(state)) return select({...state, search: {...state.search, text}})
	return select({...state, search: {result: AsyncResult.initial(), revision: state.search.revision + 1, text}})
}

export function searchRead(state: NotesModel, revision: number, result: typeof ReadNotes.Type) {
	if (revision !== state.search.revision) return state
	return select({...state, search: {...state.search, result}})
}

function present(state: NotesModel) {
	return pipe(AsyncResult.value(state.detail), Option.filter(NoteDetail.isAnyOf(['Present'])), Option.getOrUndefined)
}

export function selectedNote(state: NotesModel) {
	return present(state)?.item
}

function denied(result: AsyncResult.AsyncResult<unknown, unknown>) {
	return AsyncResult.isFailure(result) && isDeniedCause(result.cause)
}

export function gallerySource(state: NotesModel) {
	if (denied(state.detail)) return undefined
	return Option.getOrUndefined(selectedNote(state)?.url ?? Option.none())
}

// The reads the shell judges: the account when it holds a refusal or an outage with nothing kept, and the notes only when they were refused.
export function gatedReads(state: NotesModel) {
	return [
		...Boolean.match(Option.isSome(blockingFailure(state.account)), {onFalse: () => [], onTrue: () => [state.account]}),
		...pipe(
			blockingFailure(state.notes),
			Option.exists(isDeniedCause),
			Boolean.match({onFalse: () => [], onTrue: () => [state.notes]})
		),
		...Boolean.match(denied(state.search.result), {onFalse: () => [], onTrue: () => [state.search.result]}),
		...Boolean.match(denied(state.detail), {onFalse: () => [], onTrue: () => [state.detail]})
	]
}

// A changed revision of the same note opens new atoms; only a real reply supersedes a refusal or a kept result.
export function detailRead<A, E>(previous: AsyncResult.AsyncResult<A, E>, result: AsyncResult.AsyncResult<A, E>) {
	if (AsyncResult.isSuccess(result) || denied(result)) return result
	if (AsyncResult.isInitial(result) || denied(previous)) {
		if (!AsyncResult.isInitial(previous)) return previous
		return result
	}
	return AsyncResult.failureWithPrevious(result.cause, {previous: Option.some(previous), waiting: result.waiting})
}

export function initialNotes(route: StashRoute): NotesModel {
	return {
		account: AsyncResult.initial(),
		attempt: undefined,
		composing: false,
		detail: AsyncResult.initial(),
		draft: '',
		gallery: AsyncResult.initial(),
		generation: undefined,
		kind: kindOfRoute(route),
		notes: AsyncResult.initial(),
		pending: false,
		problem: undefined,
		revision: 0,
		route,
		save: undefined,
		search: {result: AsyncResult.initial(), revision: 0, text: ''},
		selectedId: noteOf(route),
		tag: undefined
	}
}

export function retryPaste(state: NotesModel) {
	if (state.pending) return Option.none()
	return Option.filter(Option.fromUndefinedOr(state.attempt), Schema.is(CaptureAttempt.cases.Paste))
}

export function saveDisabled(state: NotesModel) {
	return state.pending || String.isEmpty(String.trim(state.draft))
}

// What the screen draws of the notes: the queue and the note beside it, the sheet that writes one, and the toolbars.
export function notesScreen(state: NotesModel, now: DateTime.Utc) {
	const all = allNotes(state)
	const found = present(state)
	const saved = pipe(
		all,
		Array.findFirst(item => item.id === state.selectedId),
		Option.filter(() => isSavedRead(state.notes) && !denied(state.detail))
	)
	const body = Option.orElse(found?.body ?? Option.none(), () =>
		Option.map(
			found?.savedText ?? Option.none(),
			(text: string) =>
				// Use a literal Markdown paragraph, not instructions, links, or formatting from the captured words.
				// oxlint-disable effecttsgo/prefer-effect-string -- Escape each punctuation character as its literal Markdown entity.
				`## Saved text\n\n${String.replaceAll(
					text.replaceAll(
						// oxlint-disable-next-line eslint/no-control-regex -- A saved tab is text, not Markdown indentation.
						/[\x09\x20-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/gu,
						char => `&#${pipe(char, String.charCodeAt(0), Option.getOrElse(Function.constant(0)))};`
					),
					/\r?\n/gu,
					'  \n'
				)}`
			// oxlint-enable effecttsgo/prefer-effect-string
		)
	)
	const detail = pipe(
		Option.fromUndefinedOr(found?.item ?? Option.getOrUndefined(saved)),
		Option.map(note => ({
			body: Option.getOrUndefined(body),
			denied: denied(state.gallery),
			id: note.id,
			kind: kindOf(note),
			link: Option.getOrUndefined(openTarget(note)),
			loading: false,
			pictures: pipe(
				AsyncResult.value(state.gallery),
				Option.getOrElse(Array.empty<string>),
				Array.match({onEmpty: () => Array.fromNullishOr(coverPath(note)), onNonEmpty: Function.identity})
			),
			retry: Boolean.match(found === undefined, {
				onFalse: () => {
					if (AsyncResult.isFailure(state.detail)) return 'Couldn’t refresh the note'
					if (AsyncResult.isFailure(state.gallery)) return 'Pictures unavailable'
					return undefined
				},
				onTrue: Function.constant(SAVED_VIEW)
			}),
			saved: dayOf(note.createdAt, now),
			source: sourceLabelOf(note),
			status: pipe(
				Match.value(note.status),
				Match.when('failed', () => issueOf(note)),
				Match.when('organizing', () => `Reading this ${subjectOf(note)}…`),
				Match.orElse(Function.constUndefined)
			),
			statusFailed: note.status === 'failed',
			summary: note.summary,
			tags: note.tags,
			title: note.title
		})),
		Option.getOrUndefined
	)
	const queue = queueRead(state)
	const searching = !String.isEmpty(searchQuery(state))
	const pointKey = `${state.search.revision}:${state.kind ?? ''}:${state.tag ?? ''}`
	const at = DateTime.toEpochMillis(now)
	const projection = pipe(
		Option.fromUndefinedOr(queues.get(queue)),
		Option.filter(entry => entry.at === at && entry.pointKey === pointKey && entry.pending === state.pending),
		Option.getOrElse(() => {
			const shown = visibleNotes(state)
			const entry = {at, dates: queueDates(shown, now, state.pending), notes: shown, pending: state.pending, pointKey}
			queues.set(queue, entry)
			return entry
		})
	)
	const queueNotice = Boolean.match(Option.isSome(blockingFailure(queue)), {
		onFalse: () =>
			Boolean.match(
				AsyncResult.isSuccess(queue) &&
					Array.isReadonlyArrayEmpty(projection.notes) &&
					(searching || state.kind !== undefined || state.tag !== undefined),
				{onFalse: Function.constUndefined, onTrue: Function.constant('no-match')}
			),
		onTrue: Function.constant('failed')
	})
	const detailActions = Array.flatMap(Array.fromNullishOr(selectedNote(state)), selected => {
		if (denied(state.gallery)) return []
		return [
			{
				id: 'note-options',
				label: 'Note options',
				menu: [
					...Array.fromOption(Option.map(openTarget(selected), () => ({id: 'open-link', label: 'Open link'}))),
					{disabled: state.pending, id: 'regenerate', label: 'Regenerate'},
					deleteItem(`delete:${selected.id}`, state.pending)
				],
				symbol: 'ellipsis'
			},
			{disabled: state.pending, id: 'share', label: 'Share', symbol: 'square.and.arrow.up'}
		] satisfies readonly ToolbarAction[]
	})
	// The live note's own link, offered with the rest of its actions, never a saved note's placeholder.
	const detailLink = Boolean.match(denied(state.gallery), {
		onFalse: () => Option.getOrUndefined(Option.flatMap(Option.fromUndefinedOr(selectedNote(state)), openTarget)),
		onTrue: Function.constUndefined
	})
	const saveLabel = Boolean.match(Schema.is(CaptureAttempt.cases.Compose)(state.attempt), {
		onFalse: Function.constant('Save'),
		onTrue: () =>
			Boolean.match(state.pending, {onFalse: Function.constant('Retry'), onTrue: Function.constant('Saving…')})
	})
	return {
		canRetryPaste: Option.isSome(retryPaste(state)),
		composeActions: [
			{disabled: state.pending, id: 'compose-cancel', label: 'Cancel', symbol: 'xmark'},
			{disabled: saveDisabled(state), id: 'compose-save', label: saveLabel, symbol: 'checkmark'}
		] satisfies readonly ToolbarAction[],
		composing: state.composing,
		detail,
		detailActions,
		detailFailed:
			detail === undefined &&
			Option.isSome(
				Boolean.match(state.selectedId === undefined, {
					onFalse: () => blockingFailure(state.detail),
					onTrue: () => blockingFailure(queue)
				})
			),
		detailLink,
		detailLoading:
			detail === undefined &&
			Boolean.match(state.selectedId === undefined, {
				onFalse: () => AsyncResult.isInitial(state.detail),
				onTrue: () => AsyncResult.isInitial(queue)
			}),
		draft: state.draft,
		failed:
			!isSavedRead(state.notes) &&
			Option.exists(blockingFailure(state.account), cause => !isDeniedCause(cause) && !needsSignInCause(cause)),
		kind: state.kind,
		list: {dates: projection.dates, loading: AsyncResult.isInitial(queue)},
		pending: state.pending,
		// What the screen says it is doing while an action is under way: Paste reads the clipboard, then sends it.
		progress: Boolean.match(state.pending, {
			onFalse: Function.constUndefined,
			onTrue: () => {
				if (state.deletion !== undefined) return 'Deleting…'
				if (state.attempt !== undefined) return 'Saving…'
				return 'Working…'
			}
		}),
		queueActions: (signingOut: boolean) =>
			[
				{
					id: 'queue-options',
					label: 'Queue options',
					menu: [
						...Array.map(MENU_KINDS, kind => ({
							checked: state.kind === kind,
							id: `source-${kind}`,
							label: kinds[kind]
						})),
						...Boolean.match(
							state.savedSignOut === true ||
								Option.exists(AsyncResult.value(state.account), account => account.signOut),
							{
								onFalse: Array.empty,
								onTrue: () => [{disabled: state.pending || signingOut, id: 'sign-out', label: 'Sign out'}]
							}
						)
					],
					symbol: 'line.3.horizontal.decrease'
				},
				{disabled: state.pending, id: 'paste', label: 'Paste', symbol: 'doc.on.clipboard'},
				{id: 'compose', label: 'New note', symbol: 'square.and.pencil'}
			] satisfies readonly ToolbarAction[],
		// Nothing is saved yet, which the screen answers with its empty view rather than a line in the list.
		queueEmpty:
			queueNotice === undefined && AsyncResult.isSuccess(state.notes) && Array.isReadonlyArrayEmpty(allNotes(state)),
		queueNotice,
		report:
			state.problem ??
			Boolean.match(state.composing, {onFalse: () => state.save?.problem, onTrue: Function.constUndefined}),
		saveDisabled: saveDisabled(state),
		saveLabel,
		saveProblem: state.save?.problem,
		searchText: state.search.text,
		searching,
		sources: sourcesOf(state.kind),
		tag: state.tag,
		tags: tagCounts(allNotes(state))
	}
}
