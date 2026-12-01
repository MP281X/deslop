import type {Html} from '@effect/ui/html'

import {Array, Boolean, Function, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import type {Visitor} from '#presence/contract.ts'
import type {PresenceModel, Viewport} from '#presence/screen.ts'
import {trailCells} from '#presence/shared.ts'
import {Icon} from '#profile/view.ts'

// Visitors use server positions; the hidden system pointer's replacement follows local CSS variables above them.
export function Cursor<M>(h: Html.H<M>, cursor: Visitor, own: boolean, size: Viewport) {
	const label = Boolean.match(own, {onFalse: () => cursor.name, onTrue: Function.constant('You')})
	const at = cursor.x * size.width
	// An 8px glyph plus 28px for the icon and padding.
	const width = label.length * 8 + 28
	const left = (size.width - 768) / 2
	const right = (size.width + 768) / 2
	const over = Boolean.match(at < left, {
		onFalse: () => at <= right || at - width < right,
		onTrue: () => at + width > left
	})
	const x = `${at}px`
	const y = `${cursor.y * size.height}px`
	const position = Boolean.match(own, {
		onFalse: () => ({className: 'z-5', transform: `translate3d(${x}, ${y}, 0)`}),
		onTrue: () => ({className: 'z-20', transform: `translate3d(var(--pointer-x, ${x}), var(--pointer-y, ${y}), 0)`})
	})
	return h.div
		.key(cursor.id)
		.attr('aria-hidden', 'true')
		.class('pointer-events-none fixed top-0 left-0 transform-(--cursor-transform)', position.className)
		.style({'--cursor-color': cursor.color, '--cursor-transform': position.transform})
		.children(
			h.div
				.class('flex items-center gap-1', at + width > size.width - 8 && '-translate-x-full flex-row-reverse')
				.children(
					Icon(h, 'cursor', 'size-4 text-(--cursor-color)'),
					!over &&
						h.span
							.class(
								'bg-background text-foreground rounded-none border border-(--cursor-color) px-1.5 py-0.5 text-xs leading-none whitespace-nowrap'
							)
							.children(label)
				)
		)
}

// Before the first scene and through an outage, show the HUD, never a stale room.
export function PresenceLayer<M>(draw: Html.H<M>, read: PresenceModel['scene'], viewport: Viewport) {
	const room = Boolean.match(viewport.width < 640, {
		onFalse: () => viewport,
		onTrue: () => ({height: 104, width: viewport.width})
	})
	const stage = draw.div.class('portfolio-room print:hidden')
	if (!AsyncResult.isSuccess(read)) return stage
	const scene = read.value
	return stage.children(
		draw.div.class('trail-grid pointer-events-none fixed inset-0 z-1 print:hidden'),
		draw
			.el('svg')
			.attrs({
				'aria-hidden': 'true',
				class: 'pointer-events-none fixed inset-0 z-1 size-full print:hidden',
				'shape-rendering': 'crispEdges'
			})
			.children(
				Array.map(trailCells(scene.trails, room), cell =>
					draw
						.el('rect')
						.key(cell.key)
						.attrs({
							fill: cell.fill,
							'fill-opacity': `${cell.opacity}`,
							height: '24',
							width: '24',
							x: `${cell.x}`,
							y: `${cell.y}`
						})
				)
			),
		draw.div.class('contents').children(
			draw.div.class('max-sm:contents mouse:contents hidden').children(
				pipe(
					scene.visitors,
					Array.appendAll(scene.bots),
					Array.filter(cursor => cursor.id !== scene.own),
					Array.map(cursor => Cursor(draw, cursor, false, room))
				)
			)
		)
	)
}
