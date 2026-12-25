// Everybody in the picture: heroes, the Doorman, blots, what lies about, and what their blows leave behind. The rules say where each of them is.
import {Array, Function, Number, Option, Predicate} from 'effect'

import {actOf} from './act.ts'
import type {Moment} from './act.ts'
import {BlotFigure, BlotKit} from './blot.ts'
import {Body} from './body.ts'
import {DoormanFigure} from './doorman.ts'
import type {FigureAssets} from './figures.ts'
import {Wardrobe} from './hero.ts'
import {Troupe} from './puppet.ts'
import type {Puppet} from './puppet.ts'
import {BONES, carried} from './shell.ts'
import {pointing} from './skeleton.ts'

import {Dangers} from '#looks/danger.ts'
import type {Ring} from '#looks/look.ts'
import {Splashes} from '#looks/marks.ts'
import {Model} from '#looks/model.ts'
import type {Drawn, Painter} from '#looks/painter.ts'
import {Rings} from '#looks/rings.ts'
import type {Inked} from '#looks/rings.ts'
import type {Mat4} from '#looks/stage.ts'
import type {Danger} from '#rules/foe.ts'
import {clamp, fx, fz, hyp2, hyp3, wrap} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {bonesBoss} from '#rules/pose.ts'
import type {Doorman, Fighter, Sim} from '#rules/sim.ts'
import type {Frame} from '#shape/pile.ts'

const STONE: Vec3 = [1, 1, 1]
const GOLD: Vec3 = [1, 0.27, 0.09]
const UP: Vec3 = [0, 1, 0]
const LONG_AGO = 9
// Nobody sees whether a hand is through a cape from further away.
const NEAR = 6
// A friend this near to the eye would fill the picture.
const TOO_NEAR = 1.5

export type Scene = {
	readonly dt: number
	readonly eye: Vec3
	// How far your own body is drawn from where the rules have it.
	readonly off: Vec3
	readonly time: number
}

// Before his arm is out there is nothing to warn of any more.
function dangerOf(sim: Sim, boss: Doorman) {
	const blow = Option.getOrUndefined(boss.b)
	const kind = Option.getOrElse(boss.k, Function.constant(''))
	if (Predicate.isUndefined(blow) || boss.s !== 'blow' || boss.t > blow.tell + blow.dur) return Option.none()
	const base = {
		fill: clamp(boss.t / blow.tell),
		from: 0,
		hot: boss.t > blow.tell - 0.1,
		long: blow.len + 0.4,
		x: boss.x,
		y: boss.base,
		yaw: boss.yaw,
		z: boss.z
	}
	if (blow.ring) {
		const at: Doorman['lands'] = boss.lands
		return Option.some<Danger>({
			...base,
			k: 'disc',
			long: blow.len,
			wide: 0,
			x: at.X,
			y: sim.groundAt(at.X, at.Z),
			z: at.Z
		})
	}
	if (Predicate.isNotUndefined(blow.arc)) {
		// Nearly all the way round is all the way round.
		return Option.some<Danger>({...base, k: blow.arc > 3 ? 'disc' : 'wedge', wide: blow.arc})
	}
	return Option.some<Danger>({
		...base,
		from: 0.6,
		k: 'lane',
		long: Predicate.isUndefined(blow.speed) ? blow.len + 0.4 : boss.slides + 1.2,
		wide: kind === 'jab' || kind === 'hook' ? 0.55 : 1.05
	})
}

function inkOf(boss: Doorman) {
	const calm = boss.s === 'wait' ? 4 : 3 + 7 * boss.hp
	const blow = Option.getOrUndefined(boss.b)
	return {
		at: [boss.x, boss.base, boss.z],
		hp: boss.hp,
		id: 'boss',
		red: boss.lit,
		tell: boss.s === 'blow' && Predicate.isNotUndefined(blow) && boss.t < blow.tell ? boss.t : 0,
		wide: boss.alive ? calm : 0
	} satisfies Inked
}

class Hero {
	readonly body: Body
	isShown = true
	private yaw = Math.PI
	land = LONG_AGO
	hard = 0
	hop = LONG_AGO
	wall = LONG_AGO
	private lastHop = 0
	private lastTrick = ''
	private wasUp = false
	private fall = 0
	private moment: Option.Option<Moment> = Option.none()

	constructor(gl: WebGL2RenderingContext, tone: number) {
		this.body = new Body(gl, tone)
	}

	begin(name: Moment['name'], from: number) {
		this.moment = Option.some({from: wrap(from - this.yaw), name, t: 0})
		if (name === 'hurt') this.body.jolt(1)
	}

	private count(p: Fighter, dt: number) {
		this.land = p.ground && this.wasUp ? 0 : this.land + dt
		if (!p.ground) this.fall = p.vy
		if (p.ground && this.wasUp) this.hard = clamp((-this.fall - 4) / 10, 0.2, 1)
		this.hop = p.hop > this.lastHop + 0.05 ? 0 : this.hop + dt
		this.wall = p.mv.trick === 'wall' && this.lastTrick !== 'wall' ? 0 : this.wall + dt
		this.lastHop = p.hop
		this.lastTrick = p.mv.trick
		this.wasUp = !p.ground
		this.moment = Option.map(this.moment, one => ({...one, t: one.t + dt}))
	}

