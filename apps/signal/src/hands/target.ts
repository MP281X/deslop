// A top seen from above offers its whole surface. From below the hook
// takes the lip and brings the player down just behind it.
import {Array, MutableHashMap, Number, Option, Predicate, Struct, pipe} from 'effect'

import type {Lip} from './tops.ts'

import {onGrid} from '#rules/hook.ts'
import type {Land} from '#rules/land.ts'
import {clamp, forRange, larger, smaller} from '#rules/math.ts'
import {edgeOf, REACH} from '#rules/roofs.ts'
import {Vec} from '#rules/vector.ts'

const LIP = 0.25
const GRID = 0.5
// The four ways a place on an edge can shift.
const ALONG = [-1, 1, 0, 0]
const INTO = [0, 0, -1, 1]

export type Sighting = {
	readonly eye: Vec
	readonly now: number
	readonly pitch: number
	readonly shows: (at: Vec, options: {readonly kept: boolean}) => boolean
	readonly yaw: number
}
export type Offset = {readonly along: number; readonly depth: number}
export type Pick = Offset & {readonly edge: Lip; readonly score: number; readonly sign: Vec}
export function landing(pick: Offset & {readonly edge: Lip}, land: Land) {
	const to = new Vec().sum(pick.edge.at, pick.edge.line, pick.along).add(pick.edge.out, -pick.depth)
	to.x = onGrid(to.x)
	to.z = onGrid(to.z)
	to.y = onGrid(pick.edge.at.y === pick.edge.height ? pick.edge.at.y : land.floor(to.x, to.z, pick.edge.at.y + 0.6))
	return edgeOf(pick.edge.solid, pick.edge.side, to)
}
export function key(pick: Offset) {
	return Math.floor(pick.along * 4 + 0.5) * 64 + Math.floor(pick.depth * 4 + 0.5)
}

function point(out: Vec, edge: Lip, eye: Vec, along: number, depth: number) {
	const q = eye.y <= edge.at.y + 0.15 ? 0 : depth
	out.sum(edge.at, edge.line, along).add(edge.out, -q)
	const y = edge.height + (edge.at.y - edge.height) * smaller(1, q / edge.wide)
	return out.put(out.x, y, out.z)
}
function depthOf(edge: Lip, eye: Vec) {
	return eye.y > edge.at.y + 0.15 ? larger(LIP, smaller(8, edge.wide * 2 - 0.5)) : LIP
}

