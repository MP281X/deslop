import {Array, Boolean, Function, Option, pipe} from 'effect'

import {deleteItem, destructiveConfirmation} from '@deslop/components/components'
import type {Components} from '@deslop/components/components'
import type {Absent, ListOptions, PaneLeaf, Selection, ToolbarOptions} from '@deslop/components/model'
import {accountNotice, problemScreen, shellProblem} from '@deslop/components/shell'
import type {TabbedListOptions} from '@deslop/components/web'
import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'

import type {Reader, StashScreen} from '#app'

import {readerOf} from '#notes/view.ts'
import type {ReaderUi} from '#notes/view.ts'

// Stash's pixel-art book, the mark of its list header and empty screen, as a PNG both hosts can draw.
const MARK =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAMAAAADABAMAAACg8nE0AAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAtUExURQAAAAAAAAAAAAAAAH9hOvbXovj16ubDhP/tz7iSW9Csc8C9rZxUc9J+mQAAAKSL/r8AAAAEdFJOUwAtfWBUJdXKAAAAAWJLR0QAiAUdSAAAAAlwSFlzAAABIAAAASAAqP9mJQAAAAd0SU1FB+oLHQwdOHDcAfEAAAJMSURBVHja7Ze7UcNAFEUJXACacQMIOhAFMLAk5MvgBtyCKUHkEHggdIJjCBi34BbcC6uv9dkn7WpXK6/nnpDgnnevZXm4uAAAAAAAAAAAAAAAbWaMMQg60x855+M5PBfk6RljODwX1NLHcHgukKTbdXguINNtOTwX9KSbOzwXKKWbODwXaKQPc3gu6E1/Xi6XJg7vBQrpGUMdvgtmbPUax3Fv+mDH2Qhkjmb6MIcQCF7PQtByyAW6jkwgLeGjoO7QECSOux6BRonTFqis1Ap/ieO39TvrFSiVkF1/aoLuleTpAjVBTwny/OkEwVwqoFYi03UEZImu89dr4nswriAQzNl2u1JbiU7/3P3pCaifIFrwI/8ARhUEKeGNEGyVVqLTBaTgOorY03ZIiVMRhGGYCjRXqqcLfjn1FIkSt0y7RFPA+ZQC8SDprVSmf+33+0KwEO+i4NJOiaYg/ePEAo2VaumFYJG9rpMo4xJNQX6+eJuyiQWKK5VP5+FQCBb57wFj4VVgXIIQiHT2EEVTC/pXqnx7C0G5D7sP6YlUSzQFx/MZi7rS3Qm6V6q+n1PBcZ+uR0i5BK+/PnXOdyqgV0oE+UC76vdLbR+FEqVg0PlOBcRKFcGwffpKZAKD850KZCsVApN9Okskgg/D850KWiulAvN96BKlwOx8p4L6Sjz/f9V8H6IEr6Sbne9UUFmJ29xHVoLbPN+poFzp2+4+7RIbu+c7FWQrbazv0yxh/XyngmSlMfapOoKR0s9CUDrGSj8LAQAAAAAAAAAAIOcf4kv7OJPW1IkAAAAldEVYdGRhdGU6Y3JlYXRlADIwMjYtMTEtMjlUMTI6Mjk6NTYrMDA6MDC3teQdAAAAJXRFWHRkYXRlOm1vZGlmeQAyMDI2LTExLTI5VDEyOjI5OjU2KzAwOjAwxuhcoQAAACh0RVh0ZGF0ZTp0aW1lc3RhbXAAMjAyNi0xMS0yOVQxMjoyOTo1NiswMDowMJH9fX4AAAAASUVORK5CYII='

// The pieces the hosts draw differently: the tag filters and where they sit, a note's parts, and the sheet that writes one.
export type StashUi<H, C, S> = Components<H, C, S> &
	ReaderUi<H, C> & {
		header: (host: H, screen: StashScreen) => C | Absent
		list: (host: H, screen: StashScreen, rows: readonly PaneLeaf<C>[], note: PaneLeaf<C> | Absent) => PaneLeaf<C>
		listBar: (host: H, screen: StashScreen) => C | Absent
		sheet: (host: H, screen: StashScreen) => {body: PaneLeaf<C>; height?: number; toolbar?: ToolbarOptions}
		stage: (
			host: H,
			screen: StashScreen,
			options: ListOptions<C> & Pick<TabbedListOptions<C>, 'search'>,
			notice: PaneLeaf<C> | Absent
		) => S
		thumbnail: (host: H, path: string) => PaneLeaf<C>
	}

type Entry = Reader['related'][number]

function queueNoticeOf<H, C, S>(host: H, screen: StashScreen, ui: StashUi<H, C, S>) {
	if (screen.stale) return undefined
	if (screen.queueNotice === 'failed') {
		return ui.notice(
			host,
			Boolean.match(screen.searching, {
				onFalse: Function.constant('Couldn’t load notes'),
				onTrue: Function.constant('Couldn’t search notes')
			}),
			screen.retry
		)
	}
	if (screen.queueNotice === 'no-match') {
		return ui.message(host, 'No notes match', [ui.button(host, {label: 'Clear filters', press: screen.clearFilters})])
	}
	return undefined
}