	play(p: Fighter, scene: Scene, how: {readonly ground: (x: number, z: number) => number; readonly own: boolean}) {
		this.count(p, scene.dt)
		const act = actOf(p, this, this.moment)
		const isRunning = act.name === 'run'
		const isRolling = act.name === 'dodge' || act.name === 'flip'
		const wish = isRunning && hyp2(p.vx, p.vz) > 0.5 ? Math.atan2(p.vx, p.vz) : p.yaw
		const want = isRolling && p.s === 'dodge' ? Math.atan2(p.dx, p.dz) : wish
		const turn = wrap(want - this.yaw)
		// A cut looks where it cuts at once.
		const k = 1 - Math.exp(-(isRolling || p.s === 'move' ? 40 : 16) * scene.dt)
		this.yaw = wrap(this.yaw + turn * k)
		const off = how.own ? scene.off : ([0, 0, 0] as const)
		const at: Vec3 = [p.x + off[0], p.y + off[1], p.z + off[2]]
		const far = hyp3(at[0] - scene.eye[0], Number.increment(at[1]) - scene.eye[1], at[2] - scene.eye[2])
		this.isShown = how.own || far > TOO_NEAR
		this.body.held = p.weapon
		this.body.play(isRunning ? {...act, lean: [(0.1 * act.speed) / 8, -clamp(turn * 0.5, -0.2, 0.2)]} : act, {
			at,
			dt: scene.dt,
			ground: how.ground,
			isNear: how.own || far < NEAR,
			time: scene.time,
			yaw: this.yaw
		})
	}
}

export class Cast implements Drawn {
	readonly splashes: Splashes
	rings: readonly Ring[] = []
	// Your own foot came down since the last picture.
	stepped = false

	private readonly gl: WebGL2RenderingContext
	private readonly wardrobe: Wardrobe
	private readonly kit: BlotKit
	private readonly giant: DoormanFigure
	private readonly stone: Model
	private readonly dangers: Dangers
	private readonly inks = new Rings()
	private readonly troupe = new Troupe()
	private readonly spare: Float32Array[] = []
	private heroes: readonly Hero[] = []
	private blots: readonly BlotFigure[] = []
	private isWarm = false

	constructor(gl: WebGL2RenderingContext, assets: FigureAssets) {
		this.gl = gl
		this.wardrobe = new Wardrobe(gl)
		this.kit = new BlotKit(gl, assets.blot)
		this.giant = new DoormanFigure(gl, assets.doorman)
		this.stone = new Model(
			gl,
			carried(BONES.tool, pile => {
				pile.box(0, 0, 0, 0.48, 0.6, 0.4, {bevel: 0.08, tint: STONE})
			})
		)
		this.dangers = new Dangers(gl)
		this.splashes = new Splashes(gl)
	}

	// Something comes over somebody's body, from that side of the world.
	moment(p: Fighter, name: Moment['name'], from: number) {
		this.heroes[p.id]?.begin(name, from)
	}

	// Whoever left is not drawn any more.
	private gather(sim: Sim) {
		for (const hero of Array.drop(this.heroes, sim.people.length)) hero.body.dispose()
		for (const blot of Array.drop(this.blots, sim.foes.length)) blot.dispose()
		this.heroes = Array.makeBy(sim.people.length, i => this.heroes[i] ?? new Hero(this.gl, i))
		this.blots = Array.makeBy(sim.foes.length, i => this.blots[i] ?? new BlotFigure(this.gl, this.kit))
		if (Array.isReadonlyArrayEmpty(sim.people)) this.heroes = []
		if (Array.isReadonlyArrayEmpty(sim.foes)) this.blots = []
	}

	// The card readies a program when it first draws with it. What only a fight draws is drawn once far below the ground, in the first picture, so that no blow waits for it.
	private warm(time: number) {
		this.isWarm = true
		const deep: Vec3 = [0, -90, 0]
		this.splashes.ink({at: deep, floor: -90, n: 1, power: 0})
		this.splashes.mark('dust', deep, 0.1)
		this.dangers.put('warm', {fill: 0, from: 0, hot: false, k: 'disc', long: 1, wide: 0, x: 0, y: -90, yaw: 0, z: 0})
		const blade = Option.some({at: deep, way: [0, 0, 0] satisfies Vec3})
		// One mark alone draws no stroke.
		for (const hero of this.heroes) for (const _ of [1, 2]) hero.body.trail.step(time, blade, [0, 1], -90)
	}

