// Computer players. reader: sees a blow, needs `delay`, then gives its answer. masher: every button, looks at nothing. The two friends hold their shields up for you.
import {Array, Number, Option, Predicate, Schema, pipe} from 'effect'

import {clamp, fx, fz, hyp2, rx, rz, wrap} from './math.ts'
import type {ActionKind} from './moves.ts'
import {IDLE_INPUT} from './sim.ts'
import type {Ball, Fighter, FighterInput, Sim} from './sim.ts'

import type {BlowKind, BlowSpec} from '#bosses/boss.ts'
import {ANSWER} from '#bosses/doorman.ts'
import {HALF} from '#places/place.ts'

export type SkillSpec = {
	readonly air: number
	readonly delay: number
	readonly friend: boolean
	readonly know: number
	readonly links: number
	readonly mash: boolean
	readonly parry: number
	readonly spread: number
}

export type SkillName = typeof SkillName.Type
export const SkillName = Schema.Literals(['beginner', 'friend', 'good', 'masher', 'reader'])

export const SKILL: Readonly<Record<SkillName, SkillSpec>> = {
	beginner: {air: 0.55, delay: 0.35, friend: false, know: 0.5, links: 2, mash: false, parry: 0, spread: 0.08},
	friend: {air: 0, delay: 0.25, friend: true, know: 0.35, links: 0, mash: false, parry: 0, spread: 0.05},
	good: {air: 0.95, delay: 0.2, friend: false, know: 0.95, links: 8, mash: false, parry: 0.3, spread: 0.03},
	masher: {air: 0, delay: 0.25, friend: false, know: 0, links: 0, mash: true, parry: 0, spread: 0.05},
	reader: {air: 0.8, delay: 0.25, friend: false, know: 0.8, links: 6, mash: false, parry: 0.15, spread: 0.05}
}

type Plan = {readonly did: boolean; readonly e: number; readonly know: boolean; readonly parry: Option.Option<boolean>}

type BlowContext = {
	readonly ans: string
	readonly danger: boolean
	readonly later: number
	readonly left: number
	readonly right: number
}

function moveDir(yaw: number, scale = 1) {
	return {mx: fx(yaw) * scale, mz: fz(yaw) * scale}
}

function makeInput(
	fields: {
		readonly brace?: boolean
		readonly mx?: number
		readonly mz?: number
		readonly press?: readonly ActionKind[]
		readonly run?: boolean
	} = {}
) {
	return {
		brace: fields.brace ?? false,
		hold: false,
		mx: fields.mx ?? 0,
		mz: fields.mz ?? 0,
		press: fields.press ?? [],
		run: fields.run ?? false
	} satisfies FighterInput
}

function nonZeroSign(value: number, fallback: number) {
	const sign = Math.sign(value)
	return sign === 0 ? fallback : sign
}

function pickMashAction(roll: number) {
	if (roll < 0.42) return 'light' as const
	if (roll < 0.6) return 'heavy' as const
	if (roll < 0.78) return 'dodge' as const
	if (roll < 0.92) return 'jump' as const
	return 'rope' as const
}

function blowLaterDelay(b: BlowSpec, dist: number, ang: number) {
	if (Predicate.isNotUndefined(b.arc)) return clamp((b.arc - ang) / b.arc / 2) * b.dur
	if (Predicate.isNotUndefined(b.speed)) return Number.max(0, dist - 2) / b.speed
	return 0
}

function isBlowDangerous(b: BlowSpec, dist: number, forward: number, right: number) {
	if (b.ring) return dist < 6.5
	if (Predicate.isNotUndefined(b.speed)) return Math.abs(right) < 1.8
	if (Predicate.isNotUndefined(b.arc)) return dist < Number.increment(b.len)
	return forward > -1 && forward < b.len + 0.8 && Math.abs(right) < 1.7
}

export class Brain {
	readonly me: Fighter
	readonly o: SkillSpec
	readonly side: number
	readonly sim: Sim
	private a: Option.Option<number> = Option.none()
	private at2 = 0
	private cutter = false
	private cuts = 0
	private goNow = false
	private job = ''
	private next = 0
	private plan: Option.Option<Plan> = Option.none()
	private seen = ''
	private up = false
	private wait = 0
	private want = 1

