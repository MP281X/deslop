import {Array, DateTime, Function, Number, Option, Predicate, Schema, String, Struct, pipe} from 'effect'

import {Mount} from 'effect/ui'

import {watch} from './layout.ts'
import {swallow} from './menu.ts'

import {dayOf, inZone, isSameDay} from '#src/shared/format.ts'
import type {Tile, Timeline} from '#src/shared/wall.ts'
import {Hour} from '#src/shared/wall.ts'

const ENDS = ['pointerup', 'pointercancel', 'scroll', 'resize', 'blur', 'visibilitychange', 'focusout']

// Measure the rows once on entry. Only the small overlays change while the pointer moves.
const CompareHours = Mount.makeStream(
	'CompareWallHours',
	{args: {rows: Schema.Array(Schema.Array(Schema.Struct({time: Schema.String, value: Schema.String})))}},
	(node: HTMLElement, args) =>
		watch<never>(() => {
			const state = {at: -1, frame: 0, held: false, source: -1, x: 0, y: 0}
			const rows = Array.fromIterable(node.querySelectorAll<HTMLElement>(':scope > nav > [data-row-link]'))
			const tracks = Array.map(rows, row => row.querySelector(':scope > svg'))
			const marks = Array.map(rows, Struct.get('firstElementChild'))
			function clear() {
				cancelAnimationFrame(state.frame)
				state.frame = 0
				if (state.source < 0) return
				state.source = -1
				state.at = -1
				for (const row of rows) {
					row.removeAttribute('data-clock')
					row.removeAttribute('aria-description')
					row.firstElementChild?.removeAttribute('data-reading')
					row.removeAttribute('data-comparing')
				}
			}
			function show(source: number, x: number, y: number) {
				const track = tracks[source]?.getBoundingClientRect()
				const readings = args.rows[source]
				if (Predicate.isUndefined(track) || Predicate.isUndefined(readings) || Array.isReadonlyArrayEmpty(readings)) {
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
					const boxes = Array.map(rows, (row, index) => ({
						row: row.getBoundingClientRect(),
						track: tracks[index]?.getBoundingClientRect()
					}))
					Array.forEach(rows, (row, index) => {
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
				const active = rows[source]
				if (Predicate.isUndefined(active)) return
				active.style.setProperty('--clock-y', `${y > 62 ? y - 60 : y + 44}px`)
				active.style.setProperty('--clock-x', `${Number.clamp(x, {maximum: innerWidth - 60, minimum: 60})}px`)
				if (at === state.at) return
				state.at = at
				active.dataset['clock'] = readings[at]?.time
				node.style.setProperty('--along-hour', `${(at + 0.5) / readings.length}`)
				Array.forEach(rows, (row, index) => {
					const reading = args.rows[index]?.[at]
					if (Predicate.isUndefined(reading)) return
					row.setAttribute('data-comparing', '')
					row.setAttribute(
						'aria-description',
						`${reading.time}, ${String.isEmpty(reading.value) ? 'No reading' : reading.value}`
					)
					marks[index]?.setAttribute(
						'data-reading',
						String.isNonEmpty(reading.value) ? String.replace(Hour.short(reading.value), '\u00A0', '') : '—'
					)
				})
			}
			function indexOf(event: Event) {
				const row = event.target instanceof Element ? event.target.closest('[data-row-link]') : undefined
				return pipe(
					rows,
					Array.findFirstIndex(item => item === row),
					Option.getOrElse(Function.constant(-1))
				)
			}
			function down(event: PointerEvent) {
				clear()
				state.held = !event.isPrimary
				const source = indexOf(event)
				if (!event.isPrimary || source < 0 || event.button !== 0 || args.rows[source]?.length === 0) return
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
					show(indexOf(event), event.clientX, event.clientY)
				}
			}
			function click(event: MouseEvent) {
				if (state.held) swallow(event)
			}
			function key(event: KeyboardEvent) {
				const source = indexOf(event)
				const track = tracks[source]?.getBoundingClientRect()
				if (Predicate.isUndefined(track) || !Array.contains(['ArrowLeft', 'ArrowRight'], event.key)) {
					clear()
					return
				}
				event.preventDefault()
				const count = args.rows[source]?.length ?? 0
				const delta = event.key === 'ArrowLeft' ? -1 : 1
				const at = state.at < 0 ? Number.decrement(count) : state.at + delta
				show(source, track.left + (track.width * (at + 0.5)) / count, track.top)
			}
			document.addEventListener('pointerdown', down, true)
			node.addEventListener('pointermove', move)
			node.addEventListener('pointerleave', clear)
			node.addEventListener('click', click, true)
			node.addEventListener('keydown', key)
			for (const event of ENDS) addEventListener(event, clear, true)
			return () => {
				document.removeEventListener('pointerdown', down, true)
				node.removeEventListener('pointermove', move)
				node.removeEventListener('pointerleave', clear)
				node.removeEventListener('click', click, true)
				node.removeEventListener('keydown', key)
				for (const event of ENDS) removeEventListener(event, clear, true)
				clear()
			}
		})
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
						time: endIn(
							timeline,
							DateTime.makeUnsafe(
								Number.min(end, (Math.ceil(end / step) - values.length + Number.increment(at)) * step)
							)
						),
						value: Option.getOrElse(value, Function.constant(''))
					}))
				}
			})
		)
	})
}
