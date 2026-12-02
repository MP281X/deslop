import {Array, Boolean, Function, Option, pipe} from 'effect'

import {destructiveConfirmation} from '@deslop/components/components'
import type {Components} from '@deslop/components/components'
import type {Absent, ListOptions, PaletteAction, PaneLeaf, Selection, ToolbarOptions} from '@deslop/components/model'
import {accountNotice, problemScreen, shellProblem} from '@deslop/components/shell'
import type {TabbedListOptions} from '@deslop/components/web'
import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'

import type {StashScreen} from '#app'

import {directoryItem} from '#listing/screen.ts'
import {readerOf} from '#notes/view.ts'
import type {ReaderUi} from '#notes/view.ts'

// Stash's pixel-art book, the mark of its list header and empty screen, as a PNG both hosts can draw.
export const MARK =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAMAAAADABAMAAACg8nE0AAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAtUExURQAAAAAAAAAAAAAAAH9hOvbXovj16ubDhP/tz7iSW9Csc8C9rZxUc9J+mQAAAKSL/r8AAAAEdFJOUwAtfWBUJdXKAAAAAWJLR0QAiAUdSAAAAAlwSFlzAAABIAAAASAAqP9mJQAAAAd0SU1FB+oLHQwdOHDcAfEAAAJMSURBVHja7Ze7UcNAFEUJXACacQMIOhAFMLAk5MvgBtyCKUHkEHggdIJjCBi34BbcC6uv9dkn7WpXK6/nnpDgnnevZXm4uAAAAAAAAAAAAAAAbWaMMQg60x855+M5PBfk6RljODwX1NLHcHgukKTbdXguINNtOTwX9KSbOzwXKKWbODwXaKQPc3gu6E1/Xi6XJg7vBQrpGUMdvgtmbPUax3Fv+mDH2Qhkjmb6MIcQCF7PQtByyAW6jkwgLeGjoO7QECSOux6BRonTFqis1Ap/ieO39TvrFSiVkF1/aoLuleTpAjVBTwny/OkEwVwqoFYi03UEZImu89dr4nswriAQzNl2u1JbiU7/3P3pCaifIFrwI/8ARhUEKeGNEGyVVqLTBaTgOorY03ZIiVMRhGGYCjRXqqcLfjn1FIkSt0y7RFPA+ZQC8SDprVSmf+33+0KwEO+i4NJOiaYg/ePEAo2VaumFYJG9rpMo4xJNQX6+eJuyiQWKK5VP5+FQCBb57wFj4VVgXIIQiHT2EEVTC/pXqnx7C0G5D7sP6YlUSzQFx/MZi7rS3Qm6V6q+n1PBcZ+uR0i5BK+/PnXOdyqgV0oE+UC76vdLbR+FEqVg0PlOBcRKFcGwffpKZAKD850KZCsVApN9Okskgg/D850KWiulAvN96BKlwOx8p4L6Sjz/f9V8H6IEr6Sbne9UUFmJ29xHVoLbPN+poFzp2+4+7RIbu+c7FWQrbazv0yxh/XyngmSlMfapOoKR0s9CUDrGSj8LAQAAAAAAAAAAIOcf4kv7OJPW1IkAAAAldEVYdGRhdGU6Y3JlYXRlADIwMjYtMTEtMjlUMTI6Mjk6NTYrMDA6MDC3teQdAAAAJXRFWHRkYXRlOm1vZGlmeQAyMDI2LTExLTI5VDEyOjI5OjU2KzAwOjAwxuhcoQAAACh0RVh0ZGF0ZTp0aW1lc3RhbXAAMjAyNi0xMS0yOVQxMjoyOTo1NiswMDowMJH9fX4AAAAASUVORK5CYII='

// The pieces the hosts draw differently: the tag filters and where they sit, a note's parts, and the sheet that writes one.
export type StashUi<H, C, S> = Components<H, C, S> &
	ReaderUi<H, C> & {
		noMatch: (host: H, screen: StashScreen) => PaneLeaf<C>
		listBar: (host: H, screen: StashScreen) => C | Absent
		sheet: (host: H, screen: StashScreen) => {body: PaneLeaf<C>; height?: number; toolbar?: ToolbarOptions}
		stage: (
			host: H,
			screen: StashScreen,
			options: ListOptions<C> & Pick<TabbedListOptions<C>, 'search'>,
			notice: PaneLeaf<C> | Absent
		) => S
		thumbnail: (host: H, path?: string) => PaneLeaf<C>
	}