	constructor(sim: Sim, me: Fighter, spec: SkillSpec) {
		this.sim = sim
		this.me = me
		this.o = spec
		this.side = me.id % 2 === 1 ? -1 : 1
	}

	private get isMine() {
		return Option.contains(this.sim.boss.tgt, this.me)
	}

	private get isBossOpen() {
		return this.sim.boss.open > 0
	}

	private get isBossKnee() {
		return this.sim.boss.s === 'reel' && this.sim.boss.how === 'knee'
	}

	private markPlanDid(plan: Plan) {
		this.plan = Option.some({...plan, did: true})
	}

	private tryHit(a: ActionKind, cooldown: number) {
		if (this.next >= 0) return Array.empty<ActionKind>()
		this.next = cooldown
		return Array.of<ActionKind>(a)
	}

	private mash(dt: number) {
		this.at2 -= dt
		if (this.at2 < 0) {
			this.at2 = 0.3 + this.sim.R() * 0.6
			this.a = this.sim.R() < 0.65 ? Option.none() : Option.some(this.sim.R() * 6.28)
		}
		const to = Math.atan2(this.sim.boss.x - this.me.x, this.sim.boss.z - this.me.z)
		const y = Option.getOrElse(this.a, () => to)
		this.next -= dt
		const press: readonly ActionKind[] = this.next < 0 ? this.rollMashPress() : []
		return makeInput({...moveDir(y), press})
	}

	private rollMashPress() {
		this.next = 0.09 + this.sim.R() * 0.09
		return Array.of<ActionKind>(pickMashAction(this.sim.R()))
	}

	think(dt: number) {
		return this.avoidFriendSwing(this.applyWallJump(this.choose(dt)))
	}

	private applyWallJump(chosen: FighterInput) {
		if (
			this.me.ground &&
			this.me.s === 'free' &&
			hyp2(chosen.mx, chosen.mz) > 0.3 &&
			this.sim.time - this.me.wallT < 0.05 &&
			!this.o.mash &&
			Array.isReadonlyArrayEmpty(chosen.press)
		) {
			return {...chosen, press: ['jump'] as const}
		}
		return chosen
	}

	// Nobody swings through a friend on purpose.
	private avoidFriendSwing(chosen: FighterInput) {
		const swinging = chosen.press[0] === 'light' || chosen.press[0] === 'heavy'
		if (
			this.o.mash ||
			!swinging ||
			Option.exists(this.sim.ball, b => Option.contains(b.to, this.me)) ||
			this.sim.boss.s === 'blow'
		) {
			return chosen
		}
		const aimYaw = hyp2(chosen.mx, chosen.mz) > 0.2 ? Math.atan2(chosen.mx, chosen.mz) : this.me.yaw
		if (
			Option.isNone(Array.findFirst(this.sim.people, q => this.isFriendInSwingArc(q, aimYaw))) ||
			this.sim.R() >= 0.85
		) {
			return chosen
		}
		this.next = Number.max(this.next, 0.08)
		const sidestep = this.me.ground ? moveDir(aimYaw + this.side * 1.2, 0.7) : {mx: chosen.mx, mz: chosen.mz}
		return {...chosen, ...sidestep, press: [] as const}
	}

	private isFriendInSwingArc(q: Fighter, aimYaw: number) {
		if (q === this.me || q.s === 'down' || q.s === 'brace' || Math.abs(q.y - this.me.y) >= 1.4) return false
		return (
			hyp2(q.x - this.me.x, q.z - this.me.z) < Number.increment(this.me.long) &&
			Math.abs(wrap(Math.atan2(q.x - this.me.x, q.z - this.me.z) - aimYaw)) < 1.1
		)
	}

