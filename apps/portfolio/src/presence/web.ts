import {Array, Effect, MutableRef, Option, Predicate} from 'effect'

import {AtomRegistry} from 'effect/reactivity'
import {Component, Mount} from 'effect/ui'

import {MoveVisitor} from './contract.ts'
import {ownColorAtom, ownCursorAtom, roomAtom} from './screen.ts'
import {appendTrails, movingPoints, roomPosition, trailCells} from './shared.ts'
import type {Pass, Point} from './shared.ts'

// One surface behind the glass. Local ink goes down inside the input event, before the room hears about it.
export const Trails = Mount.make(
	'Portfolio/Trails',
	{},
	Effect.fnUntraced(function* (node: unknown) {
		if (!(node instanceof HTMLCanvasElement)) return Component.noop
		const canvas = node
		const registry = yield* AtomRegistry.AtomRegistry
		const signal = yield* Effect.abortSignal
		const options = {passive: true, signal}
		const surface = canvas.getContext('2d')
		const page = canvas.closest('main')
		if (Predicate.isNull(surface) || Predicate.isNull(page)) return Component.noop
		const context = surface
		const reduced = matchMedia('(prefers-reduced-motion: reduce)')
		const contact = MutableRef.make(Option.none<Point>())
		const previous = MutableRef.make<readonly Point[]>([])
		const ink = MutableRef.make<readonly Pass[]>([])
		const animation = MutableRef.make(0)
		function lift() {
			MutableRef.set(contact, Option.none())
		}
		function paint(cells: readonly Pass[], now: number) {
			for (const cell of cells) {
				context.globalAlpha = 1 - (now - cell.at) / 1000
				context.fillStyle = cell.color
				context.fillRect(cell.x, cell.y, 24, 24)
			}
		}
		function follow(points: Parameters<typeof roomPosition>[0]) {
			Option.match(roomPosition(points, canvas), {
				onNone: lift,
				onSome: position => {
					if (!reduced.matches) {
						const point = {...position, color: registry.get(ownColorAtom), id: 'own'}
						const now = performance.now()
						const cells = trailCells(MutableRef.get(contact), point, canvas, now)
						MutableRef.set(contact, Option.some(point))
						paint(cells, now)
						MutableRef.set(ink, Array.takeRight([...MutableRef.get(ink), ...cells], 1024))
					}
					registry.set(ownCursorAtom, Option.some(MoveVisitor.make(position)))
				}
			})
		}
		function touch(event: TouchEvent) {
			follow(Array.fromIterable(event.touches))
		}
		function draw() {
			const now = performance.now()
			const points = movingPoints(registry.get(roomAtom), performance.timeOrigin + now)
			MutableRef.set(ink, appendTrails(MutableRef.get(ink), MutableRef.get(previous), points, {at: now, size: canvas}))
			MutableRef.set(previous, points)
			context.clearRect(0, 0, canvas.width, canvas.height)
			paint(MutableRef.get(ink), now)
			MutableRef.set(animation, requestAnimationFrame(draw))
		}
		// A mobile toolbar can change the viewport during a pan. Keep the last contact in CSS pixels, like the ink.
		function resize() {
			if (canvas.width === innerWidth && canvas.height === innerHeight) return
			MutableRef.update(
				contact,
				Option.map(point => ({
					...point,
					x: (point.x * canvas.width) / innerWidth,
					y: (point.y * canvas.height) / innerHeight
				}))
			)
			canvas.width = innerWidth
			canvas.height = innerHeight
		}
		function reset() {
			cancelAnimationFrame(MutableRef.get(animation))
			resize()
			context.clearRect(0, 0, canvas.width, canvas.height)
			lift()
			MutableRef.set(previous, [])
			MutableRef.set(ink, [])
			if (!document.hidden && !reduced.matches) draw()
		}
		page.addEventListener(
			'pointermove',
			event => {
				if (event.pointerType !== 'touch') follow([event])
			},
			options
		)
		// Safari cancels the pointer when a pan starts, not the underlying touch.
		page.addEventListener(
			'pointerleave',
			event => {
				if (event.pointerType !== 'touch') lift()
			},
			options
		)
		page.addEventListener('touchstart', touch, options)
		page.addEventListener('touchmove', touch, options)
		page.addEventListener('touchend', lift, options)
		page.addEventListener('touchcancel', lift, options)
		addEventListener('blur', lift, options)
		addEventListener('resize', resize, options)
		reduced.addEventListener('change', reset, options)
		document.addEventListener('visibilitychange', reset, options)
		signal.addEventListener('abort', () => {
			cancelAnimationFrame(MutableRef.get(animation))
		})
		reset()
		return Component.noop
	})
)
