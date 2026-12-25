// Connects Sim fighters, Shades, and Doorman to their skinned WebGL2 figures, weapons, and concrete armor slabs.
import {Function, Number, Option, Predicate, Struct, Tuple} from 'effect'

import {DoormanFigure, DoormanPrograms} from './doorman.ts'
import {at, forRange, rotVec, uploadDoormanGeometry, uploadHeroGeometry} from './figures.ts'
import type {FigureAssets, SkinnedMeshGpu} from './figures.ts'
import {HB, HERO_MOVES, HeroPrograms, MaskedHeroFigure} from './hero.ts'
import type {HeroMoveOptions, HeroPlayOptions} from './hero.ts'

import type {FigureRenderHook} from '#looks/look.ts'
import {K} from '#looks/parts.ts'
import type {Parts} from '#looks/parts.ts'
import type {LookAssets} from '#looks/shaders.ts'
import type {Mat4, Stage} from '#looks/stage.ts'
import {add, clamp, cross, dot, fx, fz, hyp2, len, mix, mul, rx, rz, sub, unit, wrap} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {bonesBoss, bonesPerson, partAt} from '#rules/pose.ts'
import type {BossBones, PersonBones} from '#rules/pose.ts'
import type {Doorman, Fighter, Shade, Sim} from '#rules/sim.ts'
import type {WeaponId} from '#weapons/weapon.ts'

const HOOK_RA = [0.055, 0.05, 0.04] as const
const HOOK_RB = [0.05, 0.04, 0.006] as const

function drawHeldWeapon(parts: Parts, k: WeaponId, h: Vec3, d: Vec3, sideIn: Vec3, long: number) {
	if (k === 'bare') return
	const L = long + 0.15
	const th = unit(cross(d, sideIn))
	const side = unit(cross(th, d))
	parts.seg(add(h, d, k === 'spear' ? -0.8 : -0.16), add(h, d, k === 'spear' ? L - 0.45 : 0.14), 0.028, 0.026, K.black)
	if (k === 'spear') {
		parts.box(add(h, d, L - 0.28), side, d, th, 0.1, 0.28, 0.03, K.steel, 0.02)
		return
	}
	const otherWidth = k === 'hook' ? 0.045 : 0.075
	const w = k === 'blade' ? 0.12 : otherWidth
	parts.box(add(h, d, 0.13), side, d, th, k === 'blade' ? 0.17 : 0.1, 0.03, 0.045, K.black)
	parts.box(add(h, d, (L + 0.05) / 2), side, d, th, w, (L - 0.2) / 2, 0.018, K.steel)
	if (k === 'hook') {
		const a = add(h, d, L - 0.08)
		const pts: readonly Vec3[] = [
			a,
			add(add(a, d, 0.07), side, 0.2),
			add(add(a, d, -0.12), side, 0.34),
			add(add(a, d, -0.32), side, 0.26)
		]
		forRange(0, 3, 1, i => {
			const pa = pts[i]
			const pb = pts[Number.increment(i)]
			if (Predicate.isNotUndefined(pa) && Predicate.isNotUndefined(pb)) {
				parts.seg(pa, pb, at(HOOK_RA, i, 0.04), at(HOOK_RB, i, 0.01), K.steel)
			}
		})
	} else {
		parts.box(add(h, d, L - 0.05), side, d, th, w, 0.1, 0.018, K.steel, 0.05)
	}
}

export function drawWeapon(parts: Parts, k: WeaponId, h: Vec3, d: Vec3, sideIn: Vec3, long: number) {
	drawHeldWeapon(parts, k, h, d, sideIn, long)
	if (k === 'shield') {
		const th = unit(cross(d, sideIn))
		const side = unit(cross(th, d))
		parts.box(add(h, d, 0.45), side, d, th, 0.4, 0.46, 0.035, K.pale)
	}
}

function animPick(name: string, time: number, opts: HeroPlayOptions = {}) {
	return {name, opts, time}
}

function pickMoveAnim(p: Fighter) {
	const k = Option.getOrElse(p.k, Function.constant('l1'))
	if (k === 'plunge') return animPick('plunge', Number.min(p.t * 2, 0.4))
	const otherAt = k === 'rise' ? 0.16 : 0.095
	const atTime = k === 'l3' ? 0.18 : otherAt
	const end = Option.match(p.m, {onNone: Function.constant(0.42), onSome: m => m.end})
	return animPick(k === 'rise' ? 'launch' : k, p.t, {at: atTime, end})
}

