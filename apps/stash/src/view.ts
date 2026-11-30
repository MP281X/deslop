import {Array, Boolean, Function, Option, pipe} from 'effect'

import type {Components} from '@deslop/components/components'
import type {Absent, ListOptions, PaneContent, PaneLeaf, Selection, ToolbarOptions} from '@deslop/components/model'

import type {Reader, StashScreen} from '#app'

// Stash's pixel-art book, the mark of its list header and empty screen, as a PNG both hosts can draw.
const MARK =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAMAAAADABAMAAACg8nE0AAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAtUExURQAAAAAAAAAAAAAAAH9hOvbXovj16ubDhP/tz7iSW9Csc8C9rZxUc9J+mQAAAKSL/r8AAAAEdFJOUwAtfWBUJdXKAAAAAWJLR0QAiAUdSAAAAAlwSFlzAAABIAAAASAAqP9mJQAAAAd0SU1FB+oLHQwdOHDcAfEAAAJMSURBVHja7Ze7UcNAFEUJXACacQMIOhAFMLAk5MvgBtyCKUHkEHggdIJjCBi34BbcC6uv9dkn7WpXK6/nnpDgnnevZXm4uAAAAAAAAAAAAAAAbWaMMQg60x855+M5PBfk6RljODwX1NLHcHgukKTbdXguINNtOTwX9KSbOzwXKKWbODwXaKQPc3gu6E1/Xi6XJg7vBQrpGUMdvgtmbPUax3Fv+mDH2Qhkjmb6MIcQCF7PQtByyAW6jkwgLeGjoO7QECSOux6BRonTFqis1Ap/ieO39TvrFSiVkF1/aoLuleTpAjVBTwny/OkEwVwqoFYi03UEZImu89dr4nswriAQzNl2u1JbiU7/3P3pCaifIFrwI/8ARhUEKeGNEGyVVqLTBaTgOorY03ZIiVMRhGGYCjRXqqcLfjn1FIkSt0y7RFPA+ZQC8SDprVSmf+33+0KwEO+i4NJOiaYg/ePEAo2VaumFYJG9rpMo4xJNQX6+eJuyiQWKK5VP5+FQCBb57wFj4VVgXIIQiHT2EEVTC/pXqnx7C0G5D7sP6YlUSzQFx/MZi7rS3Qm6V6q+n1PBcZ+uR0i5BK+/PnXOdyqgV0oE+UC76vdLbR+FEqVg0PlOBcRKFcGwffpKZAKD850KZCsVApN9Okskgg/D850KWiulAvN96BKlwOx8p4L6Sjz/f9V8H6IEr6Sbne9UUFmJ29xHVoLbPN+poFzp2+4+7RIbu+c7FWQrbazv0yxh/XyngmSlMfapOoKR0s9CUDrGSj8LAQAAAAAAAAAAIOcf4kv7OJPW1IkAAAAldEVYdGRhdGU6Y3JlYXRlADIwMjYtMTEtMjlUMTI6Mjk6NTYrMDA6MDC3teQdAAAAJXRFWHRkYXRlOm1vZGlmeQAyMDI2LTExLTI5VDEyOjI5OjU2KzAwOjAwxuhcoQAAACh0RVh0ZGF0ZTp0aW1lc3RhbXAAMjAyNi0xMS0yOVQxMjoyOTo1NiswMDowMJH9fX4AAAAASUVORK5CYII='

// The pieces the hosts draw differently: the tag filters and where they sit, a note's picture, the note, and the sheet that writes one.
export type StashUi<H, C, S> = Components<H, C, S> & {
	gate: (host: H, screen: StashScreen, message: string, action: PaneLeaf<C>) => S
	header: (host: H, screen: StashScreen) => C | Absent
	leave: (host: H, screen: StashScreen) => S
	list: (host: H, screen: StashScreen, rows: readonly PaneLeaf<C>[], note: PaneLeaf<C> | Absent) => PaneLeaf<C>
	listBar: (host: H, screen: StashScreen) => C | Absent
	loadingNote: (host: H) => PaneLeaf<C>
	reader: (host: H, screen: StashScreen, note: Reader, related: PaneLeaf<C> | Absent) => PaneContent<PaneLeaf<C>>
	sheet: (host: H, screen: StashScreen) => {body: C; height?: number; toolbar?: ToolbarOptions}
	signIn: (host: H, screen: StashScreen, message: string) => S
	stage: (host: H, screen: StashScreen, options: ListOptions<C>) => S
	thumbnail: (host: H, path: string) => PaneLeaf<C>
}

type Entry = StashScreen['list']['rows'][number]