	private choose(dt: number) {
		if (this.me.s === 'down' || this.sim.won || this.sim.lost) {
			this.plan = Option.none()
			return IDLE_INPUT
		}
		if (this.o.mash) return this.mash(dt)
		this.next -= dt
		const dx = this.sim.boss.x - this.me.x
		const dz = this.sim.boss.z - this.me.z
		const dist = hyp2(dx, dz)
		const to = Math.atan2(dx, dz)
		if (this.sim.boss.s === 'blow') {
			const blowInput = Option.map(Option.all([this.sim.boss.b, this.sim.boss.k]), pair =>
				this.chooseBlow(pair[0], pair[1], dx, dz, dist, to)
			)
			if (Option.isSome(blowInput)) return Option.getOrElse(blowInput, () => IDLE_INPUT)
		}
		return Option.getOrElse(this.chooseNonBlow(dt, dist, to), () => this.chooseOrbit(dist, to))
	}

	private chooseBlow(b: BlowSpec, bk: BlowKind, dx: number, dz: number, dist: number, to: number) {
		const plan = this.ensureBlowPlan(bk)
		if (this.sim.boss.t < this.o.delay) return makeInput(moveDir(to + this.side * 1.4, 0.4))
		const ctx = this.blowContext(b, bk, dx, dz, dist)
		const resolvedPlan = Option.isSome(plan.parry) ? plan : this.decidePlanParry(plan, bk)
		if (Option.contains(resolvedPlan.parry, true) && this.isMine) {
			return this.chooseParry(resolvedPlan, ctx, to)
		}
		if (!resolvedPlan.did && this.me.ground) {
			const response = this.chooseBlowAnswer(resolvedPlan, b, ctx, dist, to)
			if (Option.isSome(response)) return Option.getOrElse(response, () => IDLE_INPUT)
		}
		if (!ctx.danger && Predicate.isUndefined(b.speed) && !resolvedPlan.did && this.isMine && dist > 6) {
			return makeInput(moveDir(to, 0.5))
		}
		return IDLE_INPUT
	}

	private decidePlanParry(plan: Plan, bk: BlowKind) {
		const next: Plan = {...plan, parry: Option.some(!this.o.friend && bk !== 'slide' && this.sim.R() < this.o.parry)}
		this.plan = Option.some(next)
		return next
	}

	private ensureBlowPlan(bk: BlowKind) {
		const key = `${bk}${this.sim.boss.i}|${this.sim.stats.blows}`
		if (this.seen !== key) {
			this.seen = key
			this.plan = Option.some({
				did: false,
				e: Number.decrement(this.sim.R() + this.sim.R()) * this.o.spread,
				know: this.sim.R() < this.o.know || (this.o.friend && this.sim.lesson < 3),
				parry: Option.none()
			})
		}
		return Option.getOrElse(this.plan, () => ({did: true, e: 0, know: false, parry: Option.none()}))
	}

	private blowContext(b: BlowSpec, bk: BlowKind, dx: number, dz: number, dist: number) {
		const forward = -dx * fx(this.sim.boss.yaw) - dz * fz(this.sim.boss.yaw)
		const right = -dx * rx(this.sim.boss.yaw) - dz * rz(this.sim.boss.yaw)
		return {
			ans: Option.exists(this.sim.boss.trick, q => q.kind === 'quick') ? 'aside' : ANSWER[bk],
			danger: isBlowDangerous(b, dist, forward, right),
			later: blowLaterDelay(b, dist, Math.atan2(right, forward)),
			left: b.tell - this.sim.boss.t,
			right
		} satisfies BlowContext
	}

	private chooseParry(plan: Plan, ctx: BlowContext, to: number) {
		if (!ctx.danger && ctx.left > 0.25) return makeInput(moveDir(to, 0.6))
		if (ctx.left + ctx.later - plan.e > 0.1 || plan.did) return IDLE_INPUT
		this.markPlanDid(plan)
		const mate = Array.findFirst(
			this.sim.people,
			x => x !== this.me && x.s !== 'down' && hyp2(x.x - this.me.x, x.z - this.me.z) < 11
		)
		return makeInput({
			...(Option.isSome(mate) && this.sim.R() < 0.7
				? Option.match(mate, {
						onNone: () => moveDir(to, 0.1),
						onSome: m => moveDir(Math.atan2(m.x - this.me.x, m.z - this.me.z), 0.35)
					})
				: moveDir(to, 0.1)),
			press: ['light']
		})
	}

