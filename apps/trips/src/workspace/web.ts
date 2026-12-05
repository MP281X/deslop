import {Array, Boolean, Function, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {destructiveConfirmation} from '@deslop/components/components'
import type {ListOptions, Selection, SheetOptions} from '@deslop/components/model'
import {problemScreen, shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import {Layout, ListDetail} from '@deslop/components/web'
import {webComponents} from '@deslop/components/web/components'
import {HardFrame} from '@deslop/components/web/header'

import type {TripsScreen} from '#app'

import {Dialog} from './screen.ts'

import {bookingSheet} from '#capture/web.ts'
import {MARK} from '#home/screen.ts'
import {TripsHeader, TripsHome} from '#home/web.ts'
import {flightDestination} from '#itinerary/screen.ts'
import {COLUMN} from '#itinerary/shared.ts'
import {itineraryRows} from '#itinerary/web.ts'
import type {WebHost, WebLeaf} from '#itinerary/web.ts'
import {boardingPassView} from '#pass/web.ts'

const ui = webComponents<never>({hue: hues.trips})

// The page: the home, or every flight beside the one open, under the same hard header.
export function TripsPage(host: WebHost, screen: TripsScreen) {
	const problem = shellProblem<WebHost, WebLeaf, View.Content<never>>(host, ui, screen)
	if (problem !== undefined) return problem
	if (screen.failure !== undefined) {
		return problemScreen<WebHost, WebLeaf, View.Content<never>>(host, ui, {retry: screen.reload, text: screen.failure})
	}
	const report = Boolean.match(screen.pasteOpen, {onFalse: () => screen.error, onTrue: Function.constUndefined})
	const message = report ?? screen.importNotice
	const sheet = Option.match(Option.fromUndefinedOr(screen.dialog), {
		onNone: () => bookingSheet(host, screen),
		onSome: active =>
			Dialog.match(active, {
				Delete: dialog =>
					destructiveConfirmation<WebHost, WebLeaf>(host, ui, {
						action: 'Delete',
						confirm: screen.confirm,
						dismiss: screen.dismiss,
						label: `Delete ${dialog.name}?`,
						pending: dialog.pending,
						pendingLabel: 'Deleting…'
					}),
				Failure: dialog =>
					({
						body: ui.view(host, {style: {...COLUMN, gap: 8}}, [ui.paragraph(host, dialog.text, true)]),
						dismiss: screen.dismiss,
						label: 'Couldn’t complete the action',
						open: true,
						toolbar: {actions: [{id: 'close', label: 'Close', symbol: 'xmark'}], choose: screen.toolbar.choose}
					}) satisfies SheetOptions<WebLeaf>
			})
	})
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
	const detail: ListOptions<WebLeaf>['detail'] = Option.match(Option.fromUndefinedOr(screen.board), {
		onNone: () => {
			if (screen.missing) {
				if (screen.local) {
					return {
						content: ui.message(host, 'Flight not saved on this device', []),
						state: {retry: screen.reload, state: 'stale', text: 'Not current'}
					} satisfies ListOptions<WebLeaf>['detail']
				}
				const text = Boolean.match(
					screen.stale || screen.dialog !== undefined || screen.pasteOpen || screen.importNotice !== undefined,
					{onFalse: Function.constant('Page not found'), onTrue: Function.constant('Flight not loaded')}
				)
				return {content: ui.message(host, text, []), state: {state: 'ready'}} satisfies ListOptions<WebLeaf>['detail']
			}
			if (screen.loading && screen.selection.id !== undefined) {
				return {state: {state: 'loading'}} satisfies ListOptions<WebLeaf>['detail']
			}
			return undefined
		},
		onSome: board =>
			({
				content: boardingPassView(host, ui, screen, board),
				state: Boolean.match(screen.local, {
					onFalse: () => ({state: 'ready'}),
					onTrue: () => ({retry: screen.reload, state: 'stale', text: 'Last known flight · Not current'})
				}),
				toolbar: {actions: screen.detailToolbar, choose: screen.toolbar.choose}
			}) satisfies ListOptions<WebLeaf>['detail']
	})
	const connection = pipe(
		Option.all({
			connection: Option.fromUndefinedOr(screen.board?.connection),
			from: Option.fromUndefinedOr(screen.defaultId)
		}),
		Option.filter(() => screen.halfStep === undefined),
		Option.flatMap(value => Option.fromUndefinedOr(flightDestination(screen.selection, value.connection, value.from)))
	)
	return host.div.class('design-bookings').children(
		Boolean.match(screen.homeShown, {
			onFalse: () =>
				HardFrame(
					host,
					TripsHeader(host, screen, false, screen.home?.next),
					ListDetail<never, never>(host, {
						defaultId: screen.defaultId,
						detail: Option.match(
							Option.all({panel: Option.fromUndefinedOr(detail), toolbar: Option.fromUndefinedOr(detail?.toolbar)}),
							{
								onNone: () => detail,
								onSome: found => ({
									...found.panel,
									commands: Option.toArray(connection),
									toolbar: {
										...found.toolbar,
										actions: Array.flatMap(found.toolbar.actions, action => {
											if (action.id !== 'airport' || action.menu === undefined) return [action]
											return pipe(
												action.menu,
												Array.filter(item => item.id !== 'directions' && item.id !== 'ride'),
												Array.match({onEmpty: () => [], onNonEmpty: menu => [{...action, menu}]})
											)
										})
									}
								})
							}
						),
						headingInBar: true,
						list: {
							...(quiet !== undefined && {empty: quiet}),
							commands: Array.flatMap(screen.itinerary?.directory ?? [], group =>
								Array.flatMap(group.rows, row =>
									Option.toArray(Option.fromUndefinedOr(flightDestination(screen.selection, row)))
								)
							),
							leading: ui.image(host, {pixel: true, size: 22, source: MARK}),
							rows: Option.match(Option.fromUndefinedOr(quiet), {
								onNone: () =>
									Option.getOrUndefined(
										Option.map(
											Option.fromUndefinedOr(screen.itinerary),
											list => (id: Selection['id'], wide: boolean) => itineraryRows(host, ui, screen, list, wide, id)
										)
									),
								onSome: found =>
									Boolean.match(screen.local, {onFalse: Function.constUndefined, onTrue: () => () => found})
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
							title: 'Trips',
							toolbar: screen.toolbar
						},
						selection: screen.selection,
						sheet,
						workspaceBar: true
					})
				),
			onTrue: () => Layout<never, never>(host, {content: TripsHome(host, screen), sheet})
		}),
		message !== undefined &&
			host.p
				.class('design-boarding-pass-report')
				.attr(
					'role',
					Boolean.match(report === undefined, {
						onFalse: Function.constant('alert'),
						onTrue: Function.constant('status')
					})
				)
				.children(message)
	)
}