// A notice in the notes' place, with a retry when trying again can help.
function noticeOf<H, C, S>(host: H, screen: StashScreen, ui: StashUi<H, C, S>, text: string, retryable: boolean) {
	return ui.notice(host, text, Boolean.match(retryable, {onFalse: Function.constUndefined, onTrue: () => screen.retry}))
}

// A note as the shared row draws it, Mail style: its source and time, title and summary, its picture at the trailing edge when it has one, and a menu that names it.
function noteRow<H, C, S>(host: H, screen: StashScreen, ui: StashUi<H, C, S>, entry: Entry, activeId: Selection['id']) {
	return ui.row(host, {
		actions: {choose: screen.choose, items: entry.actions},
		active: activeId === entry.item.id,
		item: entry.item,
		logo: entry.logo,
		select: screen.selection.select,
		trailing: Option.getOrUndefined(Option.map(Option.fromUndefinedOr(entry.picture), path => ui.thumbnail(host, path)))
	})
}

function retryOf<H, C, S>(host: H, screen: StashScreen, ui: StashUi<H, C, S>, message: string) {
	return ui.gate(host, screen, message, ui.button(host, {label: 'Retry', press: screen.retry}))
}

// What takes the notes' place: the way back from a page that is not one, a sign-in, a refusal or an outage.
function gateOf<H, C, S>(host: H, screen: StashScreen, ui: StashUi<H, C, S>) {
	if (screen.problem === undefined) {
		if (!screen.failed) return undefined
		return retryOf(host, screen, ui, 'Couldn’t connect to Stash')
	}
	if (screen.problem.back) return ui.leave(host, screen)
	if (screen.problem.signIn) return ui.signIn(host, screen, screen.problem.text)
	return retryOf(host, screen, ui, screen.problem.text)
}

// The notes that share a tag with the open one, once its body has arrived.
function relatedOf<H, C, S>(host: H, screen: StashScreen, ui: StashUi<H, C, S>, note: Reader) {
	if (note.loading || Array.isReadonlyArrayEmpty(note.related)) return undefined
	return ui.section(
		host,
		'Related notes',
		ui.view(
			host,
			{},
			Array.map(note.related, entry => noteRow(host, screen, ui, entry, undefined))
		)
	)
}

function detailOf<H, C, S>(host: H, screen: StashScreen, ui: StashUi<H, C, S>) {
	if (screen.detailLoading) return ui.loadingNote(host)
	if (screen.detailFailed) return noticeOf(host, screen, ui, 'Couldn’t load the note', true)
	if (screen.detailMissing) return noticeOf(host, screen, ui, 'Note not found', false)
	if (screen.detail === undefined) return undefined
	return ui.reader(host, screen, screen.detail, relatedOf(host, screen, ui, screen.detail))
}

export function Workspace<H, C, S>(host: H, screen: StashScreen, ui: StashUi<H, C, S>) {
	const gate = gateOf(host, screen, ui)
	if (gate !== undefined) return gate
	const queueNote = pipe(
		Option.fromUndefinedOr(screen.queueMessage),
		Option.map(text => noticeOf(host, screen, ui, text, screen.queueRetryable)),
		Option.getOrUndefined
	)
	return ui.stage(host, screen, {
		...pipe(
			Option.fromUndefinedOr(screen.detail),
			Option.map(note => ({defaultId: note.id})),
			Option.getOrElse(() => ({}))
		),
		detail: detailOf(host, screen, ui),
		detailToolbar: screen.detailActions,
		empty: ui.empty(host, {line: 'Tap to paste a link', mark: MARK, press: screen.paste}),
		header: ui.header(host, screen),
		list: Boolean.match(screen.queueEmpty, {
			onFalse: () => (activeId: Selection['id']) =>
				ui.list(
					host,
					screen,
					Array.match(screen.list.rows, {
						onEmpty: Array.empty,
						onNonEmpty: rows => [
							ui.section(
								host,
								'',
								ui.view(
									host,
									{},
									Array.map(rows, entry => noteRow(host, screen, ui, entry, activeId))
								)
							)
						]
					}),
					queueNote
				),
			onTrue: Function.constUndefined
		}),
		listBar: ui.listBar(host, screen),
		loading: screen.list.loading,
		mark: MARK,
		name: 'Stash',
		selection: screen.selection,
		sheet: {
			dismiss: screen.dismiss,
			label: 'New note',
			open: screen.composing,
			pending: screen.pending,
			...ui.sheet(host, screen)
		},
		toolbar: {actions: screen.queueActions, choose: screen.choose}
	})
}