	private chooseBlowAnswer(plan: Plan, b: BlowSpec, ctx: BlowContext, dist: number, to: number) {
		const remaining = ctx.left + ctx.later - plan.e
		const known = this.chooseKnownBlowAnswer(plan, ctx, dist, to, remaining)
		if (Option.isSome(known)) return known
		const window = ctx.ans === 'aside' || ctx.ans === 'hand' ? 0.3 : 0.13
		if (ctx.danger && remaining <= window) {
			this.markPlanDid(plan)
			return Option.some(
				makeInput({
					...moveDir(Predicate.isUndefined(b.arc) ? this.outwardDodgeYaw(plan, ctx.right) : to),
					press: ['dodge']
				})
			)
		}
		return Option.none()
	}

	private chooseKnownBlowAnswer(plan: Plan, ctx: BlowContext, dist: number, to: number, remaining: number) {
		if (!plan.know) return Option.none()
		if (
			ctx.ans === 'rope' &&
			(this.isMine || !this.o.friend) &&
			ctx.left > 0.1 &&
			this.sim.boss.t > this.o.delay + 0.3 + (plan.e + 0.1) &&
			this.me.ropeWait < 0
		) {
			this.markPlanDid(plan)
			return Option.some(makeInput({...moveDir(to, 0.2), press: ['rope']}))
		}
		if (ctx.ans === 'jump' && ctx.danger) return this.answerJump(plan, to, remaining)
		if (ctx.ans === 'spring' && this.isMine) return this.answerSpring(plan, dist, to, remaining)
		if (ctx.ans === 'through' && this.isMine) return this.answerThrough(plan, to, remaining)
		return Option.none()
	}

	private answerJump(plan: Plan, to: number, remaining: number) {
		if (remaining > 0.24) return Option.some(IDLE_INPUT)
		this.markPlanDid(plan)
		return Option.some(makeInput({...moveDir(to, 0.15), press: ['jump']}))
	}

	private answerSpring(plan: Plan, dist: number, to: number, remaining: number) {
		if (remaining <= 0.13) {
			this.markPlanDid(plan)
			return Option.some(makeInput({...moveDir(to, 0.3), press: ['jump']}))
		}
		return Option.some(dist > 3.6 ? makeInput(moveDir(to, 0.7)) : IDLE_INPUT)
	}

	private answerThrough(plan: Plan, to: number, remaining: number) {
		if (remaining > 0.12) return Option.some(IDLE_INPUT)
		this.markPlanDid(plan)
		return Option.some(makeInput({...moveDir(to), press: ['dodge']}))
	}

	private outwardDodgeYaw(plan: Plan, right: number) {
		const fallbackSide = right >= 0 ? 1 : -1
		const sideDir = Option.match(this.sim.boss.trick, {
			onNone: () => fallbackSide,
			onSome: trick => (trick.kind === 'side' && plan.know ? -trick.side : fallbackSide)
		})
		return Math.atan2(rx(this.sim.boss.yaw) * sideDir, rz(this.sim.boss.yaw) * sideDir)
	}

	private chooseNonBlow(dt: number, dist: number, to: number) {
		return pipe(
			this.chooseRescue(),
			Option.orElse(() => this.choosePickup()),
			Option.orElse(() => this.chooseFoe()),
			Option.orElse(() => this.chooseBall()),
			Option.orElse(() => this.chooseRoleAction(dt, dist, to))
		)
	}

	private chooseRescue() {
		if (this.isBossOpen && !this.o.friend) return Option.none()
		return pipe(
			this.sim.people,
			Array.findFirst(q => q !== this.me && q.s === 'down' && q.t > 0.6),
			Option.map(target => {
				const a = Math.atan2(target.x - this.me.x, target.z - this.me.z)
				return hyp2(target.x - this.me.x, target.z - this.me.z) > 1.6
					? makeInput(moveDir(a))
					: makeInput({...moveDir(a, 0.3), press: this.tryHit('light', 0.34)})
			})
		)
	}

