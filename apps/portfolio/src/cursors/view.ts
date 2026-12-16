import {Array, Number, Option, Predicate, Schema, Struct, pipe} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {passive} from '@deslop/components/web/styles'

import {Visitor} from '#presence/contract.ts'
import type {PresenceModel, Viewport} from '#presence/screen.ts'
import {trailCells} from '#presence/shared.ts'
import {Icon} from '#profile/view.ts'

export type CursorKind = typeof CursorKind.Type
export const CursorKind = Schema.Literals(['own', 'visitor', 'bot'])

export function Name<M>(h: WebHost<M>, person: {readonly github: boolean; readonly name: string}) {
	return h.span.class('portfolio-name').children(person.github && Icon(h, 'github'), person.name)
}

// Visitors use server positions; the hidden system pointer's replacement follows local CSS variables above them.
export function Cursor<M>(h: WebHost<M>, cursor: Visitor, kind: CursorKind, size: Viewport) {
	const at = cursor.x * size.width
	// An 8px glyph plus 28px for the icon and padding.
	const width = cursor.name.length * 8 + (cursor.github ? 45 : 28)
	// The label sits right of the cursor, or left of it near the screen's edge, and hides where it would cover the 768px column.
	const flipped = at + width > size.width - 8
	const start = flipped ? at - width : at
	const over = start < (size.width + 768) / 2 && start + width > (size.width - 768) / 2
	const x = `${at}px`
	const y = `${cursor.y * size.height}px`
	const transform =
		kind === 'own' ? `translate3d(var(--pointer-x, ${x}), var(--pointer-y, ${y}), 0)` : `translate3d(${x}, ${y}, 0)`
	return h.div
		.key(cursor.id)
		.attr('aria-hidden', 'true')
		.class('portfolio-cursor', kind, flipped && 'flipped', over && 'over-column')
		.style({
			...passive,
			'--cursor-color': cursor.color,
			'--cursor-transform': transform,
			alignItems: 'center',
			gap: '0.25rem',
			left: '0',
			top: '0'
		})
		.children(Icon(h, 'cursor'), (!over || kind === 'bot') && Name(h, cursor))
}

// Before the first scene and through an outage, show the HUD, never a stale room.
export function PresenceLayer<M>(draw: WebHost<M>, read: PresenceModel['scene'], viewport: Viewport) {
	// Reduce Motion keeps the page still: no visitors' cursors or trails.
	const stage = draw.div.class('portfolio-stage')
	const scene = Option.getOrUndefined(read)
	if (Predicate.isUndefined(scene)) return stage
	// On a phone the cards cover the room. Give the bots space to move above
	// them, projecting the trail through the same coordinates as its cursor.
	const compact = viewport.width < 1024 && viewport.height >= 64 && viewport.width >= 240
	const lane = (viewport.width - 16) / Number.max(scene.bots.length, 1)
	const bots = Array.map(scene.bots, Struct.get('id'))
	function position(point: Visitor) {
		if (!compact) return point
		const at = Option.getOrUndefined(Array.findFirstIndex(bots, id => id === point.id))
		if (Predicate.isUndefined(at)) return point
		return Visitor.make(
			Struct.assign(point, {
				// Leave room for the label and pointer even when the bots move towards each other.
				x: (8 + lane * at + Number.max(0, lane - 120) * point.x) / viewport.width,
				y: (4 + 36 * point.y) / viewport.height
			})
		)
	}
	return stage.children(
		draw.div.class('portfolio-grid').style({isolation: 'isolate'}),
		draw
			.el('svg')
			.attrs({'aria-hidden': 'true', class: 'portfolio-trails', 'shape-rendering': 'crispEdges'})
			.children(
				Array.map(trailCells(compact ? Array.map(scene.trails, position) : scene.trails, viewport), cell =>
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
		Array.map(scene.bots, cursor => Cursor(draw, position(cursor), 'bot', viewport))
	)
}
