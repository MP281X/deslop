import {MutableRef, Number, Option, Predicate, pipe} from 'effect'

import type {Aim, Aimed} from './aim.ts'
import type {Signs} from './chalk.ts'
import type {Edges} from './glass.ts'
import type {Lens} from './lens.ts'
import type {Dot} from './strokes.ts'

// The chalk on a hold and the grip under the thumb share a target. If they
// meet on the right, draw just one grip; either place still takes the touch.
import {hand} from '#menu/settings.ts'
import type {Fighter} from '#rules/fighter.ts'
import {clamp, larger, smaller} from '#rules/math.ts'
import type {Hold} from '#rules/roofs.ts'
import {Vec} from '#rules/vector.ts'

const SLANT = -0.35
const TOUCH = 64
const CLEAR = 104

function low(height: number) {
	return smaller(340, height * 0.46)
}

function distance(a: Dot, b: Dot) {
	return Math.hypot(a.x - b.x, a.y - b.y)
}

// Stay clear of the life bar and both thumb zones, even if the edge
// itself lies outside or behind the lens.
function stay(point: Vec, lens: Lens, thumb: Dot, clear: number) {
	const p = lens.project(point, {absolute: true})
	const bottom = lens.high - low(lens.high) - 22
	const x = clamp(p.x, lens.left + 44, lens.wide - lens.right - 44)
	const corner =
		!Number.between(x, {maximum: lens.wide - lens.right - 200, minimum: lens.left + 200}) || p.y > lens.high - 90
	const border = p.far <= 0.1 || (corner && p.y > bottom)
	const y = larger(border ? bottom : p.y, lens.top + (x < lens.left + 222 ? 58 : 26))
	const at = {x, y}
	if (distance(at, thumb) < clear) {
		at.x = thumb.x + (hand.left ? 1 : -1) * Math.sqrt(larger(0, clear * clear - (y - thumb.y) ** 2))
	}
	return {at, moved: p.far <= 0.1 || distance(at, p) > 1}
}

function along(lens: Lens, p: Vec, x: number, z: number) {
	const a = lens.project(new Vec(p.x - x * 0.4, p.y, p.z - z * 0.4))
	const b = lens.project(new Vec(p.x + x * 0.4, p.y, p.z + z * 0.4))
	if (a.far <= 0.1 || b.far <= 0.1) return 0
	const angle = Math.atan2(b.y - a.y, b.x - a.x)
	if (angle > Math.PI / 2) return angle - Math.PI
	return angle < -Math.PI / 2 ? angle + Math.PI : angle
}

type Seen = {readonly at: Vec; readonly key: number; readonly kind: string; readonly side: number}

export class Grab {
	held = false
	private aimed = Option.none<Aimed>()
	private down = Option.none<Hold>()
	private aim = Option.none<Aim>()
	private flying = false
	private readonly edges: () => Edges
	private readonly keys = MutableRef.make(0)
	private sign = Option.none<Seen>()
	private shared = false
	private target = Option.none<Dot>()

	constructor(edges: () => Edges) {
		this.edges = edges
	}

	get place() {
		const edges = this.edges()
		return {x: hand.left ? edges.left + 74 : edges.wide - edges.right - 74, y: edges.high - low(edges.high) - 64}
	}

	touch(at: Dot) {
		if (Option.isNone(this.aimed) && !this.flying) return false
		if (distance(at, this.place) > TOUCH && !Option.exists(this.target, one => distance(one, at) <= TOUCH)) {
			return false
		}
		this.down = Option.map(this.aimed, aimed => aimed.hold)
		this.held = true
		return true
	}

	press() {
		this.held = true
		const current = Option.map(this.aimed, aimed => aimed.hold)
		const down = Option.getOrUndefined(this.down)
		if (
			Predicate.isNotUndefined(down) &&
			!Option.contains(current, down) &&
			Option.exists(this.aim, aim => aim.still(down))
		) {
			return this.down
		}
		return current
	}

	leave() {
		this.down = Option.none()
		this.held = false
	}

	see(me: Fighter, aim: Aim, from: Parameters<Aim['look']>[0]) {
		this.flying = me.hook.flying
		this.aim = Option.some(aim)
		this.aimed = me.hook.available && !me.act.hauls ? aim.look(from) : Option.none()
	}

	write(
		me: Fighter,
		lens: Lens,
		options: {readonly at: number; readonly quiet: boolean; readonly still: boolean},
		signs: Signs
	) {
		const mark = pipe(
			this.aimed,
			Option.filter(() => !me.act.hauls),
			Option.map(aimed => this.grip(aimed, lens, options, signs))
		)
		if (Option.isNone(mark)) {
			this.sign = Option.none()
			if (!me.act.hauls) this.shared = false
		}
		this.target = Option.map(mark, grip => grip.at)
		signs.put(0, mark, options.at)
		const show = !options.quiet && !this.shared && (Option.isSome(mark) || me.act.hauls)
		signs.put(
			1,
			show ? Option.some({angle: SLANT, at: this.place, held: this.held, key: 0}) : Option.none(),
			options.at
		)
	}

	private grip(aimed: Aimed, lens: Lens, options: {readonly quiet: boolean}, signs: Signs) {
		const thumb = this.place
		const first = stay(aimed.sign, lens, thumb, 0)
		const foe = aimed.hold.who >= 0
		const one =
			!options.quiet &&
			!foe &&
			first.at.x > lens.wide / 2 !== hand.left &&
			distance(first.at, thumb) < (this.shared ? 160 : 130)
		this.shared = one
		const spot = one ? first : stay(aimed.sign, lens, thumb, CLEAR)
		const angle = foe ? SLANT : along(lens, aimed.sign, aimed.hold.out.z, -aimed.hold.out.x)
		Option.map(this.aim, aim => {
			for (const scratch of aim.others) {
				const next = stay(scratch.pick.at, lens, thumb, CLEAR)
				if (!next.moved && distance(next.at, spot.at) > 70) {
					signs.faint({
						angle: along(lens, scratch.pick.at, scratch.pick.edge.line.x, scratch.pick.edge.line.z),
						at: next.at
					})
				}
			}
		})
		const edge = aimed.below ? 'wall' : 'roof'
		const kind = spot.moved ? 'border' : edge
		return {
			angle,
			at: spot.at,
			held: one && this.held,
			key: this.key(aimed.hold, foe ? `enemy${aimed.hold.who}` : kind)
		}
	}

	private key(hold: Hold, kind: string) {
		const old = Option.getOrUndefined(this.sign)
		const rise = kind === 'wall' ? 0 : hold.at.y - (old?.at.y ?? 0)
		const key =
			Predicate.isNotUndefined(old) &&
			old.kind === kind &&
			old.side === hold.side &&
			(hold.who >= 0 || Math.hypot(hold.at.x - old.at.x, rise, hold.at.z - old.at.z) < 1.5)
				? old.key
				: MutableRef.incrementAndGet(this.keys)
		this.sign = Option.some({at: hold.at, key, kind, side: hold.side})
		return key
	}
}