function pickStateAnim(p: Fighter) {
	if (p.s === 'move') return Option.some(pickMoveAnim(p))
	if (p.s === 'cash') return Option.some(animPick('l3', 0.2 + p.t, {at: 0.18, end: 0.66}))
	if (p.s === 'dodge' && !p.air0) return Option.some(animPick('dodge', p.t, {end: 0.44}))
	if (p.s === 'rope') return Option.some(animPick('rope', p.t))
	if (p.s === 'hurt') return Option.some(animPick('hurt', p.t, {end: 0.5}))
	if (p.s === 'clang') return Option.some(animPick('clang', p.t, {end: 0.5}))
	if (p.s === 'down') return Option.some(animPick('down', p.t))
	if (p.s === 'rise') return Option.some(animPick('rise', p.t, {end: 0.45}))
	if (p.s === 'brace') return Option.some(animPick('brace', p.t))
	return Option.none()
}

function pickAirAnim(p: Fighter, hopT: number) {
	if (p.mv.trick === 'long') return animPick('jump', Number.min(0.45, p.air + 0.08), {lean: [0.55, 0]})
	if (p.air < 0.7 && (p.mv.trick === 'jump3' || p.mv.trick === 'high' || p.mv.trick === 'back')) {
		return animPick('bounce', p.air * 0.85 + 0.06)
	}
	if (p.hop > -0.4 && p.vy > -6 && hopT < 0.66) return animPick('bounce', hopT + 0.1)
	if (p.vy > 0 || p.air < 0.5) return animPick('jump', p.air + 0.08)
	return animPick('fall', p.air)
}

function overrideHeroMove(
	base: HeroMoveOptions,
	toolPath: readonly (readonly number[])[],
	extra: HeroMoveOptions = {}
) {
	return {...Struct.omit(base, ['toolAt']), free: true, tool: toolPath, ...extra} satisfies HeroMoveOptions
}

export class HeroActor {
	readonly fig: MaskedHeroFigure
	readonly id: number
	chest: Vec3 = [0, 1, 0]
	tipAt: Vec3 = [0, 1, 0]
	event: Option.Option<{readonly k: string; readonly t: number}> = Option.none()

	private readonly toolPath: [number[], number[]]
	private readonly leftPath: [number[], number[]]
	private showYaw = Math.PI
	private landT = 9
	private hopT = 9
	private wasHop = 0
	private wasG = true
	private tip0: Option.Option<Vec3> = Option.none()
	private edge: Vec3 = [1, 0, 0]

	constructor(stage: Stage, motion: Int16Array, id: number, options: {readonly isFoe: boolean}) {
		this.id = id
		this.fig = new MaskedHeroFigure(stage, motion, {inkMode: options.isFoe ? 1 : -1, paletteIndex: id})
		this.toolPath = [
			[0, 0, 1, 0.4, 0, 0, 1, 1, 0, 0],
			[1, 0, 1, 0.4, 0, 0, 1, 1, 0, 0]
		]
		this.leftPath = [
			[0, 0, 1, 0.3],
			[1, 0, 1, 0.3]
		]
		this.fig.moves = {
			...HERO_MOVES,
			air: overrideHeroMove(HERO_MOVES.l1, this.toolPath, {air: true}),
			air2: overrideHeroMove(HERO_MOVES.l2, this.toolPath, {air: true}),
			air3: overrideHeroMove(HERO_MOVES.air, this.toolPath),
			brace: overrideHeroMove(HERO_MOVES.stand, this.toolPath, {left: this.leftPath, two: 0}),
			clang: overrideHeroMove(HERO_MOVES.hurt, this.toolPath),
			l1: overrideHeroMove(HERO_MOVES.l1, this.toolPath),
			l2: overrideHeroMove(HERO_MOVES.l2, this.toolPath),
			l3: overrideHeroMove(HERO_MOVES.l3, this.toolPath),
			launch: overrideHeroMove(HERO_MOVES.launch, this.toolPath),
			plunge: overrideHeroMove(HERO_MOVES.plunge, this.toolPath, {stick: false})
		}
	}