	private choosePickup() {
		if (
			this.isBossOpen ||
			this.sim.boss.s === 'blow' ||
			this.me.weapon !== 'bare' ||
			Array.isReadonlyArrayEmpty(this.sim.items)
		) {
			return Option.none()
		}
		const best = Array.reduce(
			this.sim.items,
			{dist: 1e9, item: Option.none<{readonly x: number; readonly z: number}>()},
			(acc, it) => {
				if (Option.isNone(it.k)) return acc
				const d = hyp2(it.x - this.me.x, it.z - this.me.z)
				return d < acc.dist ? {dist: d, item: Option.some(it)} : acc
			}
		)
		return Option.map(best.item, it =>
			best.dist > 1.1
				? makeInput({...moveDir(Math.atan2(it.x - this.me.x, it.z - this.me.z)), run: true})
				: makeInput({press: this.tryHit('take', 0.6)})
		)
	}

	private chooseFoe() {
		if (this.isBossOpen || !this.me.ground) return Option.none()
		const limit = this.sim.boss.s === 'blow' ? 2.6 : 5
		return pipe(
			this.sim.foes,
			Array.findFirst(f => f.s !== 'down' && hyp2(f.x - this.me.x, f.z - this.me.z) < limit),
			Option.map(f => {
				const a = Math.atan2(f.x - this.me.x, f.z - this.me.z)
				const d = hyp2(f.x - this.me.x, f.z - this.me.z)
				if (f.wind > 0 && f.wind < 0.2 && d < 2.6 && this.sim.R() < 0.3) {
					return makeInput({...moveDir(a + 1.57 * this.side), press: this.tryHit('dodge', 0.5)})
				}
				if (d > 1.7) return makeInput(moveDir(a))
				return makeInput({...moveDir(a, 0.3), press: this.tryHit('light', 0.3)})
			})
		)
	}

	private chooseBall() {
		return Option.flatMap(this.sim.ball, ball =>
			Option.contains(ball.to, this.me) ? Option.some(this.respondToBall(ball)) : Option.none()
		)
	}

	private respondToBall(ball: Ball) {
		if (!this.o.friend && this.o.know <= 0) return IDLE_INPUT
		const meFighter = Array.findFirst(this.sim.people, q => q === this.sim.me && q !== this.me)
		const decided =
			ball.seen === ball.n
				? {back: ball.back, ok: ball.ok}
				: this.sim.recordBallDecision({
						back: Option.isSome(meFighter) && ball.n < 3 && this.sim.R() < 0.6,
						ok: this.sim.R() < 0.92,
						seen: ball.n
					})
		const dir =
			decided.back && Option.isSome(meFighter)
				? Option.match(meFighter, {
						onNone: () => ({mx: 0, mz: 0}),
						onSome: target => moveDir(Math.atan2(target.x - this.me.x, target.z - this.me.z), 0.35)
					})
				: {mx: 0, mz: 0}
		const press = decided.ok && ball.dur - ball.t < 0.11 ? this.tryHit('light', 0.4) : []
		return makeInput({...dir, press})
	}

	private chooseRoleAction(dt: number, dist: number, to: number) {
		if (this.o.friend) return this.chooseFriend(dist, to)
		return this.play(dt, dist, to)
	}

	private chooseFriend(dist: number, to: number) {
		if (
			this.sim.boss.s === 'reel' &&
			this.sim.boss.how === 'yank' &&
			this.sim.boss.openT > 0.2 &&
			this.me.ropeWait < 0 &&
			this.me.id === 1
		) {
			return Option.some(makeInput({...moveDir(to, 0.3), press: this.tryHit('rope', 1)}))
		}
		if (this.sim.boss.how === 'knee' && this.isBossOpen) return Option.some(this.friendOnKnee(dist, to))
		if (!this.me.ground) return Option.some(makeInput(moveDir(to + Math.PI, 0.6)))
		if (this.isBossOpen || (!this.isMine && this.sim.boss.s === 'blow')) {
			return Option.some(this.friendPositionOrBrace(to))
		}
		return Option.none()
	}

	private friendOnKnee(dist: number, to: number) {
		if (!this.sim.o.equal && this.sim.boss.openT <= 0.9) return IDLE_INPUT
		return makeInput({...moveDir(to, dist > 2.2 ? 1 : 0.3), press: dist < 2.6 ? this.tryHit('light', 0.4) : []})
	}

