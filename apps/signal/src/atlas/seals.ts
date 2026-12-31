// Hand-drawn Sketchbook Atlas shrine seals, explored visibility, overlap layout and tap hit-testing.
import {Array, Filter, MutableHashMap, MutableHashSet, Number, Option, Order, Predicate, Schema, pipe} from 'effect'

import {REACH, address} from './trail.ts'
import type {Footprint, Trail} from './trail.ts'

import {INK, RED, WHITE} from '#menu/ink.ts'
import {canvasOf} from '#menu/pen.ts'
import type {Pen} from '#menu/pen.ts'
import {isBoss} from '#rules/encounter.ts'
import {encounterAt} from '#rules/land.ts'
import type {Land} from '#rules/land.ts'
import {forRange} from '#rules/math.ts'
import {SETTLEMENTS} from '#rules/settlements.ts'
import {FIELD, fieldAt} from '#rules/watershed.ts'

const SEPIA = '#463329'
// Which of them keeps its place when two would overlap.
const RANKS = {beaten: 1, cleared: 0, sealed: 2} as const

export const SEAL_SIZE = 56
export const SEAL_HALF = SEAL_SIZE / 2
// Inside the watercolor reveal edge (REACH - 3) so seals appear on painted ground, never bare fog.
export const SEAL_REVEAL = REACH - 5
// Comfortable touch hit radius around a drawn seal badge, and smaller fallback around its offset anchor.
export const SEAL_HIT = 26
export const ANCHOR_HIT = 14

const OFFSETS = [
	Math.PI / 4,
	-Math.PI / 4,
	(3 * Math.PI) / 4,
	(-3 * Math.PI) / 4,
	0,
	Math.PI / 2,
	Math.PI,
	-Math.PI / 2
] as const

export type AtlasView = {readonly scale: number; readonly x: number; readonly z: number}
export type Viewport = {readonly height: number; readonly width: number}
// A shrine still closed, one that is open to travel to, or the ground of a boss somebody has beaten.
const Sign = Schema.Literals(['beaten', 'cleared', 'sealed'])
export type Seal = {readonly key: number; readonly sign: typeof Sign.Type; readonly x: number; readonly z: number}
export type PlacedSeal = Seal & {
	readonly ax: number
	readonly ay: number
	readonly offset: boolean
	readonly vx: number
	readonly vy: number
}

export type SealStamps = Readonly<Record<typeof Sign.Type, HTMLCanvasElement>> & {
	readonly active: HTMLCanvasElement
	readonly rejected: HTMLCanvasElement
}

const byPriority: Order.Order<Seal> = Order.make((a, b) => {
	const rank = RANKS[a.sign] - RANKS[b.sign]
	if (rank !== 0) return rank < 0 ? -1 : 1
	return Number.Order(a.key, b.key)
})

export function isRevealed(marks: Option.Option<readonly Footprint[]>, x: number, z: number) {
	const reach2 = SEAL_REVEAL * SEAL_REVEAL
	return Option.exists(marks, points => Array.some(points, mark => (mark.x - x) ** 2 + (mark.z - z) ** 2 <= reach2))
}

export function exploredSeals(
	land: Land,
	trail: Trail,
	view: AtlasView,
	viewport: Viewport,
	clearedKeys: readonly number[]
): readonly Seal[] {
	const clearedSet = MutableHashSet.fromIterable(clearedKeys)
	const radius = Math.hypot(viewport.width, viewport.height) / (2 * view.scale) + FIELD
	// Only a boss leaves the key of its own ground, a shrine that of its site. Look at the address first: to ask who
	// lives in a field far away costs a survey.
	const beaten = pipe(
		clearedKeys,
		Array.filter(key => {
			const at = fieldAt(key)
			const away = Math.hypot((at.i + 0.5) * FIELD - view.x, (at.j + 0.5) * FIELD - view.z)
			return key < land.encounters.length || away <= radius
		}),
		Array.flatMap(key => {
			const fight = encounterAt(land, key)
			if (Predicate.isUndefined(fight) || !isBoss(fight)) return []
			const x: number = fight.at.x
			const z: number = fight.at.z
			const page = address(Math.floor(x / FIELD), Math.floor(z / FIELD))
			if (Math.hypot(x - view.x, z - view.z) > radius) return []
			if (!isRevealed(MutableHashMap.get(trail.pages, page), x, z)) return []
			return [{key, sign: 'beaten', x, z} satisfies Seal]
		})
	)
	const found = Array.empty<Seal>()
	Option.getOrUndefined(land.country)?.nearby(view.x, view.z, radius, site => {
		if (!SETTLEMENTS[site.kind].trial) return
		const page = address(Math.floor(site.x / FIELD), Math.floor(site.z / FIELD))
		if (!isRevealed(MutableHashMap.get(trail.pages, page), site.x, site.z)) return
		const sign = MutableHashSet.has(clearedSet, site.key) ? 'cleared' : 'sealed'
		found[found.length] = {key: site.key, sign, x: site.x, z: site.z}
	})
	return [...found, ...beaten]
}

