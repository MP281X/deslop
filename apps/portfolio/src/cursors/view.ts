import {Array, Option, Predicate, Schema, pipe} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {passive} from '@deslop/components/web/styles'

import type {Visitor} from '#presence/contract.ts'
import type {PresenceModel, Viewport} from '#presence/screen.ts'
import {cursorLayout, trailCells} from '#presence/shared.ts'
import {Icon} from '#profile/view.ts'

export type CursorKind = typeof CursorKind.Type
export const CursorKind = Schema.Literals(['own', 'visitor', 'bot'])

export function Name<M>(h: WebHost<M>, person: {readonly github: boolean; readonly name: string}) {
	return h.span.class('portfolio-name').children(person.github && Icon(h, 'github'), person.name)
}

// Visitors use server positions; the hidden system pointer's replacement follows local CSS variables above them.
export function Cursor<M>(h: WebHost<M>, cursor: Visitor, kind: CursorKind, size: Viewport) {
	const layout = cursorLayout(cursor, size)
	const x = `${layout.x}px`
	const y = `${layout.y}px`
	const transform =
		kind === 'own' ? `translate3d(var(--pointer-x, ${x}), var(--pointer-y, ${y}), 0)` : `translate3d(${x}, ${y}, 0)`
	return h.div
		.key(cursor.id)
		.attr('aria-hidden', 'true')
		.class('portfolio-cursor', kind, layout.flipped && 'flipped', layout.upward && 'upward')
		.style({
			...passive,
			'--cursor-color': cursor.color,
			'--cursor-transform': transform,
			alignItems: 'center',
			gap: '0.25rem',
			left: '0',
			top: '0'
		})
		.children(Icon(h, 'cursor'), !layout.over && Name(h, cursor))
}

// Before the first scene and through an outage, show the HUD, never a stale room.
export function PresenceLayer<M>(draw: WebHost<M>, read: PresenceModel['scene'], viewport: Viewport) {
	// Reduce Motion keeps the page still: no visitors' cursors or trails.
	const stage = draw.div.class('portfolio-stage')
	const scene = Option.getOrUndefined(read)
	if (Predicate.isUndefined(scene)) return stage
	return stage.children(
		draw.div.class('portfolio-grid').style({isolation: 'isolate'}),
		draw
			.el('svg')
			.attrs({'aria-hidden': 'true', class: 'portfolio-trails', 'shape-rendering': 'crispEdges'})
			.children(
				Array.map(trailCells(scene.trails, viewport), cell =>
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
		pipe(
			scene.visitors,
			Array.filter(cursor => cursor.id !== scene.own),
			Array.map(cursor => Cursor(draw, cursor, 'visitor', viewport))
		),
		Array.map(scene.bots, cursor => Cursor(draw, cursor, 'bot', viewport))
	)
}
