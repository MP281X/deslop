import {Component, Mount, UiSchema} from '@effect/ui'
import type {View} from '@effect/ui'

import {Array, Boolean, Filter, Function, Layer, Number, Option, Predicate, Schema, Stream, String, pipe} from 'effect'

import {deleteItem} from '@deslop/components/components'
import type {Components} from '@deslop/components/components'
import type {Absent, ListOptions, PaneLeaf, RowOptions, Selection, SheetOptions} from '@deslop/components/model'
import {spotlight} from '@deslop/components/native/spotlight'
import {colors, styles} from '@deslop/components/styles'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'

import type {TripsScreen} from '#app'
import {layerTrips} from '#reads'

import {TripsReads} from '#board/screen.ts'
import {routeOf} from '#flights/shared.ts'
import {TripsRoute, flightRoute} from '#itinerary/contract.ts'
import type {FlightRow, Itinerary} from '#itinerary/screen.ts'
import type {Hero} from '#itinerary/shared.ts'
import type {BoardingPass} from '#pass/screen.ts'
import {heroStatus} from '#pass/screen.ts'

const CLIP = {overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'} as const

// Trips' pixel-art mark, the luggage on the icon, as the PNG both hosts draw.
export const MARK =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAADUUlEQVR42u2avU8TcRjHP1dJE10LcSA5fEkw0gJDmxgIGDS6NCb+AWwMDBhxQcDFwbhgXMSEGAYGDSuLBE0wSgIJMdKhV6kK+NIiUSMvQYwDNjkH2rNAX2ivP/tr/X2TJvfS3t33k+f53nOXgpKSkpKSkpKSIOm629R1tynr9VWINt/aeg6A6WlMgGh0XpMJgCbSvMfj5eSJagDWN7biIF4gE4gK0Sd4/2EFwAIhW0VoolvA4/Hu2iZbRQg76cDFOhPg+o2rTGzXMzQ4LCUITaTxhCa26wEwjCAzUy+lAqGJNJ4KAEC/z8Glu7NSgKgQaTyTxnuaACwQmcJSJIQKu+ZzNZ4rCKfzCLruFgbBYcd8b3sLWnUdWnWd7QsZ72miq7vTWl/f2OLJ02fCM8Bh+wizozA7mhGE3xmylvt9mU/Z1d1JS9sZa317+5fQHHAU7EhZQPidoazmk+VuPM3CcAdXTplWzpTGJDg7unN7aWoHwFwJ2zrc34y5bwL0TYY1uQGUGAjhzwKygxAPIAcQfmfIGpqy5UUyCDsQ/h2AA4LwO0P4DxCWiaA976lmAPKGIAzAXPAjAL7G4wVtjYTxuQe3S+N9QKEyotDG5QGQBYQo4/IBSANClHF5AcRlroQJPB4rgWeBAoRlIjCLIQf/uRQABUABUAAUAAUgD/VNhrU7ozMlD8DWJDj0LsbnORcAg761XfvSPgWWSQU0xD+WuudcXHj0tewroGHvhtXV7wBUVlYBcOzmFACfbrWVfwtEogsdwAhAc/NZlhbfWvsS+dDb3lJWAIw9lRCIRBcaAW8CRBxKoC9q/SYoM4h8KyAdiH3fS3pXZ6YCUeywtPs+wEiTDUaq22YmEPmq3zjM0mKsaADSGs40PxQCRL9xOFVAG8UCkNcglQ+Ih7998aV5gF3Bm1SJhvQAcgXx/PXO/wZWXTX7jMeD1wsEcgUhzTvBvsmwVqPXmonJ8p6+u9SXFmNEogsdNXpsJMWtOJBvS8oCYN+AdW0sSvjNvj5Pvu1ix7gsALJOlnt6nEIZT+hQkQEcTV7Z3Fx7tfXj5+Xl5QguVxXBYGBvqX9JYfybnQvQJG0Bb41eO1KIHi8VAGlbQpRxWQFw0MlSSUlJSUlJybb+ADW+kYDg1mypAAAAAElFTkSuQmCC'

export const COLUMN = {display: 'flex', flexDirection: 'column'} as const

export const START = {alignItems: 'flex-start', justifyContent: 'flex-start'} as const

export const END = {alignItems: 'flex-end', justifyContent: 'flex-end'} as const

export const ACROSS = {alignItems: 'center', display: 'flex', flexDirection: 'row'} as const

// The pieces the hosts draw differently: the sheet that takes a booking and, on the web, how the detail makes room for the next step on a half-folded screen.
export type TripsUi<H, C, S> = Components<H, C, S> & {
	timeline?: (host: H, pass: BoardingPass, notice: readonly PaneLeaf<C>[]) => PaneLeaf<C>
	ticket?: (host: H, pass: BoardingPass) => PaneLeaf<C>
	booking: (host: H, screen: TripsScreen) => SheetOptions<C>
	measureRoute?: ReturnType<typeof routeMeasure>
	// The boarding pass's parts, with the next step alone above the half fold when there is one.
	posture: (host: H, pass: readonly PaneLeaf<C>[], half?: PaneLeaf<C>) => readonly PaneLeaf<C>[]
	// What went wrong with the last thing asked, over the page.
	stage: (host: H, options: ListOptions<C>, report: string | Absent, tracker: TripsScreen['tracker']) => S
}

// What a value that may be absent draws, as one element or none.
export function present<A, B>(value: A | Absent, draw: (found: A) => B) {
	return Option.toArray(Option.map(Option.fromUndefinedOr(value), draw))
}

// The elements when the condition holds, none when it does not.
export function when<A>(condition: boolean, draw: () => A) {
	return Boolean.match(condition, {onFalse: Array.empty<A>, onTrue: () => [draw()]})
}

// A time at its moment, with the time it was struck through once it moved.
function clock<H, C, S>(host: H, ui: TripsUi<H, C, S>, text: string, moved?: {current: string; was: string}) {
	if (moved === undefined) return ui.text(host, styles.line, text)
	return ui.view(host, {style: {...ACROSS, gap: 6}}, [
		ui.text(host, {...styles.line, textDecorationLine: 'line-through'}, moved.was),
		ui.text(host, styles.line, moved.current)
	])
}

export function dot<H, C, S>(host: H, ui: TripsUi<H, C, S>, colour: string) {
	return ui.view(host, {decorative: true, style: {...styles.dot, backgroundColor: colour}}, [])
}

const Fit = UiSchema.TaggedEnum({Measured: {clips: Schema.Boolean}})

// The normal row's title competes with its trailing figure (or its pair of changed times).
export function routeMeasure(
	measure: (
		node: unknown
	) => Option.Option<{available: Stream.Stream<number>; text: (size: number) => (value: string) => number}>
) {
	return Mount.makeStream(
		'MeasureTripsRoute',
		{
			args: {
				clocks: Schema.Array(Schema.String),
				dot: Schema.Boolean,
				figure: Schema.optional(Schema.String),
				title: Schema.String
			}
		},
		(node: unknown, _initial, changes) =>
			Stream.suspend(() => {
				const metrics = Option.getOrUndefined(measure(node))
				if (metrics === undefined) return Stream.empty
				return pipe(
					Stream.zipLatestWith(metrics.available, changes, (available, args) => {
						const title =
							metrics.text(styles.title.fontSize)(args.title) +
							Boolean.match(args.dot, {
								onFalse: Function.constant(0),
								onTrue: Function.constant(styles.titleLine.gap + styles.dot.width)
							})
						const trailing = Option.match(Option.fromUndefinedOr(args.figure), {
							onNone: () => Number.sumAll(Array.map(args.clocks, metrics.text(styles.line.fontSize))) + 6,
							onSome: value => Number.min(metrics.text(styles.figure.fontSize)(value), available * 0.6)
						})
						return title + styles.rowBody.gap + trailing > available
					}),
					Stream.changes,
					Stream.map(clips => Fit.Measured({clips}))
				)
			})
	)
}

const RouteFit = Component.define({message: Fit, model: Schema.Boolean, name: 'TripsRouteFit'}).make({
	init: Function.constFalse,
	parts: (p, clips) => ({
		clips,
		measure: p.part((el, mount: Mount.Issued<ReturnType<typeof Fit.Measured>, never, unknown, never>) =>
			el.onMount(mount)
		)
	}),
	update: {Measured: (_$, message) => message.clips}
})

// A flight's row uses the airport codes in a split list, and a red chip when the flight is in trouble.
export function flightRow<H, C, S>(
	host: H,
	ui: TripsUi<H, C, S>,
	screen: TripsScreen,
	row: FlightRow,
	options: {wide: boolean; activeId?: string; canDelete?: boolean; fit?: Component.Headless.Parts<typeof RouteFit>}
) {
	const target = row.target
	const title = Boolean.match(options.wide && ui.ticket === undefined, {
		onFalse: () => row.item.title,
		onTrue: () => row.short ?? row.item.title
	})
	return ui.row(host, {
		...Boolean.match(options.fit?.clips === true, {
			onFalse: () => ({
				item: {...row.item, title},
				...(row.moved !== undefined && {trailing: clock(host, ui, row.moved.current, row.moved)})
			}),
			onTrue: () => {
				const subtitle = row.item.problem?.reason ?? row.item.line
				// A clipped route gets the row body to itself, with the clock and countdown underneath it.
				const clockSuffix = / · (\d{2}:\d{2})$/u
				const time = Option.getOrUndefined(Option.map(String.match(clockSuffix)(subtitle), found => found[1]))
				const titleColor = Boolean.match(row.muted, {
					onFalse: Function.constant(colors.ink),
					onTrue: Function.constant(styles.line.color)
				})
				const captionColor = Boolean.match(row.item.problem?.status === 'error', {
					onFalse: Function.constant(styles.line.color),
					onTrue: Function.constant(colors.error)
				})
				return {
					item: {id: row.item.id, line: '', title: ''},
					// The custom content replaces the row's empty lead, including its gap.
					trailing: ui.view(
						host,
						{style: {...COLUMN, flexBasis: '100%', marginLeft: -styles.rowBody.gap, minWidth: 0}},
						[
							ui.view(host, {style: styles.titleLine}, [
								...present(row.item.problem, found => dot(host, ui, colors[found.status])),
								ui.text(host, {...styles.title, ...CLIP, color: titleColor, textAlign: 'left'}, title)
							]),
							ui.view(host, {style: {...ACROSS, alignSelf: 'flex-end', gap: 6}}, [
								...when(row.moved !== undefined || time !== undefined, () => clock(host, ui, time ?? '', row.moved)),
								...when(row.moved === undefined && row.item.trailing !== undefined, () =>
									ui.text(host, styles.figure, row.item.trailing ?? '')
								)
							]),
							ui.text(
								host,
								{...styles.line, ...CLIP, color: captionColor, textAlign: 'left'},
								String.replace(clockSuffix, '')(subtitle)
							)
						]
					)
				}
			}
		}),
		active: target !== undefined && target === options.activeId,
		...(target !== undefined &&
			options.canDelete === true && {
				actions: {
					choose: screen.requestDelete,
					items: [deleteItem(target, screen.pending)],
					label: title,
					swipe: target
				}
			}),
		muted: row.muted,
		...(row.glyph !== undefined && {
			cover: ui.chip(host, {problem: row.item.problem?.status === 'error', symbol: row.glyph})
		}),
		...(target !== undefined && {
			select: (el, event) =>
				screen.selection.select(
					Option.match(Option.fromUndefinedOr(options.fit), {
						onNone: () => el,
						onSome: layout => {
							if (ui.measureRoute === undefined) return el
							return layout.measure(
								el,
								ui.measureRoute({
									clocks: Option.match(Option.fromUndefinedOr(row.moved), {
										onNone: Array.empty<string>,
										onSome: moved => [moved.was, moved.current]
									}),
									dot: row.item.problem !== undefined,
									...(row.moved === undefined && row.item.trailing !== undefined && {figure: row.item.trailing}),
									title
								})
							)
						}
					}),
					event,
					target
				)
		})
	} satisfies RowOptions<C>)
}

export function section<H, C, S>(host: H, ui: TripsUi<H, C, S>, title: string, rows: readonly C[]) {
	return ui.section(host, title, ui.view(host, {}, rows))
}

export function travelNotice<H, C, S>(host: H, ui: TripsUi<H, C, S>, screen: TripsScreen) {
	return when(screen.travelFailed, () => ui.notice(host, 'Couldn’t refresh travel times', screen.reload))
}

// A step said large: its label, its value with what it was struck through, and how long is left.
export function figure<H, C, S>(
	host: H,
	ui: TripsUi<H, C, S>,
	hero: Hero,
	padding: {block: number; inline: number},
	note?: string,
	after: readonly PaneLeaf<C>[] = []
) {
	return ui.view(host, {style: {...COLUMN, gap: 4, paddingBlock: padding.block, paddingInline: padding.inline}}, [
		ui.view(host, {style: styles.titleLine}, [
			...present(heroStatus(hero), found => dot(host, ui, colors[found])),
			ui.text(host, styles.line, hero.label)
		]),
		ui.view(host, {style: {...ACROSS, alignItems: 'baseline', flexWrap: 'wrap', gap: 8}}, [
			ui.text(
				host,
				{
					color: colors.ink,
					fontSize: 34,
					fontWeight: '700',
					lineHeight: 40,
					opacity: Boolean.match(hero.pending, {onFalse: Function.constant(1), onTrue: Function.constant(0.55)})
				},
				hero.value
			),
			...present(Option.getOrUndefined(hero.was), was =>
				ui.text(host, {...styles.line, textDecorationLine: 'line-through'}, was)
			),
			ui.view(host, {style: {...ACROSS, flex: 1, justifyContent: 'flex-end'}}, [ui.text(host, styles.line, hero.right)])
		]),
		...present(note, text => ui.text(host, styles.line, text)),
		...after
	])
}

// What the list shows: the next step large on a narrow list, a section for each trip and for the past, and the way to the airport.
export function itineraryRows<H extends View.HelperBase<never, unknown>, C extends View.Input<never>, S>(
	host: H,
	ui: TripsUi<H, C | View.Child<never>, S>,
	screen: TripsScreen,
	list: Itinerary,
	wide: boolean,
	activeId: Selection['id']
) {
	function rows(items: readonly FlightRow[]) {
		return Array.map(items, row => {
			const options = {...(activeId !== undefined && {activeId}), canDelete: !screen.local, wide}
			// A booked flight keeps the default row until the web has measured its route as clipped.
			if (row.short === undefined || row.target === undefined || ui.measureRoute === undefined) {
				return flightRow(host, ui, screen, row, options)
			}
			return RouteFit(host, {
				key: row.item.id,
				view: fit => {
					const drawn: View.Input<never> = flightRow(host, ui, screen, row, {...options, fit})
					if (Predicate.isNullish(drawn) || drawn === false || Predicate.isString(drawn) || Array.isArray(drawn)) {
						throw new TypeError('A Trips flight row must draw an element')
					}
					return drawn
				}
			})
		})
	}
	return [
		...present(Boolean.match(wide, {onFalse: () => list.hero, onTrue: Function.constUndefined}), hero =>
			figure(host, ui, hero, {block: 12, inline: 6})
		),
		...Array.map(list.trips, (trip, index) =>
			ui.view(host, {key: `${index}`}, [section(host, ui, trip.name, rows(trip.rows))])
		),
		...present(list.airport, found =>
			section(host, ui, '', [
				...rows([found]),
				...Boolean.match(activeId !== undefined && screen.board?.toAirport === true, {
					onFalse: () => travelNotice(host, ui, screen),
					onTrue: Array.empty
				})
			])
		),
		...when(!list.coming, () =>
			ui.view(host, {style: {paddingBlock: 12, paddingInline: 6}}, [ui.caption(host, 'No upcoming flights')])
		),
		...when(Array.isReadonlyArrayNonEmpty(list.past), () =>
			ui.view(host, {key: 'past'}, [section(host, ui, 'Past', rows(list.past))])
		)
	]
}

export function flightRail<C>(options: ListOptions<C>): ListOptions<C> {
	const list = {
		...options.list,
		leading: undefined,
		toolbar: Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(options.list.toolbar), toolbar => ({
				...toolbar,
				actions: Array.map(toolbar.actions, action => {
					if (action.id === 'paste') return {...action, label: 'Add booking', symbol: 'plus' as const}
					return action
				})
			}))
		)
	}
	if (options.detail?.toolbar === undefined) return {...options, list}
	const [links, travel] = pipe(
		options.detail.toolbar.actions,
		Array.flatMap(action =>
			Boolean.match(action.id === 'airport', {onFalse: Array.empty, onTrue: () => action.menu ?? []})
		),
		Array.partition(Filter.fromPredicate(item => item.id === 'ride' || item.id === 'directions'))
	)
	const overflow = [
		...travel,
		...Array.flatMap(options.detail.toolbar.actions, action =>
			Boolean.match(action.id === 'more', {onFalse: Array.empty, onTrue: () => action.menu ?? []})
		)
	]
	return {
		...options,
		detail: {
			...options.detail,
			toolbar: {
				...options.detail.toolbar,
				actions: [
					...Array.filter(options.detail.toolbar.actions, action => action.id !== 'airport' && action.id !== 'more'),
					...Array.map(links, item => ({
						...item,
						symbol: Boolean.match(item.id === 'ride', {
							onFalse: Function.constant('location' as const),
							onTrue: Function.constant('car' as const)
						})
					})),
					...Array.match(overflow, {
						onEmpty: Array.empty,
						onNonEmpty: menu => [{id: 'more', label: 'More', menu, symbol: 'ellipsis' as const}]
					})
				]
			}
		},
		list
	}
}

export const indexed = Layer.provideMerge(
	spotlight(
		TripsRoute,
		Shell,
		isDeniedCause,
		TripsReads.useSync(reads => get => {
			const owner = get(reads.owner)
			if (owner === undefined) return undefined
			return get(reads.boardAtoms(owner))
		}),
		board =>
			Array.map(board.flights, flight => ({id: TripsRoute.print(flightRoute(flight.id)), title: routeOf(flight)}))
	),
	layerTrips
)