type Obstacle = {readonly r: number; readonly x: number; readonly y: number}

function blockedBy(occupied: readonly Obstacle[], x: number, y: number) {
	return Array.findFirst(occupied, item => Math.hypot(x - item.x, y - item.y) < item.r)
}

function inside(viewport: Viewport, x: number, y: number) {
	return Math.abs(x) <= viewport.width / 2 - 26 && Math.abs(y) <= viewport.height / 2 - 26
}

export function layoutSeals(
	seals: readonly Seal[],
	view: AtlasView,
	viewport: Viewport,
	player: Footprint
): readonly PlacedSeal[] {
	const halfW = viewport.width / 2 + 48
	const halfH = viewport.height / 2 + 48
	const visible = pipe(
		seals,
		Array.sort(byPriority),
		Array.filter(seal => {
			const ax = (seal.x - view.x) * view.scale
			const ay = (seal.z - view.z) * view.scale
			return Math.abs(ax) <= halfW && Math.abs(ay) <= halfH
		})
	)
	const occupied: Obstacle[] = [{r: 26, x: (player.x - view.x) * view.scale, y: (player.z - view.z) * view.scale}]
	// Paint uncleared seals first so cleared travel seals sit cleanly on top.
	const [cleared, uncleared] = pipe(
		visible,
		Array.map(seal => {
			const ax = (seal.x - view.x) * view.scale
			const ay = (seal.z - view.z) * view.scale
			const chosen = Option.match(blockedBy(occupied, ax, ay), {
				onNone: () => ({offset: false, vx: ax, vy: ay}),
				onSome: obstacle => {
					const dx = ax - obstacle.x
					const dy = ay - obstacle.y
					const away = Math.hypot(dx, dy) > 1 ? Math.atan2(dy, dx) : -Math.PI / 4
					const angles = [away, ...OFFSETS]
					return Option.match(
						pipe(
							[28, 42] as const,
							Array.flatMap(dist =>
								Array.map(angles, angle => ({vx: ax + Math.cos(angle) * dist, vy: ay + Math.sin(angle) * dist}))
							),
							Array.findFirst(
								spot => inside(viewport, spot.vx, spot.vy) && Option.isNone(blockedBy(occupied, spot.vx, spot.vy))
							)
						),
						{
							onNone: () => ({offset: true, vx: ax + Math.cos(away) * 28, vy: ay + Math.sin(away) * 28}),
							onSome: spot => ({offset: true, vx: spot.vx, vy: spot.vy})
						}
					)
				}
			})
			occupied[occupied.length] = {r: 24, x: chosen.vx, y: chosen.vy}
			return {...seal, ax, ay, offset: chosen.offset, vx: chosen.vx, vy: chosen.vy} satisfies PlacedSeal
		}),
		Array.partition(Filter.fromPredicate(seal => seal.sign === 'cleared'))
	)
	return [...uncleared, ...cleared]
}

function sealScore(seal: PlacedSeal, x: number, y: number) {
	const badge = Math.hypot(x - seal.vx, y - seal.vy)
	if (badge <= SEAL_HIT) return badge
	if (!seal.offset) return Infinity
	const anchor = Math.hypot(x - seal.ax, y - seal.ay)
	return anchor <= ANCHOR_HIT ? anchor + 4 : Infinity
}

export function pickClearedSeal(placed: readonly PlacedSeal[], x: number, y: number): Option.Option<PlacedSeal> {
	return Array.reduce(placed, {distance: Infinity, seal: Option.none<PlacedSeal>()}, (current, seal) => {
		if (seal.sign !== 'cleared') return current
		const score = sealScore(seal, x, y)
		return score < current.distance ? {distance: score, seal: Option.some(seal)} : current
	}).seal
}

