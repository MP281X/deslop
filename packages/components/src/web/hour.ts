import {Array, DateTime, Effect, Function, Number, Option, Predicate, Schema, Stream, String, pipe} from 'effect'

import {Component, Mount} from 'effect/ui'

import {swallow} from './menu.ts'

import {dayOf, inZone, isSameDay} from '#src/shared/format.ts'
import type {Tile, Timeline} from '#src/shared/wall.ts'
import {Hour} from '#src/shared/wall.ts'

const ENDS = ['pointerup', 'pointercancel', 'scroll', 'resize', 'blur', 'visibilitychange', 'focusout']

const dollars = new Intl.NumberFormat('en', {maximumSignificantDigits: 3, notation: 'compact'})

function listReading(value: string) {
	const text = String.replace(value, '~', '')
	if (!String.startsWith(text, '$') || text.length <= 5) return text
	return Option.match(Number.parse(String.slice(text, 1)), {
		onNone: () => text,
		onSome: amount => `$${dollars.format(amount)}`
	})
}

// Measure the rows once on entry. Only the small overlays change while the pointer moves.
const CompareHours = Mount.make(
	'CompareWallHours',
	{args: {rows: Schema.Array(Schema.Array(Schema.Struct({time: Schema.String, value: Schema.String})))}},
	(node: HTMLElement, initial, changes) =>
		Effect.gen(function* () {
			const state = {at: -1, frame: 0, held: false, source: -1, x: 0, y: 0}
			function current(args: typeof initial) {
				const rows = Array.fromIterable(node.querySelectorAll<HTMLElement>(':scope > nav > [data-row-link]'))
				return {data: args.rows, rows, tracks: Array.map(rows, row => row.querySelector(':scope > svg, [data-day]'))}
			}
			const wall = current(initial)
			const spoken = document.querySelector('[data-wall-reading]')
			function clear() {
				cancelAnimationFrame(state.frame)
				state.frame = 0
				if (state.source < 0) return
				state.source = -1
				state.at = -1
				node.removeAttribute('data-clock')
				if (Predicate.isNotNull(spoken)) spoken.textContent = ''
				for (const row of wall.rows) {
					row.removeAttribute('aria-description')
					row.firstElementChild?.removeAttribute('data-reading')
					row.removeAttribute('data-comparing')
				}
			}
			function show(source: number, x: number, y: number) {
				const track = wall.tracks[source]?.getBoundingClientRect()
				const readings = wall.data[source]
				if (
					Predicate.isUndefined(track) ||
					Predicate.isUndefined(readings) ||
					Array.isReadonlyArrayEmpty(readings) ||
					Predicate.isNotNull(document.querySelector('dialog:modal, :popover-open'))
				) {
					clear()
					return
				}
				const at = Number.clamp(Math.floor(((x - track.left) * readings.length) / track.width), {
					maximum: Number.decrement(readings.length),
					minimum: 0
				})
				if (state.source !== source) {
					clear()
					state.source = source
					const boxes = Array.map(wall.rows, (row, index) => ({
						row: row.getBoundingClientRect(),
						track: wall.tracks[index]?.getBoundingClientRect()
					}))
					Array.forEach(wall.rows, (row, index) => {
						const box = boxes[index]
						if (Predicate.isUndefined(box?.track)) return
						row.style.setProperty('--start', `${box.track.left - box.row.left}px`)
						row.style.setProperty('--length', `${box.track.width}px`)
						row.style.setProperty('--bottom', `${box.row.bottom - box.track.bottom}px`)
						row.style.setProperty(
							'--cursor',
							`${row.hasAttribute('data-beside') ? (box.track.width * 31) / 191 : box.track.height}px`
						)
					})
				}
				const active = wall.rows[source]
				if (Predicate.isUndefined(active)) return
				state.x = x
				state.y = y
				// The double-width lead uses its whole first line for the failure.
				const above = active.hasAttribute('data-wide') ? Number.min(y - 60, track.top - 80) : y - 60
				node.style.setProperty('--clock-y', `${y > 62 ? Number.max(2, above) : y + 44}px`)
				// The name and reading occupy the leading edge of a square tile.
				const clockX = active.hasAttribute('data-beside') ? track.right - 28 : x
				node.style.setProperty('--clock-x', `${Number.clamp(clockX, {maximum: innerWidth - 60, minimum: 60})}px`)
				if (at === state.at) return
				state.at = at
				node.setAttribute('data-clock', readings[at]?.time ?? '')
				node.style.setProperty('--along-hour', `${(at + 0.5) / readings.length}`)
				Array.forEach(wall.rows, (row, index) => {
					const reading = wall.data[index]?.[at]
					if (Predicate.isUndefined(reading)) return
					row.setAttribute('data-comparing', '')
					row.setAttribute(
						'aria-description',
						`${reading.time}, ${String.isEmpty(reading.value) ? 'No reading' : reading.value}`
					)
					const short = String.isNonEmpty(reading.value) ? String.replace(Hour.short(reading.value), '\u00A0', '') : '—'
					const label = row.hasAttribute('data-beside') ? short : listReading(short)
					row.style.setProperty('--characters', `${label.length}`)
					row.firstElementChild?.setAttribute('data-reading', label)
				})
			}
			function indexOf(target: unknown) {
				const row = target instanceof Element ? target.closest('[data-row-link]') : undefined
				return pipe(
					wall.rows,
					Array.findFirstIndex(item => item === row),
					Option.getOrElse(Function.constant(-1))
				)
			}
			function down(event: PointerEvent) {
				clear()
				state.held = !event.isPrimary
				const source = indexOf(event.target)
				if (!event.isPrimary || source < 0 || event.button !== 0 || wall.data[source]?.length === 0) return
				state.x = event.clientX
				state.y = event.clientY
				function wait(now: number) {
					if (now - event.timeStamp < 220) {
						state.frame = requestAnimationFrame(wait)
					} else {
						show(source, state.x, state.y)
						state.held = true
					}
				}
				state.frame = requestAnimationFrame(wait)
			}
			function move(event: PointerEvent) {
				if (state.source >= 0 && state.held && event.buttons !== 0) {
					show(state.source, event.clientX, event.clientY)
				} else if (state.frame !== 0) {
					if (Math.hypot(event.clientX - state.x, event.clientY - state.y) > 10) clear()
				} else if (event.pointerType === 'mouse' && event.buttons === 0) {
					show(indexOf(event.target), event.clientX, event.clientY)
				}
			}
			function click(event: MouseEvent) {
				if (state.held) swallow(event)
			}
			function drag(event: DragEvent) {
				if (state.held) event.preventDefault()
			}
			function end(event: Event) {
				if (state.frame !== 0 && (event.type === 'focusout' || (event.type === 'blur' && event.target !== window))) {
					return
				}
				clear()
			}
			function key(event: KeyboardEvent) {
				// Unmodified arrows navigate the grid; leave browser shortcuts alone.
				if (!event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) {
					clear()
					return
				}
				const source = indexOf(event.target)
				const track = wall.tracks[source]?.getBoundingClientRect()
				if (Predicate.isUndefined(track) || !Array.contains(['ArrowLeft', 'ArrowRight'], event.key)) {
					clear()
					return
				}
				event.preventDefault()
				const count = wall.data[source]?.length ?? 0
				const delta = event.key === 'ArrowLeft' ? -1 : 1
				const at = state.at < 0 ? Number.decrement(count) : state.at + delta
				show(source, track.left + (track.width * (at + 0.5)) / count, track.top)
				if (Predicate.isNotNull(spoken)) spoken.textContent = wall.rows[source]?.getAttribute('aria-description') ?? ''
			}
			document.addEventListener('pointerdown', down, true)
			node.addEventListener('pointermove', move)
			node.addEventListener('pointerleave', clear)
			node.addEventListener('click', click, true)
			node.addEventListener('keydown', key)
			node.addEventListener('dragstart', drag)
			for (const event of ENDS) addEventListener(event, end, true)
			yield* Effect.addFinalizer(
				Function.constant(
					Effect.sync(() => {
						document.removeEventListener('pointerdown', down, true)
						node.removeEventListener('pointermove', move)
						node.removeEventListener('pointerleave', clear)
						node.removeEventListener('click', click, true)
						node.removeEventListener('keydown', key)
						node.removeEventListener('dragstart', drag)
						for (const event of ENDS) removeEventListener(event, end, true)
						clear()
					})
				)
			)
			// A live refresh may replace or reorder links while the pointer is still.
			yield* pipe(
				changes,
				Stream.map(args => {
					const target = wall.rows[state.source]
					if (state.source >= 0) clear()
					const next = current(args)
					wall.rows = next.rows
					wall.tracks = next.tracks
					wall.data = next.data
					if (Predicate.isNotUndefined(target)) show(indexOf(target), state.x, state.y)
				}),
				Stream.runDrain
			)
		}).pipe(Effect.scoped, Effect.as(Component.noop))
)

