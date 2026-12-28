import {MutableRef, Number, Option, Predicate, pipe} from 'effect'

import type {Aim, Aimed} from './aim.ts'
import type {Signs} from './chalk.ts'
import type {CordStrokes} from './cord.ts'
import type {Edges} from './glass.ts'
import type {Lens} from './lens.ts'
import type {Dot} from './strokes.ts'

// The chalk on a hold and the grip under the thumb share a target. If they
// meet on the right, draw just one grip; either place still takes the touch.
import {hand} from '#menu/settings.ts'
import type {Fighter} from '#rules/fighter.ts'
import {smaller} from '#rules/math.ts'
import type {Hold} from '#rules/roofs.ts'
import {Vec} from '#rules/vector.ts'

const SLANT = -0.35
const TOUCH = 64
function low(height: number) {
	return smaller(340, height * 0.46)
}

function distance(a: Dot, b: Dot) {
	return Math.hypot(a.x - b.x, a.y - b.y)
}

// Do not point at anything hidden behind a thumb, the life bar or the frame.
export function visible(lens: Lens, point: Vec, options: {readonly kept: boolean; readonly quiet: boolean}) {
	const at = lens.project(point)
	const k = options.kept ? 12 : 0
	const corner =
		!options.quiet && !Number.between(at.x, {maximum: lens.wide - lens.right - 200, minimum: lens.left + 200})
	return (
		at.far >= 0.3 &&
		at.x > lens.left + 44 - k &&
		at.x < lens.wide - lens.right - 44 + k &&
		at.y > lens.top + (at.x < lens.left + 222 ? 84 : 52) - k &&
		at.y < lens.high - (corner ? low(lens.high) + 22 : 90) + k
	)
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
	private down = Option.none<Aimed>()
	private last = Option.none<Aimed>()
	private seenAt = -1e9
	private request = Option.none<{readonly mark: Aimed; readonly start: number}>()
	dry = false
	private aim = Option.none<Aim>()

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

	private seen() {
		return performance.now() - this.seenAt < 200 ? this.last : this.aimed
	}
	touch(at: Dot) {
		const mark = this.seen()
		if (
			distance(at, this.place) > TOUCH &&
			(Option.isNone(mark) || !Option.exists(this.target, one => distance(one, at) <= TOUCH))
		) {
			return false
		}
		this.down = mark
		this.held = true
		return true
	}
	press() {
		const mark = this.held ? this.down : this.seen()
		this.held = true
		this.dry = Option.isNone(mark)
		const start = performance.now()
		this.request = Option.map(mark, one => ({mark: one, start}))
		return this.retry(start)
	}
	retry(at: number) {
		return Option.flatMap(this.request, one => {
			const age = at - one.start
			const hold = Option.flatMap(this.aim, aim => aim.pressed(one.mark, age))
			if (Option.isSome(hold) || age > 1200) {
				this.request = Option.none()
				this.dry = Option.isNone(hold)
			}
			return hold
		})
	}
	leave() {
		this.down = Option.none()
		this.held = false
	}
	clear() {
		this.leave()
		this.request = Option.none()
		this.aimed = Option.none()
		this.last = Option.none()
		this.target = Option.none()
	}
	see(me: Fighter, aim: Aim, from: Parameters<Aim['look']>[0]) {
		if (me.dead || !Option.contains(this.aim, aim)) this.clear()
		this.aim = Option.some(aim)
		this.aimed = me.act.hauls ? Option.none() : aim.look(from)
		if (Option.isSome(this.aimed)) {
			this.last = this.aimed
			this.seenAt = performance.now()
		}
	}
	write(
		me: Fighter,
		lens: Lens,
		options: {readonly at: number; readonly quiet: boolean; readonly still: boolean},
		brush: {readonly chalk: Signs; readonly cords: CordStrokes}
	) {
		const rim = pipe(
			this.aimed,
			Option.map(mark => (mark.hold.who >= 0 ? mark.hold.to : mark.sign)),
			Option.orElse(() => me.hook.landing),
			Option.map(to =>
				brush.cords.ring(to, options.at, {
					foe: Option.match(this.aimed, {onNone: () => me.hook.who >= 0, onSome: mark => mark.hold.who >= 0}),
					still: options.still
				})
			)
		)
		const mark = pipe(
			this.aimed,
			Option.filter(() => !me.act.hauls),
			Option.map(aimed => this.grip(aimed, lens, options, rim))
		)
		if (Option.isNone(mark)) {
			this.sign = Option.none()
			if (!me.act.hauls) this.shared = false
		}
		if (Option.isSome(mark)) this.target = Option.map(mark, grip => grip.at)
		brush.chalk.put(0, mark, options.at)
		const show = !options.quiet && !this.shared && (Option.isSome(mark) || me.act.hauls)
		brush.chalk.put(
			1,
			show ? Option.some({angle: SLANT, at: this.place, held: this.held, key: 0}) : Option.none(),
			options.at
		)
	}

	private grip(aimed: Aimed, lens: Lens, options: {readonly quiet: boolean}, rim: Option.Option<Vec>) {
		const at = lens.project(aimed.sign, {absolute: true})
		const foe = aimed.hold.who >= 0
		if (!foe) {
			Option.map(rim, top => {
				at.y = lens.project(top, {absolute: true}).y - 23
			})
		}
		this.shared = !options.quiet && distance(at, this.place) < (this.shared ? 160 : 130)
		return {
			angle: foe ? SLANT : along(lens, aimed.sign, aimed.hold.out.z, -aimed.hold.out.x),
			at,
			held: this.shared && this.held,
			key: this.key(aimed.hold, foe ? `enemy${aimed.hold.who}` : 'roof')
		}
	}
	private key(hold: Hold, kind: string) {
		const old = Option.getOrUndefined(this.sign)
		const rise = hold.at.y - (old?.at.y ?? 0)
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