	show(sim: Sim, scene: Scene) {
		this.gather(sim)
		this.splashes.time = scene.time
		if (!this.isWarm) this.warm(scene.time)
		const boss: Doorman = sim.boss
		boss.bones = bonesBoss(boss)
		this.giant.show(boss, scene.time, scene.dt)
		const mine = this.heroes[sim.me.id]
		const foot = mine?.body.foot
		for (const pair of Array.zip(this.heroes, sim.people)) {
			pair[0].play(pair[1], scene, {ground: (x, z) => sim.groundAt(x, z), own: pair[1] === sim.me})
		}
		this.stepped = mine?.body.foot !== foot && sim.me.ground
		for (const pair of Array.zip(this.blots, sim.foes)) pair[0].show(pair[1], scene.time, scene.dt)
		this.warn(sim, scene.dt)
		const things = [...this.lying(sim, scene.time), ...this.flying(sim, scene.time)]
		this.troupe.puppets = [
			...this.giant.puppets(),
			...Array.flatMap(this.blots, blot => blot.puppets()),
			...Array.flatMap(this.heroes, hero => (hero.isShown ? [this.wardrobe.dress(hero.body)] : [])),
			...things
		]
	}

	private warn(sim: Sim, dt: number) {
		Option.map(dangerOf(sim, sim.boss), sign => {
			this.dangers.put('boss', sign)
		})
		if (sim.boss.open > 0 && sim.boss.alive) {
			const at = {wide: 1.17, x: sim.boss.x, y: sim.boss.base, z: sim.boss.z}
			this.dangers.open('open', at, {dt, left: clamp(sim.boss.open)})
		}
		for (const foe of sim.foes) {
			Option.map(foe.danger, sign => {
				this.dangers.put(`foe${foe.id}`, sign)
			})
		}
		this.dangers.step(dt, (x, z) => sim.groundAt(x, z))
		const foes = Array.filter(sim.foes, foe => foe.isHere)
		this.rings = this.inks.step(dt, [
			inkOf(sim.boss),
			...Array.map(
				foes,
				foe =>
					({
						at: [foe.x, foe.y, foe.z],
						hp: foe.hp,
						id: `foe${foe.id}`,
						red: foe.attacks ? 1 : 0,
						tell: foe.s === 'tell' ? foe.t : 0,
						wide: 1.35 + (1.9 * foe.hp) / foe.spec.hp
					}) satisfies Inked
			)
		])
	}

	private thing(place: number, piece: Model, frame: Frame) {
		const bones = this.spare[place] ?? new Float32Array(16 * 32)
		this.spare[place] = bones
		bones.set([...frame.x, 0, ...frame.y, 0, ...frame.z, 0, ...frame.at, 1], BONES.tool * 16)
		return {bones, glows: [], loud: GOLD, pieces: [piece]} satisfies Puppet
	}

	// What waits to be picked up stands out of the ground, and rises when you are beside it.
	private lying(sim: Sim, time: number) {
		return Array.flatMap(sim.items, (item, i) =>
			Option.match(item.k, {
				onNone: () => [],
				onSome: k => {
					const isNear = hyp2(item.x - sim.me.x, item.z - sim.me.z) < 1.6 && sim.me.ground
					const a = item.id * 1.3 + (isNear ? time * 0.8 : 0)
					const at: Vec3 = [item.x, item.y + (isNear ? 0.62 : 0.42), item.z]
					const tip = isNear ? 1.6 : 0.95
					const way: Vec3 = [Math.cos(a) * Math.cos(tip), Math.sin(tip), Math.sin(a) * Math.cos(tip)]
					return [this.thing(i, this.wardrobe.weapons[k], pointing(at, way, [-Math.sin(a), 0, Math.cos(a)]))]
				}
			})
		)
	}

	private flying(sim: Sim, time: number) {
		const from = sim.items.length
		const a = time * 16
		const swaps = Array.flatMap(sim.swaps, (swap, i) =>
			Option.match(swap.at, {
				onNone: () => [],
				onSome: at => [
					this.thing(from + i, this.wardrobe.weapons[swap.k], pointing(at, [Math.cos(a), Math.sin(a), 0], [0, 0, 1]))
				]
			})
		)
		const ball = Option.match(sim.ball, {
			onNone: () => [],
			onSome: one => [this.thing(from + sim.swaps.length, this.stone, pointing(one.at, [fx(a), 0, fz(a)], UP))]
		})
		return [...swaps, ...ball]
	}

	shadow(painter: Painter, from: Mat4) {
		this.troupe.shadow(painter, from)
	}

	shape(painter: Painter, turn: Mat4) {
		this.troupe.shape(painter, turn)
	}

	colour(painter: Painter) {
		this.troupe.colour(painter)
		for (const hero of this.heroes) if (hero.isShown) hero.body.trail.draw(painter, hero.body.friend.colour)
	}

	ink(painter: Painter) {
		this.troupe.ink(painter)
	}

	over(painter: Painter) {
		this.dangers.draw(painter)
		this.splashes.draw(painter)
	}

	// A new fight: nothing of the last one is left.
	clear() {
		this.inks.clear()
		this.splashes.clear()
		for (const hero of this.heroes) hero.body.trail.clear()
	}

	dispose() {
		for (const hero of this.heroes) hero.body.dispose()
		for (const thing of [...this.blots, this.wardrobe, this.kit, this.giant, this.stone, this.dangers, this.splashes]) {
			thing.dispose()
		}
	}
}