	private pickAnim(p: Fighter) {
		const stateHit = pickStateAnim(p)
		if (Option.isSome(stateHit)) {
			return Option.getOrElse(stateHit, () => animPick('idle', p.t))
		}
		const eventHit = Option.filter(this.event, ev => ev.t < 0.42)
		if (Option.isSome(eventHit)) {
			return Option.match(eventHit, {
				onNone: () => animPick('idle', p.t),
				onSome: ev => animPick(ev.k, ev.t, {end: 0.42})
			})
		}
		if (p.s === 'dodge' && p.air0) return animPick('fall', p.t, {lean: [1.15, 0]})
		const slick = p.mv.slick > 0
		if (p.mv.trick === 'dive' && (slick || !p.ground)) {
			return animPick('fall', p.t, {lean: [slick && p.ground ? 1.4 : 1.15, 0]})
		}
		if (!p.ground) return pickAirAnim(p, this.hopT)
		const v = hyp2(p.vx, p.vz)
		if (this.landT < 0.28 && v < 3) return animPick('land', this.landT, {end: 0.4})
		return v > 0.5 ? animPick('run', p.t, {speed: v}) : animPick('idle', p.t)
	}

	private fitHand(b: PersonBones, p: Fighter) {
		const i = HB.tool * 3
		const w = b.arms[0][2]
		const ex = w[0] - at(this.fig.P, i)
		const ey = w[1] - at(this.fig.P, Number.increment(i))
		const ez = w[2] - at(this.fig.P, i + 2)
		if (Math.hypot(ex, ey, ez) < 0.002) return
		forRange(0, this.fig.n, 1, j => {
			this.fig.P[j * 3] = at(this.fig.P, j * 3) + ex
			this.fig.P[Number.increment(j * 3)] = at(this.fig.P, Number.increment(j * 3)) + ey
			this.fig.P[j * 3 + 2] = at(this.fig.P, j * 3 + 2) + ez
		})
		if (p.ground) {
			for (const leg of [
				[HB.thighL, HB.shinL, HB.footL],
				[HB.thighR, HB.shinR, HB.footR]
			] as const) {
				const a = leg[2]
				const toe = Number.increment(a)
				this.fig.limb(
					leg[0],
					leg[1],
					a,
					at(this.fig.P, a * 3) - ex,
					at(this.fig.P, Number.increment(a * 3)) - ey,
					at(this.fig.P, a * 3 + 2) - ez
				)
				this.fig.P[toe * 3] = at(this.fig.P, toe * 3) - ex
				this.fig.P[Number.increment(toe * 3)] = at(this.fig.P, Number.increment(toe * 3)) - ey
				this.fig.P[toe * 3 + 2] = at(this.fig.P, toe * 3 + 2) - ez
			}
		}
		this.fig.write()
	}

	private syncTightWeaponPaths(b: PersonBones) {
		const hand = sub(b.arms[0][2], b.o)
		const a: Vec3 = [-dot(hand, b.r), hand[1], dot(hand, b.f)]
		const d: Vec3 = [-dot(b.sd, b.r), b.sd[1], dot(b.sd, b.f)]
		const sw = Option.match(this.tip0, {onNone: () => Tuple.make(0, 0, 0), onSome: prev => sub(b.tip, prev)})
		if (len(sw) > 0.02) {
			const u = unit(sw)
			this.edge = [-dot(u, b.r), u[1], dot(u, b.f)]
		}
		for (const row of this.toolPath) {
			row[1] = a[0]
			row[2] = a[1]
			row[3] = a[2]
			row[4] = d[0]
			row[5] = d[1]
			row[6] = d[2]
			row[7] = this.edge[0]
			row[8] = this.edge[1]
			row[9] = this.edge[2]
		}
		const l = sub(b.arms[1][2], b.o)
		const localL: Vec3 = [-dot(l, b.r), l[1], dot(l, b.f)]
		for (const row of this.leftPath) {
			row[1] = localL[0]
			row[2] = localL[1]
			row[3] = localL[2]
		}
	}

