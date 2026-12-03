import {Array, Boolean, Function, Option} from 'effect'

import type {View} from 'effect/ui'

import {destructiveConfirmation} from '@deslop/components/components'
import type {ListOptions, Selection, SheetOptions} from '@deslop/components/model'
import {problemScreen, shellProblem} from '@deslop/components/shell'

import type {TripsScreen} from '#app'

import {Dialog} from './workspace/screen.ts'

import type {TripsUi} from '#itinerary/view.ts'
import {MARK, COLUMN, itineraryRows} from '#itinerary/view.ts'
import {boardingPassView} from '#pass/view.ts'

export function bookingSheet<C>(
	screen: TripsScreen,
	body: SheetOptions<C>['body'],
	actions: NonNullable<SheetOptions<C>['actions']>
): SheetOptions<C> {
	return {actions, body, dismiss: screen.cancel, label: 'Add booking', open: screen.pasteOpen, pending: screen.pending}
}

export function bookingAction(pending: boolean) {
	return Boolean.match(pending, {onFalse: Function.constant('Add booking'), onTrue: Function.constant('Adding…')})
}

export function Workspace<H extends View.HelperBase<never, unknown>, C extends View.Input<never>, S>(
	host: H,
	screen: TripsScreen,
	ui: TripsUi<H, C | View.Child<never>, S>
) {
	const problem = shellProblem(host, ui, screen)
	if (problem !== undefined) return problem
	if (screen.failure !== undefined) return problemScreen(host, ui, {retry: screen.reload, text: screen.failure})
	type Detail = ListOptions<C | View.Child<never>>['detail']

	// With nothing saved the whole screen is one tap to paste a booking.

	const quiet = Boolean.match(
		screen.itinerary !== undefined && !screen.itinerary.coming && Array.isReadonlyArrayEmpty(screen.itinerary.past),
		{
			onFalse: Function.constUndefined,
			onTrue: () =>
				Boolean.match(screen.local, {
					onFalse: () =>
						ui.empty(host, {
							line: 'Paste text or add an image or PDF.',
							mark: MARK,
							press: screen.paste,
							title: 'Add booking'
						}),
					onTrue: () => ui.message(host, 'No flights in the saved board', [])
				})
		}
	)
	return ui.stage(
		host,
		{
			defaultId: screen.defaultId,
			detail: Option.match(Option.fromUndefinedOr(screen.board), {
				onNone: () => {
					if (screen.missing) {
						if (screen.local) {
							return {
								content: ui.message(host, 'Flight not saved on this device', []),
								state: {retry: screen.reload, state: 'stale', text: 'Not current'}
							} satisfies Detail
						}
						const text = Boolean.match(
							screen.stale || screen.dialog !== undefined || screen.pasteOpen || screen.importNotice !== undefined,
							{onFalse: Function.constant('Page not found'), onTrue: Function.constant('Flight not loaded')}
						)
						return {content: ui.message(host, text, []), state: {state: 'ready'}} satisfies Detail
					}
					if (screen.loading && screen.selection.id !== undefined) return {state: {state: 'loading'}} satisfies Detail
					return undefined
				},
				onSome: board =>
					({
						content: boardingPassView(host, ui, screen, board),
						...(ui.compact !== true && {heading: {subtitle: board.line, title: board.title}}),
						state: Boolean.match(screen.local, {
							onFalse: () => ({state: 'ready'}),
							onTrue: () => ({retry: screen.reload, state: 'stale', text: 'Last known flight · Not current'})
						}),
						toolbar: {actions: screen.detailToolbar, choose: screen.toolbar.choose}
					}) satisfies Detail
			}),
			list: {
				...(quiet !== undefined && {empty: quiet}),
				leading: ui.image(host, {pixel: true, size: 22, source: MARK}),
				rows: Option.match(Option.fromUndefinedOr(quiet), {
					onNone: () =>
						Option.getOrUndefined(
							Option.map(
								Option.fromUndefinedOr(screen.itinerary),
								itinerary => (id: Selection['id'], wide: boolean) =>
									itineraryRows(host, ui, screen, itinerary, wide, id)
							)
						),
					onSome: empty => Boolean.match(screen.local, {onFalse: Function.constUndefined, onTrue: () => () => empty})
				}),
				state: Boolean.match(screen.loading, {
					onFalse: () =>
						Boolean.match(screen.stale || screen.local, {
							onFalse: () => ({state: 'ready'}),
							onTrue: () => ({
								retry: screen.reload,
								state: 'stale',
								text: Boolean.match(screen.local, {
									onFalse: Function.constant('Couldn’t refresh flights'),
									onTrue: Function.constant('Last known board · Not current')
								})
							})
						}),
					onTrue: () => ({state: 'loading'})
				}),
				...(!screen.local &&
					ui.compact !== true &&
					quiet === undefined && {top: ui.caption(host, 'Paste text or add an image or PDF.')}),
				title: 'Trips',
				toolbar: screen.toolbar
			},
			selection: screen.selection,
			sheet: Option.match(Option.fromUndefinedOr(screen.dialog), {
				onNone: () => ui.booking(host, screen),
				onSome: active => {
					const common = {dismiss: screen.dismiss, height: ui.regularSheetHeight, open: true}
					return Dialog.match(active, {
						Delete: dialog =>
							destructiveConfirmation<H, C | View.Child<never>>(host, ui, {
								action: 'Delete',
								confirm: screen.confirm,
								dismiss: screen.dismiss,
								label: `Delete ${dialog.name}?`,
								pending: dialog.pending,
								pendingLabel: 'Deleting…'
							}),
						Failure: dialog =>
							({
								...common,
								body: ui.view(host, {style: {...COLUMN, gap: 8}}, [ui.paragraph(host, dialog.text, true)]),
								label: 'Couldn’t complete the action',
								toolbar: {actions: [{id: 'close', label: 'Close', symbol: 'xmark'}], choose: screen.toolbar.choose}
							}) satisfies SheetOptions<C | View.Child<never>>
					})
				}
			})
		} satisfies ListOptions<C | View.Child<never>>,
		Boolean.match(screen.pasteOpen, {onFalse: () => screen.error, onTrue: Function.constUndefined}),
		screen.tracker
	)
}
