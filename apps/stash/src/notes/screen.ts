import {MarkdownParser} from '@effect/ui/html'
import type {Markdown} from '@effect/ui/html'

import {
	Array,
	Boolean,
	Cause,
	DateTime,
	Function,
	Match,
	Option,
	Order,
	Predicate,
	Result,
	Schema,
	String,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'

import type {StackedOptions} from '@deslop/components/chart'
import {deleteItem} from '@deslop/components/components'
import type {ToolbarAction} from '@deslop/components/model'
import {colors} from '@deslop/components/styles'
import {blockingFailure, isDeniedCause, needsSignInCause} from '@deslop/runtime/client/live-stream'
import {SAVED_VIEW, isSavedRead} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'
import {countOf, dayOf} from '@deslop/runtime/shared/format'
import {Account} from '@deslop/runtime/shared/schema'

import {StashRoute, noteOf} from '#reads'

import {Kind, NoteDetail, NoteId, NoteItem, NotesError, TagName} from './contract.ts'
import {
	CaptureAttempt,
	openTarget,
	issueOf,
	kindOf,
	kinds,
	coverPath,
	rowOf,
	savedDays,
	savedOf,
	sourceLabelOf,
	subjectOf,
	tagCounts,
	webLinksOnly
} from './shared.ts'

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

function inlineText(content: readonly Markdown.Inline[]): string {
	return pipe(
		content,
		Array.map(
			Match.valueTags({
				Emphasis: node => inlineText(node.content),
				HardBreak: Function.constant('\n'),
				Image: node => node.alt,
				InlineCode: node => node.value,
				Link: node => inlineText(node.content),
				Strikethrough: node => inlineText(node.content),
				Strong: node => inlineText(node.content),
				Text: node => node.value
			})
		),
		Array.join('')
	)
}

function datedPoint(item: Markdown.ListItem) {
	const [paragraph] = item.blocks
	if (item.blocks.length !== 1 || paragraph?._tag !== 'Paragraph') return Option.none()
	// Read the first year-shaped parenthesis, not a later date in the same point or a link URL.
	return pipe(
		inlineText(paragraph.content),
		String.match(/^[^\n]+? \((\d[^\n()]*)\)/u),
		Option.flatMap(capture => Array.get(capture, 1)),
		Option.filter(year => Option.isSome(String.match(/^\d{4}$/u)(year))),
		Option.map(year => ({item, year}))
	)
}

function liftKeyPoints(blocks: readonly Markdown.Block[]) {
	return pipe(
		blocks,
		Array.findFirstIndex(block => Predicate.isTagged(block, 'Heading') && inlineText(block.content) === 'Key points'),
		Option.flatMap(index => {
			const [heading, list] = Array.drop(blocks, index)
			if (heading === undefined || !Predicate.isTagged(list, 'List')) return Option.none()
			return pipe(
				list.items,
				Array.map(datedPoint),
				Option.all,
				Option.map(points => [
					heading,
					{
						...list,
						isOrdered: true,
						items: pipe(
							points,
							Array.sort(Order.mapInput(Order.String, (point: {year: string}) => point.year)),
							Array.map(point => point.item)
						),
						startNumber: Option.some(1)
					},
					...Array.take(blocks, index),
					...Array.drop(blocks, index + 2)
				])
			)
		}),
		Option.getOrElse(() => blocks)
	)
}

export function parseBody(body: string) {
	return Result.map(
		Result.try({catch: Function.identity, try: () => MarkdownParser.parseMarkdown(webLinksOnly(body))}),
		document => ({blocks: liftKeyPoints(document.blocks)})
	)
}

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

function readerRetry(state: NotesModel) {
	if (AsyncResult.isFailure(state.detail)) return 'Couldn’t refresh the note'
	if (AsyncResult.isFailure(state.gallery)) return 'Pictures unavailable'
	return undefined
}

function readerStatus(note: NoteItem) {
	if (note.status === 'failed') return issueOf(note)
	if (note.status === 'organizing') return `Reading this ${subjectOf(note)}…`
	return undefined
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

// Use a literal Markdown paragraph, not instructions, links, or formatting from the captured words.
// oxlint-disable effecttsgo/prefer-effect-string -- Escape each punctuation character as its literal Markdown entity.
function savedTextBody(text: string) {
	const literal = text.replaceAll(
		// oxlint-disable-next-line eslint/no-control-regex -- A saved tab is text, not Markdown indentation.
		/[\x09\x20-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/gu,
		char => `&#${pipe(char, String.charCodeAt(0), Option.getOrElse(Function.constant(0)))};`
	)
	return `## Saved text\n\n${String.replaceAll(/\r?\n/gu, '  \n')(literal)}`
}

// oxlint-enable effecttsgo/prefer-effect-string

function readerPictures(note: NoteItem, gallery: readonly string[]) {
	// Once the source answers, all slides come from the same gallery revision.
	if (Array.isReadonlyArrayNonEmpty(gallery)) return gallery
	const cover = coverPath(note)
	if (cover === undefined) return []
	return [cover]
}

function reader(state: NotesModel, now: DateTime.Utc) {
	const notes = allNotes(state)
	const found = present(state)
	const saved = pipe(
		notes,
		Array.findFirst(item => item.id === state.selectedId),
		Option.filter(() => isSavedRead(state.notes) && !denied(state.detail))
	)
	const note = found?.item ?? Option.getOrUndefined(saved)
	if (note === undefined) return undefined
	const savedOnly = found === undefined
	return {
		body: pipe(
			found?.body ?? Option.none(),
			Option.orElse(() => Option.map(found?.savedText ?? Option.none(), savedTextBody)),
			Option.getOrUndefined
		),
		denied: denied(state.gallery),
		id: note.id,
		kind: kindOf(note),
		loading: false,
		pictures: readerPictures(note, Option.getOrElse(AsyncResult.value(state.gallery), Array.empty<string>)),
		related: pipe(
			notes,
			Array.filter(item => item.id !== note.id && Array.some(item.tags, tag => Array.contains(note.tags, tag))),
			Array.take(4),
			Array.map(item => rowOf(item, now, state.pending))
		),
		retry: Boolean.match(savedOnly, {onFalse: () => readerRetry(state), onTrue: Function.constant(SAVED_VIEW)}),
		saved: savedOf(note, now),
		source: sourceLabelOf(note),
		status: readerStatus(note),
		statusFailed: note.status === 'failed',
		summary: note.summary,
		tags: Array.map(note.tags, tag => ({count: Array.countBy(notes, item => Array.contains(item.tags, tag)), tag})),
		title: note.title
	}
}

function queueNotice(state: NotesModel, notes: readonly NoteItem[]) {
	const read = queueRead(state)
	if (Option.isSome(blockingFailure(read))) return 'failed'
	if (!AsyncResult.isSuccess(read) || Array.isReadonlyArrayNonEmpty(notes)) return undefined
	if (!String.isEmpty(searchQuery(state)) || state.kind !== undefined || state.tag !== undefined) return 'no-match'
	return undefined
}

const sourceColors = {
	file: colors.accent.deploy,
	note: colors.secondary,
	tiktok: colors.accent.scope,
	web: colors.accent.stash,
	x: colors.ink,
	youtube: colors.error
} satisfies Record<Kind, string>

function saves(total: number) {
	if (total === 1) return '1 save'
	return `${countOf(total)} saves`
}

function queueDates(notes: readonly NoteItem[], now: DateTime.Utc, pending: boolean, pointKey: string) {
	const local = DateTime.setZone(now, DateTime.zoneMakeLocal())
	const today = DateTime.formatIsoDate(local)
	const days = savedDays(notes, local.zone)
	const groups = Array.flatMap(days, day => {
		const rows = Array.map(day.notes, note => rowOf(note, now, pending))
		const date = dayOf(day.date, local)
		if (day.key !== today) return [{key: day.key, rows, title: date}]
		return pipe(
			rows,
			Array.groupWith((left, right) => left.item.overline.time === right.item.overline.time),
			Array.map(entries => {
				const age = Array.headNonEmpty(entries).item.overline.time
				if (age === date) return {key: day.key, rows: entries, title: date}
				return {
					key: `${day.key}/${age}`,
					rows: entries,
					title: Boolean.match(age === 'now', {onFalse: () => `${age} ago`, onTrue: Function.constant('Now')})
				}
			})
		)
	})
	const chart = Array.match(Array.reverse(Array.take(days, 8)), {
		onEmpty: Function.constUndefined,
		onNonEmpty: shown => {
			const counts = Array.map(shown, day => ({day, sources: Array.map(day.notes, kindOf)}))
			const sources = Array.filter(Kind.literals, kind => Array.some(counts, bin => Array.contains(bin.sources, kind)))
			const first = dayOf(Array.headNonEmpty(shown).date, local)
			const last = dayOf(Array.lastNonEmpty(shown).date, local)
			const span = Boolean.match(first === last, {onFalse: () => `${first} – ${last}`, onTrue: () => first})
			return {
				bins: Array.map(counts, bin => ({
					at: DateTime.toEpochMillis(bin.day.date),
					label: dayOf(bin.day.date, bin.day.date),
					title: `${dayOf(bin.day.date, local)} · ${saves(bin.sources.length)}`,
					values: Array.map(sources, kind => Array.countBy(bin.sources, found => found === kind))
				})),
				label: 'Saves by date and source',
				pointKey,
				series: Array.map(sources, kind => ({color: sourceColors[kind], label: kinds[kind]})),
				summary: Boolean.match(days.length > shown.length, {onFalse: () => span, onTrue: () => `Recent: ${span}`}),
				title: saves(notes.length)
			} satisfies StackedOptions
		}
	})
	return {chart, groups}
}

function detailActions(state: NotesModel) {
	const selected = selectedNote(state)
	if (selected === undefined || denied(state.gallery)) return []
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
}

function queueActions(state: NotesModel, signingOut: boolean) {
	return [
		{
			id: 'queue-options',
			label: 'Queue options',
			menu: [
				{checked: state.kind === undefined, id: 'source-all', label: 'All sources'},
				...Array.map(Kind.literals, kind => ({checked: state.kind === kind, id: `source-${kind}`, label: kinds[kind]})),
				...Boolean.match(
					state.savedSignOut === true || Option.exists(AsyncResult.value(state.account), account => account.signOut),
					{
						onFalse: Array.empty,
						onTrue: () => [{disabled: state.pending || signingOut, id: 'sign-out', label: 'Sign out'}]
					}
				)
			],
			symbol: 'line.3.horizontal.decrease'
		},
		{disabled: state.pending, id: 'paste', label: 'Paste link', symbol: 'doc.on.clipboard'},
		{id: 'compose', label: 'New note', symbol: 'square.and.pencil'}
	] satisfies readonly ToolbarAction[]
}

function saveDisabled(state: NotesModel) {
	return state.pending || String.isEmpty(String.trim(state.draft))
}

// What the screen draws of the notes: the queue and the note beside it, the sheet that writes one, and the toolbars.
export function notesScreen(state: NotesModel, now: DateTime.Utc) {
	const detail = reader(state, now)
	const id = noteOf(state.route)
	const queue = queueRead(state)
	const searching = !String.isEmpty(searchQuery(state))
	const notes = visibleNotes(state)
	const dates = queueDates(notes, now, state.pending, `${state.search.revision}:${state.kind ?? ''}:${state.tag ?? ''}`)
	const saveLabel = Boolean.match(
		Schema.is(CaptureAttempt.cases.Compose)(state.attempt) && state.save?.problem !== undefined,
		{onFalse: Function.constant('Save'), onTrue: Function.constant('Retry')}
	)
	return {
		canRetryPaste: Schema.is(CaptureAttempt.cases.Paste)(state.attempt) && !state.pending,
		composeActions: [
			{disabled: state.pending, id: 'compose-cancel', label: 'Cancel', symbol: 'xmark'},
			{disabled: saveDisabled(state), id: 'compose-save', label: saveLabel, symbol: 'checkmark'}
		] satisfies readonly ToolbarAction[],
		composing: state.composing,
		detail,
		detailActions: detailActions(state),
		detailFailed:
			detail === undefined &&
			Option.isSome(
				Boolean.match(state.selectedId === undefined, {
					onFalse: () => blockingFailure(state.detail),
					onTrue: () => blockingFailure(queue)
				})
			),
		detailLoading:
			detail === undefined &&
			Boolean.match(state.selectedId === undefined, {
				onFalse: () => AsyncResult.isInitial(state.detail),
				onTrue: () => AsyncResult.isInitial(queue)
			}),
		detailMissing: id !== undefined && Option.exists(AsyncResult.value(state.detail), NoteDetail.isAnyOf(['Missing'])),
		draft: state.draft,
		failed:
			!isSavedRead(state.notes) &&
			Option.exists(blockingFailure(state.account), cause => !isDeniedCause(cause) && !needsSignInCause(cause)),
		list: {...dates, loading: AsyncResult.isInitial(queue)},
		pending: state.pending,
		queueActions: (signingOut: boolean) => queueActions(state, signingOut),
		// Nothing is saved yet, which the screen answers with its empty view rather than a line in the list.
		queueEmpty: !searching && AsyncResult.isSuccess(state.notes) && Array.isReadonlyArrayEmpty(allNotes(state)),
		queueNotice: queueNotice(state, notes),
		report:
			state.problem ??
			Boolean.match(state.composing, {onFalse: () => state.save?.problem, onTrue: Function.constUndefined}),
		saveDisabled: saveDisabled(state),
		saveLabel,
		saveProblem: state.save?.problem,
		searchText: state.search.text,
		searching,
		tag: state.tag,
		tags: tagCounts(allNotes(state))
	}
}