	private resolveFacing(p: Fighter, k: string, o: HeroPlayOptions, dt: number) {
		const tight = p.s === 'move' || p.s === 'cash' || p.s === 'clang' || p.s === 'brace'
		if (k === 'run') {
			const e = wrap(Math.atan2(p.vx, p.vz) - p.yaw)
			const back = Math.abs(e) > 1.95
			const yaw = p.yaw + (back ? wrap(e + Math.PI) : e) * 0.92
			const q = clamp(wrap(yaw - this.showYaw) * 0.5, -0.2, 0.2)
			this.showYaw = tight ? p.yaw : this.showYaw + wrap(yaw - this.showYaw) * (1 - Math.exp(-16 * dt))
			return {
				back,
				opts: {
					...o,
					dt,
					lean: Tuple.make(back ? -0.05 : 0.1 * clamp((o.speed ?? 0) / 8), -q),
					look: Tuple.make(clamp(wrap(p.yaw - yaw), -1.1, 1.1), 0)
				} satisfies HeroPlayOptions,
				tight
			}
		}
		const yaw = k === 'dodge' ? Math.atan2(p.dx, p.dz) : p.yaw
		const yawRate = k === 'dodge' ? 40 : 16
		this.showYaw = tight ? p.yaw : this.showYaw + wrap(yaw - this.showYaw) * (1 - Math.exp(-yawRate * dt))
		return {back: false, opts: {...o, dt} satisfies HeroPlayOptions, tight}
	}

	private drawEquipment(parts: Parts, p: Fighter, h: Vec3, d: Vec3, side: Vec3) {
		if (p.weapon !== 'blade' && p.weapon !== 'bare') drawHeldWeapon(parts, p.weapon, h, d, side, p.long)
		if (p.weapon !== 'shield') return
		const top = p.s === 'brace'
		const q: Vec3 = [this.fig.pt.left[0], this.fig.pt.left[1], this.fig.pt.left[2]]
		const f: Vec3 = [fx(this.showYaw), 0, fz(this.showYaw)]
		const r: Vec3 = [rx(this.showYaw), 0, rz(this.showYaw)]
		const n: Vec3 = top ? [0, 1, 0] : unit(add(f, r, -0.5))
		const y: Vec3 = top ? f : [0, 1, 0]
		const x = unit(cross(y, n))
		const c = add(q, n, 0.1)
		parts.box(c, x, y, n, 0.4, 0.46, 0.035, K.pale)
		parts.box(add(c, n, 0.045), x, y, n, 0.07, 0.46, 0.015, K.black)
	}

	update(partsOpt: Option.Option<Parts>, p: Fighter, dt: number, drawX = p.x, drawY = p.y, drawZ = p.z) {
		const fighter = p
		this.landT += dt
		this.hopT = fighter.hop > this.wasHop ? 0 : this.hopT + dt
		this.wasHop = fighter.hop
		this.event = Option.map(this.event, ev => ({k: ev.k, t: ev.t + dt}))
		if (fighter.ground && !this.wasG) this.landT = 0
		this.wasG = fighter.ground

		const picked = this.pickAnim(fighter)
		const facing = this.resolveFacing(fighter, picked.name, picked.opts, dt)
		const b = bonesPerson(fighter)
		if (facing.tight) this.syncTightWeaponPaths(b)
		this.tip0 = Option.some(b.tip)
		const prevGait = this.fig.gait
		this.fig.place(drawX, drawY, drawZ, this.showYaw).play(picked.name, picked.time, facing.opts)
		if (facing.tight) this.fitHand(b, fighter)
		if (facing.back) this.fig.gait = prevGait - (this.fig.gait - prevGait)
		if (picked.name === 'run' && Math.floor(this.fig.gait * 2) !== Math.floor(prevGait * 2)) fighter.foot = 1

		this.fig.hideSword = fighter.weapon !== 'blade'
		this.fig.lit = fighter.pieces < 2 || fighter.s === 'move' ? 0.9 : 0

		const h: Vec3 = [
			at(this.fig.P, HB.tool * 3),
			at(this.fig.P, Number.increment(HB.tool * 3)),
			at(this.fig.P, HB.tool * 3 + 2)
		]
		const d = rotVec(this.fig.Q, HB.tool * 4, 0, 0, 1)
		const side = rotVec(this.fig.Q, HB.tool * 4, 0, 1, 0)
		this.tipAt = add(h, d, 0.15 + fighter.long)
		this.chest = [
			at(this.fig.P, HB.chest * 3),
			at(this.fig.P, Number.increment(HB.chest * 3)),
			at(this.fig.P, HB.chest * 3 + 2)
		]
		if (!this.fig.visible) return
		Option.map(partsOpt, parts => {
			this.drawEquipment(parts, fighter, h, d, side)
		})
	}

