import {Array, Option, Predicate, Schema, String, Struct, pipe} from 'effect'

import {NOT_FOUND, noneYetOf} from '@deslop/components/format'
import type {Leaf} from '@deslop/components/native/pane'
import {chosenAct} from '@deslop/components/native/rows'
import {packageView} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {PaneRead, paneProblem} from '@deslop/components/panes'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {APP_TINTS, State, iphonePalettes} from '@deslop/components/tokens'

import type {StashScreen} from '#app'

import {NOTE_GONE, PageBlock, Picture, Told, blocksOf, noteTone, openOn} from './screen.ts'

import {SECTIONS} from '#home/shared.ts'
import {OFFLINE_SUMMARY} from '#saved/screen.ts'

export type Page = typeof Page.Type
// Everything the page shows of one note, as one value its Swift view decodes: a change redraws only what it changed.
export const Page = Schema.fromJsonString(
	Schema.Struct({
		blocks: Schema.Array(PageBlock),
		// Chooses the note the open Duo shows by itself, once it is read; none once it is chosen.
		choose: Told,
		// In the note's place when there is none to show.
		empty: Schema.OptionFromOptionalKey(
			Schema.Struct({cause: Schema.String, symbol: Schema.String, title: Schema.String})
		),
		// Who posted it and when, in words where its site's icon cannot be had.
		from: Told,
		// Its site's own icon, by its key.
		icon: Told,
		id: Told,
		lead: Schema.OptionFromOptionalKey(Picture),
		// Nothing is known of the notes yet.
		loading: Schema.Boolean,
		meta: Told,
		notice: Told,
		original: Told,
		originalLabel: Told,
		pending: Schema.Boolean,
		status: Schema.OptionFromOptionalKey(
			Schema.Struct({
				again: Told,
				label: Schema.String,
				reason: Told,
				tone: Schema.OptionFromOptionalKey(State),
				waits: Schema.Boolean
			})
		),
		title: Told
	})
)

type Shown = Option.Option.Value<StashScreen['article']>

type NotePageEncoded = {
	readonly accent: string
	readonly error: string
	readonly healthy: string
	readonly page: string
	readonly warning: string
}

const notePageView = packageView<NotePageEncoded>(
	'NotePageView',
	{topAct: (node, payload: unknown, host) => host.fire(node, 'act', payload)},
	'StashNative'
)

type NotesEncoded = {readonly open: boolean; readonly returns: number}

const notes = packageView<NotesEncoded>(
	'NotesView',
	{topOpen: (node, payload: unknown, host) => host.fire(node, 'open', payload)},
	'StashNative'
)

// The list and the note being read, side by side on the open Duo; folded the note lies over the list while it is open, and alone there is only its page.
export function notesView(
	screen: StashScreen,
	parts: {readonly list: Option.Option<Leaf<never>>; readonly note: Leaf<never>}
) {
	return screen.chosen(
		notes<never>()
			.key('notes')
			.prop('open', screen.articleOpen)
			.prop('returns', screen.returns)
			.children(...Option.toArray(parts.list), parts.note),
		'open'
	)
}

// When it was saved, as its page says it: `24 min ago`, `Yesterday` or `20 Dec`.
function agoOf(note: Shown['note']) {
	return note.fresh && note.since !== 'now' ? `${note.since} ago` : note.since
}

// Why the note has no text, or what became of reading it again, with Read Again where the reader can ask.
function statusOf(screen: StashScreen, shown: Shown) {
	if (Predicate.isUndefined(shown.note.indicator)) {
		return Option.map(paneProblem(screen.articleRead), problem => ({
			again: Option.none<string>(),
			label: problem.title,
			reason: Option.some(problem.cause),
			tone: Option.some<State>('error'),
			waits: false
		}))
	}
	const rereading = Array.contains(screen.rereading, shown.note.id)
	const asks = shown.note.indicator.state === 'error' || rereading || shown.note.status === 'failed'
	return Option.some({
		again: Option.liftPredicate(`retry:${shown.note.id}`, () => screen.canCapture && asks),
		label: shown.note.indicator.label,
		reason: Option.liftPredicate(shown.note.reason, String.isNonEmpty),
		tone: noteTone(shown.note),
		waits: rereading || shown.note.indicator.state !== 'error' || Array.contains(screen.waiting, shown.note.id)
	})
}

function emptyOf(screen: StashScreen) {
	if (Option.isSome(screen.article)) return Option.none()
	if (screen.articleMissing) return Option.some({cause: NOTE_GONE, symbol: STATE_SYMBOLS.missing, title: NOT_FOUND})
	return pipe(
		paneProblem(screen.notesRead),
		Option.map(problem => ({cause: problem.cause, symbol: STATE_SYMBOLS.failed, title: problem.title})),
		Option.orElse(() =>
			Option.liftPredicate(
				{cause: 'Share a link or photo to Stash from any app.', symbol: SECTIONS[0].symbol, title: noneYetOf('notes')},
				() => PaneRead.is('Ready')(screen.notesRead)
			)
		)
	)
}

// The note on show, read whole by its own Swift view.
export function notePage(screen: StashScreen, theme: Theme) {
	const palette = iphonePalettes[theme.scheme]
	const note = Option.map(screen.article, Struct.get('note'))
	// oxlint-disable-next-line effecttsgo/schema-sync -- made here from values already decoded, for a view drawn at once
	const page = Schema.encodeSync(Page)({
		blocks: Option.match(screen.article, {onNone: () => [], onSome: blocksOf}),
		choose: pipe(
			note,
			Option.filter(() => !screen.articleOpen),
			Option.map(found => `choose:${found.id}`)
		),
		empty: emptyOf(screen),
		from: Option.map(note, found => `${found.from}, ${agoOf(found)}`),
		icon: Option.flatMap(note, Struct.get('icon')),
		id: Option.map(note, Struct.get('id')),
		lead: Option.flatMap(screen.article, shown =>
			Option.map(shown.note.picture, key => ({
				alt: shown.note.title,
				height: Option.map(shown.size, Struct.get('height')),
				key,
				width: Option.map(shown.size, Struct.get('width'))
			}))
		),
		loading: Option.isNone(screen.article) && PaneRead.is('Loading')(screen.notesRead),
		meta: Option.map(note, found => `${found.facts}, ${agoOf(found)}`),
		notice: Option.orElse(Option.fromUndefinedOr(screen.saved), () =>
			Option.liftPredicate(OFFLINE_SUMMARY, () => Option.exists(screen.article, Struct.get('summaryOnly')))
		),
		original: Option.flatMap(note, found => Option.map(found.link, () => `open:${found.id}`)),
		originalLabel: Option.map(note, found => openOn(found.mark.label)),
		pending: Option.exists(screen.article, Struct.get('pending')),
		status: Option.flatMap(screen.article, shown => statusOf(screen, shown)),
		title: Option.map(note, Struct.get('title'))
	})
	return screen.rowChoice(
		notePageView<never>()
			.key('note')
			.prop('accent', APP_TINTS.stash[theme.scheme])
			.prop('error', palette.error)
			.prop('healthy', palette.healthy)
			.prop('warning', palette.warning)
			.prop('page', page),
		'act',
		chosenAct
	)
}
