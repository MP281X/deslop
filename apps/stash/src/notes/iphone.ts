import {Array, Option, Predicate, Schema, String, Struct, pipe} from 'effect'

import {NOT_FOUND, noneYetOf} from '@deslop/components/format'
import {chosenAct} from '@deslop/components/native/rows'
import {packageView} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {PaneRead, paneProblem} from '@deslop/components/panes'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {APP_TINTS, State, iphonePalettes} from '@deslop/components/tokens'

import type {StashScreen} from '#app'
import {ShareId} from '#reads'

import {NOTE_GONE, PageBlock, Picture, Told, blocksOf, noteTone, openOn} from './screen.ts'

import {SECTIONS} from '#home/shared.ts'
import {OFFLINE_SUMMARY} from '#saved/screen.ts'

export type Page = typeof Page.Type
// Everything the page shows of one note, as one value its Swift view decodes: a change redraws only what it changed.
export const Page = Schema.fromJsonString(
	Schema.Struct({
		blocks: Schema.Array(PageBlock),
		// In the note's place when there is none to show.
		empty: Schema.OptionFromOptionalKey(
			Schema.Struct({cause: Schema.String, symbol: Schema.String, title: Schema.String})
		),
		id: Told,
		lead: Schema.OptionFromOptionalKey(Picture),
		// Nothing is known of the notes yet.
		loading: Schema.Boolean,
		meta: Told,
		notice: Told,
		original: Told,
		originalLabel: Told,
		pending: Schema.Boolean,
		shares: Schema.Array(Schema.Struct({cause: Schema.String, discard: Told, id: ShareId, title: Schema.String})),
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

// The note on show, read whole by its own Swift view, with the shares Stash has not taken over it.
export function notePage(screen: StashScreen, theme: Theme) {
	const palette = iphonePalettes[theme.scheme]
	const note = Option.map(screen.article, Struct.get('note'))
	// oxlint-disable-next-line effecttsgo/schema-sync -- made here from values already decoded, for a view drawn at once
	const page = Schema.encodeSync(Page)({
		blocks: Option.match(screen.article, {onNone: () => [], onSome: blocksOf}),
		empty: emptyOf(screen),
		id: Option.map(note, Struct.get('id')),
		lead: Option.flatMap(screen.article, shown =>
			pipe(
				shown.note.picture,
				Option.orElse(() => shown.note.cover),
				Option.map(key => ({
					alt: shown.note.title,
					height: Option.map(shown.size, Struct.get('height')),
					instead: Option.filter(shown.note.cover, cover => cover !== key),
					key,
					width: Option.map(shown.size, Struct.get('width'))
				}))
			)
		),
		loading: Option.isNone(screen.article) && PaneRead.is('Loading')(screen.notesRead),
		meta: Option.map(screen.article, Struct.get('meta')),
		notice: Option.orElse(Option.fromUndefinedOr(screen.saved), () =>
			Option.liftPredicate(OFFLINE_SUMMARY, () => Option.exists(screen.article, Struct.get('summaryOnly')))
		),
		original: Option.flatMap(note, found => Option.map(found.link, () => `open:${found.id}`)),
		originalLabel: Option.map(note, found => openOn(found.mark.label)),
		pending: Option.exists(screen.article, Struct.get('pending')),
		shares: [
			...Array.map(screen.home.refused, share => ({
				cause: share.line,
				discard: Option.some(`discard:${share.id}`),
				id: share.id,
				title: share.title
			})),
			...Array.map(screen.home.sending, share => ({
				cause: share.line,
				discard: Option.none(),
				id: share.id,
				title: share.title
			}))
		],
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