	dispose() {
		this.fig.dispose()
	}
}

function drawArmorSlab(
	parts: Parts,
	seg: readonly [Vec3, Vec3],
	span: readonly [number, number],
	dims: readonly [number, number],
	front: Vec3
) {
	const y = unit(sub(seg[1], seg[0]))
	const m = mix(seg[0], seg[1], (span[0] + span[1]) / 2)
	const x = unit(cross(y, front))
	parts.box(
		m,
		x,
		y,
		cross(x, y),
		dims[0],
		(len(sub(seg[1], seg[0])) * (span[1] - span[0])) / 2,
		dims[1],
		K.concrete,
		0.86
	)
}

function drawDoormanStone(parts: Parts, b: Doorman, B: BossBones, options: {readonly open: boolean}) {
	const dstParts = parts
	const n = Number.round(b.guard * 8, 0)
	const cr = unit(cross(B.up, B.sr))
	dstParts.boss = 100
	if (!options.open) {
		if (n < 7) drawArmorSlab(dstParts, [add(B.hip, B.up, 0.72), B.neck], [0, 0.8], [0.4, 0.24], cr)
		forRange(0, B.legs.length, 1, i => {
			const leg = B.legs[i]
			if (Predicate.isNotUndefined(leg) && n < (i === 1 ? 5 : 2)) {
				drawArmorSlab(dstParts, [leg[1], leg[2]], [0.1, 0.62], [0.16, 0.16], B.f)
			}
		})
		forRange(0, B.arms.length, 1, i => {
			const arm = B.arms[i]
			if (Predicate.isNotUndefined(arm) && n < (i === 1 ? 4 : 1)) {
				drawArmorSlab(dstParts, [arm[0], arm[1]], [-0.14, 0.3], [0.22, 0.2], B.f)
			}
		})
	}
	dstParts.boss = 0
	if (b.s === 'reel' && b.how === 'knee') {
		const e = clamp(b.t / 0.18)
		const r = 0.3 * e * (2 - e)
		const chestAt = partAt(B, 'body')
		dstParts.ball(chestAt, r, r, r, K.pale)
		forRange(0, 6, 1, i => {
			const a = (i * Math.PI) / 3 + 0.3
			const dir = add(mul(B.sr, Math.cos(a)), B.up, Math.sin(a))
			const c = add(chestAt, cr, 0.12)
			dstParts.seg(add(c, dir, r * 1.35), add(c, dir, r * (2.1 + 0.5 * (i % 2))), 0.05, 0.004, K.pale)
		})
	}
}

export class Cast implements FigureRenderHook {
	readonly giant: DoormanFigure
	readonly heroes: HeroActor[] = []
	readonly shades: HeroActor[] = []

	private readonly stage: Stage
	private readonly motion: Int16Array
	private readonly heroProgs: HeroPrograms
	private readonly doormanProgs: DoormanPrograms
	private readonly heroMesh: SkinnedMeshGpu
	private readonly doormanMesh: SkinnedMeshGpu

	constructor(stage: Stage, assets: FigureAssets) {
		this.stage = stage
		this.motion = assets.motion
		this.heroProgs = new HeroPrograms(stage)
		this.doormanProgs = new DoormanPrograms(stage)
		this.heroMesh = uploadHeroGeometry(stage.gl, assets.heroBin)
		this.doormanMesh = uploadDoormanGeometry(stage.gl, assets.doormanBin)
		this.giant = new DoormanFigure(stage)
	}

	private ensureActors(sim: Sim) {
		// Whoever left is not drawn any more.
		forRange(sim.people.length, this.heroes.length, 1, i => {
			this.heroes[i]?.dispose()
		})
		forRange(sim.foes.length, this.shades.length, 1, i => {
			this.shades[i]?.dispose()
		})
		this.heroes.length = Number.min(this.heroes.length, sim.people.length)
		this.shades.length = Number.min(this.shades.length, sim.foes.length)
		while (this.heroes.length < sim.people.length) {
			this.heroes[this.heroes.length] = new HeroActor(this.stage, this.motion, this.heroes.length, {isFoe: false})
		}
		while (this.shades.length < sim.foes.length) {
			this.shades[this.shades.length] = new HeroActor(this.stage, this.motion, 8 + this.shades.length, {isFoe: true})
		}
	}