// A note as the shared row draws it, Mail style: its source and time, title and summary, its picture at the trailing edge when it has one, and a menu that names it.
function noteRow<H, C, S>(
	host: H,
	screen: StashScreen,
	ui: StashUi<H, C, S>,
	entry: Entry,
	activeId: Selection['id'],
	grouped = false
) {
	const remove = deleteItem(`delete:${entry.item.id}`, screen.pending)
	return ui.row(host, {
		...(!screen.savedQueue && {actions: {choose: screen.choose, items: [...entry.actions, remove], swipe: remove.id}}),
		active: activeId === entry.item.id,
		item: Boolean.match(grouped, {
			onFalse: () => entry.item,
			onTrue: () => ({...entry.item, overline: {...entry.item.overline, time: undefined}})
		}),
		logo: entry.logo,
		select: screen.selection.select,
		trailing: Option.getOrUndefined(Option.map(Option.fromUndefinedOr(entry.picture), path => ui.thumbnail(host, path)))
	})
}

// What takes the notes' place: the shell's sign-in, refusal or page that is not one, or an outage.
function gateOf<H, C, S>(host: H, screen: StashScreen, ui: StashUi<H, C, S>) {
	const problem = shellProblem(host, ui, screen)
	if (problem !== undefined) return problem
	if (!screen.failed) return undefined
	return problemScreen(host, ui, {retry: screen.retry, text: 'Couldn’t connect to Stash'})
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
	if (screen.detailLoading) return {state: {state: 'loading'}} satisfies ListOptions<C>['detail']
	if (screen.detailFailed) {
		return {
			state: {retry: screen.retry, state: 'failed', text: 'Couldn’t load the note'}
		} satisfies ListOptions<C>['detail']
	}
	const note = screen.detail
	if (note === undefined) return undefined
	return {
		content: readerOf(host, screen, ui, note, relatedOf(host, screen, ui, note)),
		heading: Boolean.match(note.denied, {onFalse: () => ({title: note.title}), onTrue: Function.constUndefined}),
		state: {state: 'ready'},
		toolbar: {actions: screen.detailActions, choose: screen.choose}
	} satisfies ListOptions<C>['detail']
}

function composeSheet<H, C, S>(host: H, screen: StashScreen, ui: StashUi<H, C, S>) {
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
}

function panesOf<H, C, S>(host: H, screen: StashScreen, ui: StashUi<H, C, S>) {
	return {
		...pipe(
			Option.fromUndefinedOr(screen.detail),
			Option.map(note => ({defaultId: note.id})),
			Option.getOrElse(() => ({}))
		),
		detail: detailOf(host, screen, ui),
		list: {
			bottom: ui.listBar(host, screen),
			empty: ui.empty(host, {line: 'Tap to paste a link', mark: MARK, press: screen.paste}),
			leading: ui.image(host, {pixel: true, size: 22, source: MARK}),
			rows: Boolean.match(screen.queueEmpty, {
				onFalse: () => (activeId: Selection['id']) =>
					ui.list(
						host,
						screen,
						[
							...Array.fromOption(
								Option.map(Option.fromUndefinedOr(screen.list.chart), chart => ui.stacked(host, chart))
							),
							...Array.map(screen.list.groups, group =>
								ui.view(host, {key: group.key}, [
									ui.section(
										host,
										group.title,
										ui.view(
											host,
											{},
											Array.map(group.rows, entry => noteRow(host, screen, ui, entry, activeId, true))
										)
									)
								])
							)
						],
						queueNoticeOf(host, screen, ui)
					),
				onTrue: Function.constUndefined
			}),
			state: Boolean.match(screen.list.loading, {
				onFalse: () =>
					Boolean.match(
						screen.stale &&
							!(screen.savedQueue && screen.selection.id !== undefined && screen.detail?.retry === SAVED_VIEW),
						{
							onFalse: () => ({state: 'ready'}),
							onTrue: () => ({
								retry: screen.retry,
								state: 'stale',
								text: Boolean.match(screen.savedQueue, {
									onFalse: () =>
										Boolean.match(screen.searching, {
											onFalse: Function.constant('Couldn’t refresh notes'),
											onTrue: Function.constant('Couldn’t refresh search')
										}),
									onTrue: Function.constant(SAVED_VIEW)
								})
							})
						}
					),
				onTrue: () => ({state: 'loading'})
			}),
			title: 'Stash',
			toolbar: {actions: screen.queueActions, choose: screen.choose},
			top: ui.header(host, screen)
		},
		search: {
			clear: screen.clearSearch,
			input: screen.searchInput,
			label: 'Search saved words',
			value: screen.searchText
		},
		selection: screen.selection,
		sheet: Option.match(Option.fromUndefinedOr(screen.deletion), {
			onNone: () => composeSheet(host, screen, ui),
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
	} satisfies ListOptions<C> & Pick<TabbedListOptions<C>, 'search'>
}

export function Workspace<H, C, S>(host: H, screen: StashScreen, ui: StashUi<H, C, S>) {
	const gate = gateOf(host, screen, ui)
	if (gate !== undefined) return gate
	return ui.stage(host, screen, panesOf(host, screen, ui), accountNotice(host, ui, screen.accountSignOut.problem))
}
