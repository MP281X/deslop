// The lives, and in a fight the way out of it. The first parry and the first way out are taught once.
import {Function, Number, Option, pipe} from 'effect'

import {Life} from './life.ts'
import type {Marks} from './marks.ts'
import type {Point, Shapes} from './shapes.ts'
import {INK, PALE, Sheet} from './sheet.ts'

import type {Sign} from '#rules/body.ts'
import {clamp, soft} from '#rules/math.ts'

// Everything in points of the screen; nothing where a point lies behind the camera.
export type FightView = {
	// Any point of the floor straight away from the enemy.
	readonly away: Option.Option<Point>
	readonly canStrike: boolean
	// The enemy's feet, raised by 2.65 metres.
	readonly foe: Option.Option<Point>
	// How far I am out of the fight, from 0 to 1.
	readonly free: number
	// The share of the enemy's life that is left.
	readonly hp: number
	// My feet.
	readonly me: Option.Option<Point>
	readonly parries: number
	readonly sign: Option.Option<Sign>
}

export type HandsView = {
	readonly fight: Option.Option<FightView>
	// The share of my life that is left.
	readonly hp: number
}

export class Signs {
	private readonly box = document.createElement('div')
	private by = 1
	private readonly foe: Life
	private free = 0
	private hasParried = false
	private hasRun = false
	private height = 0
	private isOn = false
	private readonly marks: Marks
	private readonly mine: Life
	private parries = 0
	private readonly shapes: Shapes
	private readonly still = matchMedia('(prefers-reduced-motion: reduce)')
	// When the way out shows itself.
	private toldAt = Option.none<number>()
	private top = 0
	private readonly way: Sheet
	private width = 0
	private x = 0
	private y = 0

	constructor(marks: Marks, shapes: Shapes) {
		this.marks = marks
		this.shapes = shapes
		this.box.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none;contain:strict'
		marks.box.before(this.box)
		this.mine = new Life(this.box, {isOver: false})
		this.foe = new Life(this.box, {isOver: true})
		this.way = new Sheet(this.box)
	}

	size(
		density: number,
		screen: {readonly height: number; readonly left: number; readonly top: number; readonly width: number},
		now: number
	) {
		this.by = screen.width > 520 ? 1.2 : 1
		this.width = screen.width
		this.height = screen.height
		this.top = screen.top
		this.mine.size(density, this.by)
		this.foe.size(density, this.by)
		this.way.size(density, 44)
		this.x = screen.left + 17 + this.mine.across
		this.y = screen.top + 17 + this.mine.low - 14
		this.mine.draw(this.x, this.y, now)
	}

	// Once a picture, after the camera moved.
	show(view: HandsView, now: number) {
		this.mine.tell(clamp(view.hp), now)
		this.mine.draw(this.x, this.y, now)
		Option.match(view.fight, {
			onNone: () => {
				this.end(now)
			},
			onSome: fight => {
				this.showFight(fight, now)
			}
		})
	}

	private end(now: number) {
		if (this.isOn) {
			this.isOn = false
			this.marks.canStrike = false
			this.marks.warn(Option.none(), now, {isLesson: false})
			this.foe.hide(220)
			this.way.show(0, 220)
			if (this.free > 0.9) this.hasRun = true
		}
		this.free = 0
	}

	private showFight(fight: FightView, now: number) {
		this.marks.canStrike = fight.canStrike
		const left = clamp(fight.hp)
		if (!this.isOn) {
			this.isOn = true
			this.foe.start(left)
			this.parries = fight.parries
			this.toldAt = Option.none()
		}
		this.foe.tell(left, now)
		Option.match(fight.foe, {
			onNone: () => {
				this.foe.hide(120)
			},
			onSome: at => {
				this.drawFoe(at, fight.free, now)
			}
		})
		if (fight.parries > this.parries) this.hasParried = true
		if (fight.free >= 1) this.hasRun = true
		this.marks.warn(fight.sign, now, {isLesson: Option.contains(fight.sign, 'white') && !this.hasParried})
		this.drawWay(fight, now)
	}

	// Under my own life, never on it, and clear of the page's button at the left edge a third of the way down. It pales as I get away.
	private drawFoe(at: Point, free: number, now: number) {
		const under = 1 - clamp((at[0] - this.foe.across - this.x - this.mine.across - 8) / 40)
		const top = this.top + this.foe.high + 10 + under * (this.mine.low + 14)
		const y = clamp(at[1], top, this.height - 60)
		const left = 56 * (1 - clamp((Math.abs(y / this.height - 0.36) - 0.08) / 0.06))
		const x = clamp(at[0], left + this.foe.across + 6, this.width - this.foe.across - 6)
		this.foe.draw(x, y, now, 1 - 0.7 * clamp(free))
	}

	// At my feet on the side away from the enemy: it lights and grows while I run, and shows itself once when I am losing.
	private drawWay(fight: FightView, now: number) {
		const free = clamp(fight.free)
		const mine: number = this.mine.left
		this.free = free
		if (Option.isNone(this.toldAt) && !this.hasRun && mine > 0 && mine < 0.55) this.toldAt = Option.some(now + 900)
		const age = pipe(
			this.toldAt,
			Option.map(at => now - at),
			Option.filter(since => since > 0 && since < 2700 && !this.hasRun && Option.isNone(fight.sign))
		)
		const told = Option.match(age, {
			onNone: Function.constant(0),
			onSome: since => (this.still.matches ? 0.5 : soft((since % 900) / 900, 0.1, 0.7))
		})
		const part = free > 0.56 ? free : told
		const ends = Option.filter(Option.all([fight.me, fight.away]), () => part !== 0 || Option.isSome(age))
		if (Option.isNone(ends)) this.way.show(0, 160)
		Option.map(ends, points => {
			const [me, away] = points
			this.drawArrow(me, away, part)
		})
	}

	private drawArrow(me: Point, away: Point, part: number) {
		const x = away[0] - me[0]
		const y = away[1] - me[1]
		const long = Math.hypot(x, y)
		const turn = Number.round(Math.atan2(y, x) * 20, 0) / 20
		const size = Number.round(14 + 12 * part, 0) * this.by
		const out = 6 * part * this.by
		const isLit = part > 0.02
		const by = long > 0 ? 1 / long : 1
		this.way.put(
			clamp(me[0] + x * by * (78 * this.by + out), 32, this.width - 32),
			clamp(me[1] + y * by * (36 * this.by + out), 40, this.height - 32)
		)
		this.way.show(1, 80)
		this.way.draw(`${turn} ${size}${isLit}`, () => {
			this.way.cut([
				{fill: isLit ? PALE : INK, path: this.shapes.fixed('jump', {turn: turn + Math.PI / 2, wide: size, x: 0, y: 0})}
			])
		})
	}

	dispose() {
		this.box.remove()
	}
}