// An end of the range asked for: its time, after its day once the ends fall on two.
export function endIn(timeline: Timeline, at: DateTime.Utc) {
	const time = inZone(at, 'minute')
	return isSameDay(timeline.from, timeline.to) ? time : `${dayOf(at, timeline.to)} ${time}`
}

// Deploy draws the selected range in clock-aligned slots, not the phone's rolling day.
export function compare(tiles: readonly Tile[]) {
	return CompareHours({
		rows: Array.map(tiles, tile =>
			Option.match(tile.timeline, {
				onNone: () =>
					Array.map(tile.hours, hour => ({
						time: pipe(
							hour.at,
							Option.map(at => inZone(at, 'minute')),
							Option.getOrElse(Function.constant(''))
						),
						value: Option.getOrElse(hour.value, Function.constant(''))
					})),
				onSome: timeline => {
					const values = timeline.charts[0]?.values ?? []
					const end = DateTime.toEpochMillis(timeline.to)
					const step = (end - DateTime.toEpochMillis(timeline.from)) / values.length
					return Array.map(values, (value, at) => ({
						time: endIn(timeline, DateTime.makeUnsafe((Math.ceil(end / step) - values.length + at) * step)),
						value: Option.getOrElse(value, Function.constant(''))
					}))
				}
			})
		)
	})
}