export function Workspace<H, C, S>(host: H, screen: StashScreen, ui: StashUi<H, C, S>) {
	// What takes the notes' place: the shell's sign-in, refusal or page that is not one, or an outage.
	const problem = shellProblem(host, ui, screen)
	if (problem !== undefined) return problem
	if (screen.failed) {
		const failed = problemScreen(host, ui, {retry: screen.retry, text: 'Couldn’t connect to Stash'})
		if (failed !== undefined) return failed
	}
	const entries = Boolean.match(screen.queueEmpty || screen.queueNotice === 'no-match', {
		onFalse: () => Array.flatMap(screen.list.dates, day => day.rows),
		onTrue: Function.constUndefined
	})
	return ui.stage(
		host,
		screen,
		{
			...pipe(
				Option.fromUndefinedOr(screen.detail),
				Option.map(note => ({defaultId: note.id})),
				Option.getOrElse(() => ({}))
			),
			detail: Boolean.match(screen.detailLoading, {
				onFalse: () => {
					if (screen.detailFailed) {
						return {state: {retry: screen.retry, state: 'failed', text: 'Couldn’t load the note'}} as const
					}
					const note = screen.detail
					if (note === undefined) return undefined
					return {
						content: readerOf(host, screen, ui, note),
						heading: Boolean.match(note.denied, {
							onFalse: () => ({title: note.title}),
							onTrue: Function.constUndefined
						}),
						state: {state: 'ready'},
						toolbar: {actions: screen.detailActions, choose: screen.choose}
					} satisfies ListOptions<C>['detail']
				},
				onTrue: () => ({state: {state: 'loading'}}) as const
			}),
			list: {
				bottom: ui.listBar(host, screen),
				commands: Array.map(
					entries ?? [],
					entry =>
						({
							id: `note:${entry.item.id}`,
							label: entry.item.title,
							press: (element, event) => screen.selection.select(element, event, entry.item.id)
						}) satisfies PaletteAction
				),
				empty: Boolean.match(screen.queueNotice === 'no-match', {
					onFalse: () => ui.empty(host, {line: 'Tap to paste a link', mark: MARK, press: screen.paste}),
					onTrue: () => ui.noMatch(host, screen)
				}),
				leading: ui.image(host, {pixel: true, size: 22, source: MARK}),
				rows: Option.getOrUndefined(
					Option.map(
						Option.fromUndefinedOr(entries),
						notes => (activeId: Selection['id']) =>
							Array.map(notes, entry =>
								ui.row(host, {...directoryItem(screen, entry, activeId), cover: ui.thumbnail(host, entry.picture)})
							)
					)
				),
				state: Boolean.match(screen.list.loading, {
					onFalse: () => {
						if (screen.queueNotice === 'failed') {
							return {
								retry: screen.retry,
								state: 'failed',
								text: Boolean.match(screen.searching, {
									onFalse: Function.constant('Couldn’t load notes'),
									onTrue: Function.constant('Couldn’t search notes')
								})
							}
						}
						if (
							screen.stale &&
							!(screen.savedQueue && screen.selection.id !== undefined && screen.detail?.retry === SAVED_VIEW)
						) {
							return {
								retry: screen.retry,
								state: 'stale',
								text: Boolean.match(screen.savedQueue, {
									onFalse: () => {
										if (screen.searching) return 'Couldn’t refresh search'
										return 'Couldn’t refresh notes'
									},
									onTrue: Function.constant(SAVED_VIEW)
								})
							}
						}
						return {state: 'ready'}
					},
					onTrue: () => ({state: 'loading'})
				}),
				title: 'Stash',
				toolbar: {actions: screen.queueActions, choose: screen.choose}
			},
			search: {
				clear: screen.clearSearch,
				input: screen.searchInput,
				label: 'Search saved words',
				value: screen.searchText
			},
			selection: screen.selection,
			sheet: Option.match(Option.fromUndefinedOr(screen.deletion), {
				onNone: () => {
					const sheet = ui.sheet(host, screen)
					return {
						...sheet,
						body: Option.match(Option.fromUndefinedOr(screen.saveProblem), {
							onNone: () => [sheet.body],
							onSome: report => [
								sheet.body,
								ui.paragraph(host, report, true),
								ui.button(host, {label: 'Dismiss', press: screen.dismissSaveProblem})
							]
						}),
						dismiss: screen.dismiss,
						label: 'New note',
						open: screen.composing,
						pending: screen.pending
					}
				},
				onSome: request =>
					destructiveConfirmation(host, ui, {
						action: 'Delete',
						confirm: screen.confirmDelete,
						dismiss: screen.dismissDelete,
						label: `Delete ${request.name}?`,
						pending: screen.pending,
						pendingLabel: 'Deleting…'
					})
			})
		} satisfies ListOptions<C> & Pick<TabbedListOptions<C>, 'search'>,
		accountNotice(host, ui, screen.accountSignOut.problem)
	)
}