	heroAt(id: number) {
		return this.heroes[id]
	}

	triggerEvent(who: Fighter | Shade, kind: string, t = 0) {
		const actor = who.foe ? this.shades[who.id - 8] : this.heroes[who.id]
		if (Predicate.isNotUndefined(actor)) actor.event = Option.some({k: kind, t})
	}

	private updateHero(
		sim: Sim,
		parts: Parts,
		dt: number,
		cam: {readonly x: number; readonly y: number; readonly z: number},
		selfOffset: Vec3,
		i: number
	) {
		const p = sim.people[i]
		const actor = this.heroes[i]
		if (Predicate.isUndefined(p) || Predicate.isUndefined(actor)) return
		const isMe = p === sim.me
		const dx = isMe ? p.x + selfOffset[0] : p.x
		const dy = isMe ? p.y + selfOffset[1] : p.y
		const dz = isMe ? p.z + selfOffset[2] : p.z
		const hid = !isMe && hyp2(dx - cam.x, dz - cam.z) < 2.6
		actor.fig.visible = !hid
		actor.update(hid ? Option.none() : Option.some(parts), p, dt, dx, dy, dz)
	}

	private updateShade(
		sim: Sim,
		parts: Parts,
		dt: number,
		cam: {readonly x: number; readonly y: number; readonly z: number},
		i: number
	) {
		const f = sim.foes[i]
		const actor = this.shades[i]
		if (Predicate.isUndefined(f) || Predicate.isUndefined(actor)) return
		const gone = f.s === 'down' && f.t > 0.9
		actor.fig.visible = !gone && hyp2(f.x - cam.x, f.z - cam.z) > 2.2
		if (gone) return
		actor.update(Option.some(parts), f, dt)
		actor.fig.lit = f.lit ? 1 : 0
	}

	update(
		sim: Sim,
		parts: Parts,
		dt: number,
		time: number,
		cam: {readonly x: number; readonly y: number; readonly z: number},
		selfOffset: Vec3
	) {
		this.ensureActors(sim)
		const boss: Doorman = sim.boss
		boss.bones = bonesBoss(boss)
		this.giant.update(boss, boss.bones, dt, time)
		drawDoormanStone(parts, boss, boss.bones, {open: boss.open > 0 || boss.s === 'dead' || boss.s === 'turn'})
		forRange(0, sim.people.length, 1, i => {
			this.updateHero(sim, parts, dt, cam, selfOffset, i)
		})
		forRange(0, sim.foes.length, 1, i => {
			this.updateShade(sim, parts, dt, cam, i)
		})
	}

	drawColor(stage: Stage, assets: LookAssets) {
		this.giant.drawColor(stage, this.doormanProgs, this.doormanMesh, assets)
		for (const actor of this.heroes) {
			actor.fig.drawColor(stage, this.heroProgs, this.heroMesh, assets)
		}
		for (const actor of this.shades) {
			actor.fig.drawColor(stage, this.heroProgs, this.heroMesh, assets)
		}
	}

	drawShadow(stage: Stage, lightViewProj: Mat4) {
		this.giant.drawShadow(stage, this.doormanProgs, this.doormanMesh, lightViewProj)
		for (const actor of this.heroes) {
			actor.fig.drawShadow(stage, this.heroProgs, this.heroMesh, lightViewProj)
		}
		for (const actor of this.shades) {
			actor.fig.drawShadow(stage, this.heroProgs, this.heroMesh, lightViewProj)
		}
	}

	dispose() {
		this.giant.dispose()
		for (const actor of this.heroes) actor.dispose()
		for (const actor of this.shades) actor.dispose()
		this.heroProgs.dispose()
		this.doormanProgs.dispose()
		for (const mesh of [this.heroMesh, this.doormanMesh]) {
			this.stage.gl.deleteVertexArray(mesh.vao)
			this.stage.gl.deleteBuffer(mesh.vbo)
			this.stage.gl.deleteBuffer(mesh.ibo)
		}
	}
}
