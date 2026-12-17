import {Array, Option, Predicate, Schema, pipe} from 'effect'

import type {WebHost} from '@deslop/components/web/page'

import type {Visitor} from '#presence/contract.ts'
import type {PresenceModel, Viewport} from '#presence/screen.ts'
import {cursorLayout, trailCells} from '#presence/shared.ts'
import {ProfileIcon} from '#profile/view.ts'

export type CursorKind = typeof CursorKind.Type
export const CursorKind = Schema.Literals(['own', 'visitor', 'bot'])

// A visitor's name, after GitHub's mark where they signed in with it; the mark says so to VoiceOver.
export function Name<M>(h: WebHost<M>, person: {readonly github: boolean; readonly name: string}) {
	return (
		// oxlint-disable-next-line @deslop/lint/components-first -- visitors' cursors are drawn on the public page's own stage
		h.span
			// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
			.class('portfolio-name')
			.children(
				// oxlint-disable-next-line @deslop/lint/components-first -- visitors' cursors are drawn on the public page's own stage
				person.github && h.span.attrs({'aria-label': 'GitHub', role: 'img'}).children(ProfileIcon(h, 'github', 14)),
				person.name
			)
	)
}

// A visitor's arrow in their colour.
export function Arrow<M>(h: WebHost<M>) {
	return (
		// oxlint-disable-next-line @deslop/lint/components-first -- visitors' cursors are drawn on the public page's own stage
		h.span
			// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
			.class('portfolio-arrow')
			.children(ProfileIcon(h, 'cursor'))
	)
}

// Visitors use server positions; the hidden system pointer's replacement follows local CSS variables above them.
export function Cursor<M>(h: WebHost<M>, cursor: Visitor, kind: CursorKind, size: Viewport) {
	const layout = cursorLayout(cursor, size)
	const x = `${layout.x}px`
	const y = `${layout.y}px`
	const transform =
		kind === 'own' ? `translate3d(var(--pointer-x, ${x}), var(--pointer-y, ${y}), 0)` : `translate3d(${x}, ${y}, 0)`
	return (
		// oxlint-disable-next-line @deslop/lint/components-first -- visitors' cursors are drawn on the public page's own stage
		h.div
			.key(cursor.id)
			.attr('aria-hidden', 'true')
			// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
			.class('portfolio-cursor', kind, layout.flipped && 'flipped', layout.upward && 'upward')
			.style({'--cursor-color': cursor.color, '--cursor-transform': transform})
			// The visitor's own cursor is the arrow alone: it is where they point, so it needs no name.
			.children(Arrow(h), kind !== 'own' && !layout.over && Name(h, cursor))
	)
}

// Before the first scene and through an outage, show the HUD, never a stale room.
export function PresenceLayer<M>(draw: WebHost<M>, read: PresenceModel['scene'], viewport: Viewport) {
	// Reduce Motion keeps the page still: no visitors' cursors or trails.
	// oxlint-disable-next-line @deslop/lint/components-first -- visitors' cursors are drawn on the public page's own stage
	const stage = draw.div
		// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
		.class('portfolio-stage')
	const scene = Option.getOrUndefined(read)
	if (Predicate.isUndefined(scene)) return stage
	return stage.children(
		// oxlint-disable-next-line @deslop/lint/components-first -- visitors' cursors are drawn on the public page's own stage
		draw.div
			// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
			.class('portfolio-grid'),
		// oxlint-disable-next-line @deslop/lint/components-first -- visitors' cursors are drawn on the public page's own stage
		draw
			.el('svg')
			// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
			.attrs({'aria-hidden': 'true', class: 'portfolio-trails', 'shape-rendering': 'crispEdges'})
			.children(
				Array.map(trailCells(scene.trails, viewport), cell =>
					// oxlint-disable-next-line @deslop/lint/components-first -- visitors' cursors are drawn on the public page's own stage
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