	private friendPositionOrBrace(to: number) {
		const y = this.sim.boss.yaw + this.side * 1.9
		const tx = this.sim.boss.x + fx(y) * 2.3
		const tz = this.sim.boss.z + fz(y) * 2.3
		const key = `${this.sim.stats.blows}`
		if (this.job !== key) {
			this.job = key
			this.cutter = this.sim.R() < 0.4
		}
		if (hyp2(tx - this.me.x, tz - this.me.z) > 0.8) {
			return makeInput(moveDir(Math.atan2(tx - this.me.x, tz - this.me.z)))
		}
		if (this.cutter) return makeInput({...moveDir(to, 0.3), press: this.tryHit('light', 0.5)})
		return makeInput({brace: true})
	}

	private chooseOrbit(dist: number, to: number) {
		if (!this.me.ground) return makeInput(moveDir(to + Math.PI, 0.3))
		const far = this.o.friend ? 6 : 4.2
		const orbitYaw = to + this.side * 1.45 + clamp((far - dist) * 0.35, -1.2, 1.2) * this.side
		if (Math.abs(this.me.x) > HALF - 2 || Math.abs(this.me.z) > HALF - 2) {
			return makeInput(moveDir(Math.atan2(-this.me.x, -this.me.z), 0.7))
		}
		return makeInput(moveDir(orbitYaw, 0.65))
	}

	// He fights on while you cut: go where the door is not, a few cuts, or up and stay up. None: nothing to do now.
	private play(dt: number, dist: number, to: number) {
		if (this.sim.boss.s === 'wait' || this.sim.boss.s === 'turn') return Option.none()
		if (!this.me.ground) {
			return Option.some(Option.getOrElse(this.playAirDodge(), () => this.playAirChain(dist, to)))
		}
		return this.playGround(dt, dist, to)
	}

	private playAirDodge() {
		if (
			!this.isMine ||
			this.sim.boss.s !== 'blow' ||
			!Option.exists(this.plan, q => q.know) ||
			this.me.airDodge ||
			this.me.s !== 'free'
		) {
			return Option.none()
		}
		return Option.flatMap(this.sim.boss.b, b => {
			const left = b.tell - this.sim.boss.t
			const y = this.sim.boss.yaw + this.side * 1.57
			if (
				!b.ring &&
				!Option.contains(this.sim.boss.k, 'shove') &&
				left < 0.16 &&
				left > -0.05 &&
				this.sim.boss.t > this.o.delay
			) {
				return Option.some(makeInput({...moveDir(y), press: ['dodge']}))
			}
			if (left < 0.5 && this.sim.boss.t > this.o.delay) return Option.some(makeInput(moveDir(y, 0.8)))
			return Option.none()
		})
	}

	private playAirChain(dist: number, to: number) {
		if (this.me.chain.n >= this.want && !this.isBossKnee) return IDLE_INPUT
		const left = Array.filter(['head', 'arm', 'body', 'leg'] as const, k => !this.me.did(`cut ${k}`))
		if (
			this.me.s === 'free' &&
			(Array.isArrayNonEmpty(left) || this.isBossKnee) &&
			dist < 4.6 &&
			this.next < 0 &&
			this.me.air > 0.12
		) {
			if (this.sim.R() < this.o.air) {
				return makeInput({...moveDir(to, 0.3), press: this.tryHit('light', 0.24 + this.sim.R() * 0.12)})
			}
			this.next = 0.25
			return IDLE_INPUT
		}
		if (Array.isArrayEmpty(left) || this.me.vy < 0) return this.playAirSpring()
		return IDLE_INPUT
	}

	private playAirSpring() {
		const best = Array.reduce(
			this.sim.springs(this.me),
			{dist: 1e9, spring: Option.none<{readonly at: readonly [number, number, number]}>()},
			(acc, q) => {
				if (this.me.did(q.k) || q.at[1] >= this.me.y + 0.6) return acc
				const d = hyp2(q.at[0] - this.me.x, q.at[2] - this.me.z)
				return d < acc.dist ? {dist: d, spring: Option.some(q)} : acc
			}
		)
		return Option.match(best.spring, {
			onNone: () =>
				hyp2(this.sim.boss.bones.hc[0] - this.me.x, this.sim.boss.bones.hc[2] - this.me.z) < 2
					? makeInput({press: this.tryHit('heavy', 0.5)})
					: IDLE_INPUT,
			onSome: s => makeInput(moveDir(Math.atan2(s.at[0] - this.me.x, s.at[2] - this.me.z), clamp(best.dist)))
		})
	}