export class Gaze {
	readonly look = new Vec()
	private readonly eye = new Vec()
	private readonly here = new Vec()
	private readonly direction = new Vec()
	private readonly last = new Vec()
	private readonly centre = new Vec()
	private readonly trial = new Vec()
	moved = 0
	turned = 0
	start(from: Sighting, here: Vec) {
		const up = from.pitch + 0.14
		this.look.put(Math.sin(from.yaw) * Math.cos(up), Math.sin(up), Math.cos(from.yaw) * Math.cos(up))
		const moved = this.eye.distance(from.eye) > 0.3 || this.here.distance(here) > 0.3
		if (moved) {
			this.moved += 1
			this.eye.set(from.eye)
			this.here.set(here)
		}
		if (moved || this.look.dot(this.last) < 0.9995) {
			this.turned += 1
			this.last.set(this.look)
		}
	}
	turn(at: Vec, eye: Vec) {
		const v = this.direction.difference(at, eye)
		return Math.acos(clamp(v.dot(this.look) / larger(v.length(), 1e-12), -1, 1))
	}
	private relevant(edge: Lip, here: Vec, eye: Vec) {
		const high = edge.at.y - here.y
		if (
			edge.bad === edge.places.length ||
			high < -14 ||
			high > REACH ||
			this.direction.difference(here, edge.at).dot(edge.out) < 0.1
		) {
			return false
		}

		if (
			high < 1.3 &&
			high > -0.5 &&
			Math.hypot(
				larger(0, larger(edge.solid.x0 - here.x, here.x - edge.solid.x1)),
				larger(0, larger(edge.solid.z0 - here.z, here.z - edge.solid.z1))
			) < 2.4
		) {
			return false
		}
		const back = smaller(edge.wide, 4)
		const centre = this.centre.sum(edge.at, edge.out, -back).add(eye, -1)
		return centre.dot(this.look) + edge.end + back >= centre.length() * 0.45
	}
	spot(edge: Lip, eye: Vec, here: Vec, place: Offset) {
		const sign = point(new Vec(), edge, eye, place.along, place.depth)
		const score = this.turn(sign, eye) + Math.hypot(sign.x - here.x, sign.z - here.z) * 0.0004
		return {along: place.along, depth: place.depth, edge, score, sign}
	}
	// The cosine between a place on an edge and the middle of the view.
	private straight(edge: Lip, eye: Vec, along: number, depth: number) {
		const v = point(this.trial, edge, eye, along, depth).add(eye, -1)
		return v.dot(this.look) / v.length()
	}
	// Start at the intersection with the roof plane, then refine along
	// each axis. A pitched roof can move the closest point on both axes.
	nearest(edge: Lip, eye: Vec, here: Vec) {
		if (!this.relevant(edge, here, eye)) return Option.none<Pick>()
		const deep = depthOf(edge, eye)
		const h = eye.y - edge.at.y
		const reach = h > 0.15 && this.look.y < -h / 200 ? -h / this.look.y : 200
		const hit = this.centre.difference(eye, edge.at).add(this.look, reach)
		const best = {along: clamp(hit.dot(edge.line), -edge.end, edge.end), depth: clamp(-hit.dot(edge.out), LIP, deep)}
		const at = {
			by: smaller(4, larger(edge.end, deep - LIP)),
			high: this.straight(edge, eye, best.along, best.depth),
			nth: 0
		}
		while (at.by > 0.1) {
			const along = clamp(best.along + at.by * (ALONG[at.nth] ?? 0), -edge.end, edge.end)
			const depth = clamp(best.depth + at.by * (INTO[at.nth] ?? 0), LIP, deep)
			const next = this.straight(edge, eye, along, depth)
			if (next > at.high + 1e-7) {
				best.along = along
				best.depth = depth
				at.high = next
				at.nth = 0
			} else if (at.nth === 3) {
				at.by *= 0.5
				at.nth = 0
			} else {
				at.nth += 1
			}
		}
		const pick = this.spot(edge, eye, here, best)
		return pick.score < 1.1 ? Option.some(pick) : Option.none<Pick>()
	}
}
// Rank the alternatives only after the closest point fails. Keep failures
// briefly across frames, longer when neither player nor lens has moved.
export class Alternatives {
	private readonly failed = MutableHashMap.empty<number, {readonly moved: number; readonly until: number}>()
	private when = -1
	private places: readonly Pick[] = []
	private next = 0
	skip(pick: Pick, now: number, moved: number) {
		return pipe(
			this.failed,
			MutableHashMap.get(key(pick)),
			Option.exists(one => one.until > now || (one.moved === moved && one.until > now - 2000))
		)
	}
	reject(pick: Pick, until: number, moved: number) {
		MutableHashMap.set(this.failed, key(pick), {moved, until})
		return false
	}
	prepare(edge: Lip, from: Sighting, here: Vec, gaze: Gaze) {
		if (this.when === gaze.turned) return 0
		this.when = gaze.turned
		this.next = 0
		const deep = depthOf(edge, from.eye)
		const across = larger(1, Math.ceil((edge.end * 2) / GRID))
		const rows = Number.increment(Math.ceil((deep - LIP) / GRID))
		const places = Array.empty<Pick>()
		forRange(0, Number.increment(across), i => {
			forRange(0, rows, j => {
				const pick = gaze.spot(edge, from.eye, here, {
					along: -edge.end + (edge.end * 2 * i) / across,
					depth: smaller(deep, LIP + j * GRID)
				})
				if (from.shows(pick.sign, {kept: false})) places[places.length] = pick
			})
		})
		this.places = Array.sortWith(places, Struct.get('score'), Number.Order)
		return across * rows * 0.08
	}
	take(from: Sighting, here: Vec, gaze: Gaze) {
		while (this.next < this.places.length) {
			const pick = this.places[this.next]
			if (Predicate.isNotUndefined(pick) && !this.skip(pick, from.now, gaze.moved)) {
				return gaze.spot(pick.edge, from.eye, here, pick)
			}
			this.next += 1
		}
		return undefined
	}
}