function arcPath(cx: number, cy: number, radius: number, from: number, to: number, steps: number) {
	const path = Array.empty<number>()
	forRange(0, Number.increment(steps), index => {
		const angle = from + ((to - from) * index) / steps
		path[path.length] = cx + Math.cos(angle) * radius
		path[path.length] = cy + Math.sin(angle) * radius
	})
	return path
}

function fillCircle(pen: Pen, x: number, y: number, r: number, style: string) {
	const ctx: CanvasRenderingContext2D = pen.g
	ctx.beginPath()
	ctx.arc(x, y, r, 0, Math.PI * 2)
	ctx.fillStyle = style
	// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Canvas path fill.
	ctx.fill()
}

function fillPoly(pen: Pen, points: readonly (readonly [number, number])[], style: string) {
	const first = points[0]
	if (Predicate.isUndefined(first)) return
	const ctx: CanvasRenderingContext2D = pen.g
	ctx.beginPath()
	ctx.moveTo(first[0], first[1])
	for (const point of Array.drop(points, 1)) ctx.lineTo(point[0], point[1])
	ctx.closePath()
	ctx.fillStyle = style
	// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Canvas path fill.
	ctx.fill()
}

export function makeSealStamps(): SealStamps {
	const c = SEAL_HALF

	// Uncleared shrine seal: weathered sepia stone archway & hollow unlit diamond in a broken ink ring.
	const sealed = canvasOf(SEAL_SIZE, SEAL_SIZE)
	sealed.reset(109)
	fillCircle(sealed, c, c, 15.8, '#fbf6eae8')
	fillCircle(sealed, c, c, 13.6, '#8f725030')
	fillCircle(sealed, c + 1.6, c + 1.8, 10.2, '#62483124')
	sealed.line(arcPath(c, c, 13.4, -0.35, Math.PI - 0.52, 14), 2, SEPIA, 0.06)
	sealed.line(arcPath(c, c, 13.4, Math.PI - 0.14, Math.PI * 2 - 0.72, 14), 2, SEPIA, 0.06)
	// Stepped altar plinth, tapered steles and curved stone lintel.
	sealed.line([18.4, 34.4, 37.6, 34.4], 2.1, SEPIA)
	sealed.line([20.2, 31.8, 35.8, 31.8], 1.7, SEPIA)
	sealed.line([22.4, 31.8, 23.1, 22.3], 2.1, INK)
	sealed.line([33.6, 31.8, 32.9, 22.3], 2.1, INK)
	sealed.line([18.8, 22.7, 28, 20.6, 37.2, 22.7], 2.3, INK)
	// Unlit hollow diamond inside the gate.
	fillPoly(
		sealed,
		[
			[28, 24.4],
			[31.1, 27.6],
			[28, 30.8],
			[24.9, 27.6]
		],
		'#fbf2da'
	)
	sealed.line([28, 24.4, 31.1, 27.6, 28, 30.8, 24.9, 27.6, 28, 24.4], 1.5, SEPIA)
	// Fine sketchbook hatching ticks on the shaded rim.
	sealed.line([34.5, 34.8, 37.4, 32], 1.1, SEPIA)
	sealed.line([32.6, 37.4, 36.2, 34.4], 1.1, SEPIA)

	// Cleared shrine seal: radiant vermilion & ochre compass-ring wax seal with lit spark core.
	const cleared = canvasOf(SEAL_SIZE, SEAL_SIZE)
	cleared.reset(211)
	fillCircle(cleared, c, c, 19.2, '#fbf6eaf2')
	fillPoly(
		cleared,
		[
			[c, c - 22.4],
			[c + 3.8, c - 16],
			[c - 3.8, c - 16]
		],
		WHITE
	)
	fillPoly(
		cleared,
		[
			[c, c + 22.4],
			[c + 3.8, c + 16],
			[c - 3.8, c + 16]
		],
		WHITE
	)
	fillPoly(
		cleared,
		[
			[c - 22.4, c],
			[c - 16, c - 3.8],
			[c - 16, c + 3.8]
		],
		WHITE
	)
	fillPoly(
		cleared,
		[
			[c + 22.4, c],
			[c + 16, c - 3.8],
			[c + 16, c + 3.8]
		],
		WHITE
	)
	fillCircle(cleared, c, c, 16.4, '#e2431e34')
	fillCircle(cleared, c, c, 11.8, '#e39a3b4f')
	// Hand-inked outer compass ring & warm inner hairline.
	cleared.line(arcPath(c, c, 15.4, 0, Math.PI * 2, 28), 2.3, SEPIA)
	cleared.line(arcPath(c, c, 11.4, 0, Math.PI * 2, 22), 1.1, '#90332199', 0.08)
	// Four cardinal waypoint notches.
	cleared.line([c, c - 14, c, c - 20.6], 2.2, SEPIA)
	cleared.line([c, c + 14, c, c + 20.6], 2.2, SEPIA)
	cleared.line([c - 14, c, c - 20.6, c], 2.2, SEPIA)
	cleared.line([c + 14, c, c + 20.6, c], 2.2, SEPIA)
	// Lit vermilion diamond seal with shaded & sunlit facets matching the hero arrow palette.
	fillPoly(
		cleared,
		[
			[c, c - 10.6],
			[c + 8.6, c],
			[c, c + 10.6],
			[c - 8.6, c]
		],
		RED
	)
	cleared.line([c, c - 9.4, c - 7.3, c, c, c + 9.4], 1.8, '#903321')
	cleared.line([c + 0.6, c - 9.2, c + 7.2, c - 0.5], 1.8, '#ffbe82')
	cleared.line([c, c - 10.6, c + 8.6, c, c, c + 10.6, c - 8.6, c, c, c - 10.6], 2.1, SEPIA)
	// Bright four-point bone spark at the heart of the cleared seal.
	fillPoly(
		cleared,
		[
			[c, c - 4.8],
			[c + 2.3, c],
			[c, c + 4.8],
			[c - 2.3, c]
		],
		WHITE
	)
	cleared.line([c - 3.6, c, c + 3.6, c], 1.4, WHITE)

	// A beaten boss: its bowed horns and brow in ink on a torn ring, struck through once.
	const beaten = canvasOf(SEAL_SIZE, SEAL_SIZE)
	beaten.reset(521)
	fillCircle(beaten, c, c, 17.4, '#fbf6eaf2')
	fillCircle(beaten, c, c, 14.6, '#46332926')
	beaten.line(arcPath(c, c, 15.6, -0.5, Math.PI * 0.62, 14), 2.2, SEPIA, 0.07)
	beaten.line(arcPath(c, c, 15.6, Math.PI * 0.74, Math.PI * 1.38, 14), 2.2, SEPIA, 0.07)
	beaten.line([c - 4.5, c - 1.1, c - 9.5, c - 3, c - 11, c - 9.5], 2.8, INK)
	beaten.line([c + 4.5, c - 1.1, c + 9.5, c - 3, c + 11, c - 9.5], 2.8, INK)
	fillPoly(
		beaten,
		[
			[c - 6.6, c - 3],
			[c + 6.6, c - 3],
			[c + 4.4, c + 6],
			[c, c + 10],
			[c - 4.4, c + 6]
		],
		INK
	)
	beaten.line([c - 3.9, c + 0.9, c - 1.5, c + 2.2], 1.6, WHITE)
	beaten.line([c + 3.9, c + 0.9, c + 1.5, c + 2.2], 1.6, WHITE)
	beaten.line([c - 13, c + 11, c + 13, c - 10], 3, RED)

	// Active/hover ring stamped around a hovered or travelling cleared seal.
	const active = canvasOf(SEAL_SIZE, SEAL_SIZE)
	active.reset(313)
	active.line(arcPath(c, c, 21.4, 0, Math.PI * 2, 32), 2.1, RED, 0.1)
	active.line([c - 17, c - 17, c - 14.2, c - 14.2], 1.5, RED)
	active.line([c + 17, c - 17, c + 14.2, c - 14.2], 1.5, RED)
	active.line([c - 17, c + 17, c - 14.2, c + 14.2], 1.5, RED)
	active.line([c + 17, c + 17, c + 14.2, c + 14.2], 1.5, RED)

	// Subtle brief brush cross when travel is blocked/offline (zero modal or text clutter).
	const rejected = canvasOf(SEAL_SIZE, SEAL_SIZE)
	rejected.reset(419)
	rejected.line([c - 10, c - 10, c + 10, c + 10], 3.2, SEPIA)
	rejected.line([c + 10, c - 10, c - 10, c + 10], 3.2, RED)

	return {
		active: active.g.canvas,
		beaten: beaten.g.canvas,
		cleared: cleared.g.canvas,
		rejected: rejected.g.canvas,
		sealed: sealed.g.canvas
	}
}