	private playGround(dt: number, dist: number, to: number) {
		this.refreshPlayJob()
		this.wait -= dt
		if (this.wait > 0) return this.isBossOpen ? Option.some(makeInput(moveDir(to, 0.5))) : Option.none()
		if (this.isBossKnee) return Option.some(this.playKnee(dist, to))
		if (!this.isBossFreeToAttack() || !this.goNow || this.cuts > (this.isBossOpen ? 3 : 2)) {
			return Option.none()
		}
		return Option.some(this.playGroundAttack(dist, to))
	}

	private refreshPlayJob() {
		const key = `${this.sim.stats.opens}|${this.sim.stats.blows}`
		if (this.job === key) return
		this.job = key
		this.cuts = 0
		this.wait = this.o.delay
		this.up = this.sim.R() < this.o.air * 0.75
		this.want = Number.max(1, Number.round(this.o.links * (0.55 + this.sim.R() * 0.6), 0))
		this.goNow = this.sim.R() < this.o.know
		if (this.sim.boss.s === 'blow' && Option.exists(this.sim.boss.b, b => b.tell + b.dur - this.sim.boss.t < 0.5)) {
			this.up = false
		}
	}

	private playKnee(dist: number, to: number) {
		const ropePress = dist > 6 && this.me.ropeWait < 0 ? this.tryHit('rope', 0.5) : []
		const cutPress = dist < this.me.long + 1.3 ? this.tryHit('light', 0.3) : []
		return makeInput({...moveDir(to, dist > 2 ? 1 : 0.3), press: [...ropePress, ...cutPress], run: dist > 4})
	}

	private isBossFreeToAttack() {
		if (this.isBossOpen || this.sim.boss.s === 'spent') return true
		if (this.sim.boss.s === 'idle' && !this.isMine) return true
		return (
			this.sim.boss.s === 'blow' &&
			(!this.isMine || Option.exists(this.sim.boss.b, b => this.sim.boss.t > b.tell + b.dur)) &&
			!Option.exists(this.sim.boss.b, b => b.ring)
		)
	}

	private playGroundAttack(dist: number, to: number) {
		const a = wrap(Math.atan2(this.me.x - this.sim.boss.x, this.me.z - this.sim.boss.z) - this.sim.boss.yaw)
		const front = Math.abs(a) < 0.95 && !this.isBossOpen
		if (front || dist > this.me.long + 1.5) {
			const s = nonZeroSign(a, this.side)
			const g = this.sim.boss.yaw + s * (front ? 1.7 : clamp(Math.abs(a), 1.3, 2.6))
			const tx = this.sim.boss.x + fx(g) * 1.8
			const tz = this.sim.boss.z + fz(g) * 1.8
			const press = this.isBossOpen && dist > 5 && this.me.ropeWait < 0 ? this.tryHit('rope', 0.4) : []
			return makeInput({...moveDir(Math.atan2(tx - this.me.x, tz - this.me.z)), press, run: dist > 5})
		}
		if (this.next < 0) this.cuts = Number.increment(this.cuts)
		if (this.up && !this.me.w.wide && !this.me.w.vault) {
			return makeInput({...moveDir(to, 0.3), press: this.tryHit('heavy', 0.3)})
		}
		return makeInput({...moveDir(to, 0.3), press: this.tryHit('light', 0.27)})
	}
}

export function syncFriendBrains(
	sim: Sim,
	brains: readonly Option.Option<Brain>[],
	isControlled: (fighter: Fighter) => boolean
) {
	return Array.makeBy(brains.length, id => {
		const fighter = sim.people[id]
		if (Predicate.isUndefined(fighter) || isControlled(fighter)) return Option.none()
		return Option.orElse(brains[id] ?? Option.none(), () => Option.some(new Brain(sim, fighter, SKILL.friend)))
	})
}
