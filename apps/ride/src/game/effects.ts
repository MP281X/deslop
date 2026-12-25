// What an event of the fight does to eye, ear and hand: its sound, ink and drawn marks, a held picture, a push of the camera, a buzz.
import {Function, Number, Option, Predicate, Record, Schema} from 'effect'

import type {Input} from './input.ts'

import type {Cast} from '#rig/cast.ts'
import type {Camera} from '#rules/camera.ts'
import {clamp, fx, fz, hyp2, rx, rz} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {Fighter, heldFor} from '#rules/sim.ts'
import type {Sim, SimEvent} from '#rules/sim.ts'

const Spot = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])
const Harm = Schema.Literals(['down', 'hurt'])
const Hook = Schema.Literals(['pull', 'throw'])

export type Where = {readonly x: number; readonly z: number}

export type Hall = {
	readonly cam: Camera
	readonly cast: Cast
	readonly input: Input
	readonly play: (name: string, gain: number, where: Option.Option<Where>) => void
	readonly sim: () => Sim
	// How many cuts the chain has, which the next note is made of.
	readonly step: (n: number) => void
}

type Handler = (effects: Effects, value: unknown, who: unknown) => void

function isFighter(who: unknown): who is Fighter {
	return who instanceof Fighter
}

// Where an event says it happened.
function markedAt(value: unknown) {
	return Schema.decodeUnknownOption(Schema.Struct({at: Spot}))(value)
}

// Where whoever it happened to stands.
function placeOf(who: unknown) {
	return Schema.decodeUnknownOption(Schema.Struct({x: Schema.Finite, y: Schema.Finite, z: Schema.Finite}))(who)
}

// One line an event; what has none only sounds, if there is a sound of its name.
const HANDLERS: Readonly<Record<string, Handler>> = {
	again: effects => {
		effects.again()
	},
	back: (effects, value) => {
		effects.returned(value)
	},
	begin: effects => {
		effects.roars(0.7, 16)
	},
	bent: (effects, value) => {
		effects.bent(value)
	},
	blades: (effects, value, who) => {
		effects.clash(value, who)
	},
	blow: (effects, value) => {
		effects.blow(value)
	},
	break: (effects, _value, who) => {
		effects.falls(who, 26)
	},
	broken: effects => {
		effects.broken()
	},
	cash: (effects, value, who) => {
		effects.cash(value, who)
	},
	clang: (effects, value, who) => {
		effects.clang(value, who)
	},
	comes: (effects, _value, who) => {
		effects.comes(who)
	},
	dead: effects => {
		effects.dead()
	},
	down: (effects, value, who) => {
		effects.hurt('down', value, who)
	},
	finish: (effects, value, who) => {
		effects.finish(value, who)
	},
	flat: (effects, _value, who) => {
		effects.floored(who)
	},
	gone: (effects, value) => {
		effects.gone(value)
	},
	ground: (effects, value, who) => {
		effects.falls(who, value === 'cracked' ? 8 : 30)
	},
	hit: (effects, value, who) => {
		effects.hit(value, who)
	},
	hop: (effects, value, who) => {
		effects.hop(value, who)
	},
	hurt: (effects, value, who) => {
		effects.hurt('hurt', value, who)
	},
	jump: (effects, value, who) => {
		effects.jump(value, who)
	},
	land: (effects, value, who) => {
		effects.land(value, who)
	},
	leap: (effects, _value, who) => {
		effects.sounds('swing', who, 0.8)
	},
	link: (effects, value) => {
		effects.link(value)
	},
	nudge: (effects, value, who) => {
		effects.nudge(value, who)
	},
	open: effects => {
		effects.opens()
	},
	parry: (effects, value, who) => {
		effects.parry(value, who)
	},
	pass: (effects, value, who) => {
		effects.parry(value, who)
	},
	pull: (effects, _value, who) => {
		effects.hook('pull', who)
	},
	rises: effects => {
		effects.rises()
	},
	second: effects => {
		effects.roars(1, 60)
	},
	shield: (effects, value, who) => {
		effects.clash(value, who)
	},
	swing: (effects, value, who) => {
		effects.swing(value, who)
	},
	throw: (effects, _value, who) => {
		effects.hook('throw', who)
	},
	thud: effects => {
		effects.thud()
	},
	turning: effects => {
		effects.turning()
	}
}

export class Effects {
	// So long the fight stands still, for a blow to be felt.
	hold = 0
	slowmo = 0
	private readonly hall: Hall

	constructor(hall: Hall) {
		this.hall = hall
	}

	drain(events: readonly SimEvent[]) {
		for (const event of events) {
			const handler = Record.get(HANDLERS, event.t)
			if (Option.isNone(handler)) this.sounds(event.t, event.who)
			else handler.value(this, event.v, event.who)
		}
	}

	private get boss() {
		return this.hall.sim().boss
	}

	private get bossAt() {
		return [this.boss.x, this.boss.base + 1.6, this.boss.z] satisfies Vec3
	}

	private isMe(who: unknown) {
		return who === this.hall.sim().me
	}

	// Oneself is loud, the others are in the background.
	sounds(name: string, who: unknown, gain = 1) {
		this.hall.play(name, gain * (isFighter(who) && !this.isMe(who) ? 0.4 : 1), placeOf(who))
	}

	private roar(name: string, gain = 1) {
		this.hall.play(name, gain, Option.some(this.boss))
	}

	private stops(seconds: number) {
		this.hold = Number.max(this.hold, seconds)
	}

	// How much of a blow of his reaches you through the ground.
	private get near() {
		const sim = this.hall.sim()
		return clamp(1.3 - hyp2(sim.me.x - sim.boss.x, sim.me.z - sim.boss.z) / 14)
	}

	private floorAt(x: number, z: number) {
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Ground.at samples the square's height, not Array.prototype.at.
		return this.hall.sim().ground.at(x, z)
	}

	private ink(
		at: Vec3,
		n: number,
		how: {readonly isRed?: boolean; readonly power?: number; readonly size?: number; readonly to?: Vec3} = {}
	) {
		const to = how.to ?? [0, 0, 0]
		this.hall.cast.splashes.ink({
			at,
			floor: this.floorAt(at[0], at[2]),
			isRed: how.isRed === true,
			n,
			power: how.power ?? 1.3,
			size: how.size ?? 1,
			to: [to[0], to[2]]
		})
	}

	private dust(at: Where, size: number) {
		this.hall.cast.splashes.mark('dust', [at.x, this.floorAt(at.x, at.z) + 0.05, at.z], size)
	}

	again() {
		this.hall.cam.reset(Math.PI)
		this.hall.cast.clear()
	}

	swing(value: unknown, who: unknown) {
		this.sounds(value === 'l3' || value === 'rise' || value === 'plunge' ? 'heave' : 'swing', who)
		if (value !== 'dull' || !isFighter(who)) return
		this.hall.cast.splashes.mark('dull', [who.x + fx(who.yaw) * 0.8, who.y + 1.2, who.z + fz(who.yaw) * 0.8], 0.45)
	}

	hit(value: unknown, who: unknown) {
		Option.map(Schema.decodeUnknownOption(Schema.Struct({at: Spot, dir: Spot, w: Schema.Finite}))(value), hit => {
			const isBig = hit.w > 0.5
			this.sounds(isBig ? 'chop' : 'cut', who)
			this.ink(hit.at, isBig ? 44 : 20, {power: isBig ? 1.6 : 1.15, to: hit.dir})
			this.hall.cast.splashes.mark(isBig ? 'heavy' : 'cut', hit.at, isBig ? 1.35 : 0.8)
			if (!this.isMe(who)) return
			this.stops(heldFor(hit.w))
			this.hall.cam.kick(hit.dir[0] * (1 + hit.w * 2), hit.dir[1] * (0.6 + hit.w), hit.dir[2] * (1 + hit.w * 2))
			this.hall.input.rumble(hit.w, 0.4 + hit.w * 0.5, 60 + hit.w * 120)
		})
	}

	nudge(value: unknown, who: unknown) {
		Option.map(markedAt(value), read => {
			this.sounds('cut', who, 0.8)
			this.ink(read.at, 8, {isRed: true, power: 0.9})
			if (!isFighter(who) || !this.touchesMe(value, who)) return
			this.stops(0.05)
			this.hall.cam.kick(who.vx * 0.12, 0.3, who.vz * 0.12)
			this.hall.input.rumble(0.4, 0.4, 90)
		})
	}

	private touchesMe(value: unknown, who: unknown) {
		return (
			this.isMe(who) ||
			Option.exists(Schema.decodeUnknownOption(Schema.Struct({by: Schema.instanceOf(Fighter)}))(value), read =>
				this.isMe(read.by)
			)
		)
	}

	clash(value: unknown, who: unknown) {
		Option.map(markedAt(value), read => {
			this.sounds('parry', who, 0.8)
			this.hall.cast.splashes.mark('shut', read.at, 0.8)
			if (!this.touchesMe(value, who)) return
			this.stops(0.07)
			this.hall.input.rumble(0.3, 0.9, 110)
		})
	}

	clang(value: unknown, who: unknown) {
		Option.map(Schema.decodeUnknownOption(Schema.Struct({at: Spot, dir: Spot, part: Schema.String}))(value), clang => {
			this.sounds(clang.part === 'door' ? 'wood' : 'stone', who)
			this.sounds('clang', who)
			this.hall.cast.splashes.mark('shut', clang.at, 0.6)
			if (!this.isMe(who)) return
			this.stops(0.09)
			this.hall.cam.kick(clang.dir[0] * -2.4, 0.4, clang.dir[2] * -2.4)
			this.hall.input.rumble(0.9, 1, 160)
		})
	}

	cash(value: unknown, who: unknown) {
		Option.map(Schema.decodeUnknownOption(Schema.Struct({at: Spot, n: Schema.Finite}))(value), cash => {
			this.hall.step(cash.n)
			this.roar('cash')
			this.roar('finish', 0.5 + cash.n * 0.1)
			this.stops(0.1 + 0.006 * cash.n)
			this.hall.cam.kick(0, -2.4 - cash.n * 0.4, 0)
			this.hall.input.rumble(1, 1, 200 + cash.n * 40)
			this.hall.cast.splashes.mark('heavy', cash.at, 1.6 + Number.min(cash.n, 8) * 0.15)
			this.ink(cash.at, 30 + Number.min(cash.n, 8) * 6, {power: 2.1})
			Option.map(placeOf(who), at => {
				this.dust(at, 1.3)
			})
		})
	}

	finish(value: unknown, who: unknown) {
		Option.map(markedAt(value), read => {
			this.roar('finish')
			this.sounds('chop', who)
			this.hall.cast.splashes.mark('heavy', read.at, 2.6)
			this.ink(read.at, 70, {power: 2.1})
			this.stops(0.14)
			this.hall.cam.kick(0, -2.5, 0)
			this.hall.input.rumble(1, 1, 260)
		})
	}

	parry(value: unknown, who: unknown) {
		Option.map(markedAt(value), read => {
			const isMine = this.isMe(who)
			this.hall.play('parry', isMine ? 1 : 0.8, placeOf(who))
			if (isFighter(who)) this.hall.cast.moment(who, 'parry', who.yaw)
			this.stops(isMine ? 0.12 : 0.05)
			this.hall.cast.splashes.mark('back', read.at, 1.7)
			this.ink(read.at, 26, {power: 1.5})
			this.hall.input.rumble(0.4, 1, 160)
		})
	}

	blow(kind: unknown) {
		const boss = this.boss
		const near = this.near
		const isWide = Option.exists(boss.b, blow => Predicate.isNotUndefined(blow.arc))
		if (isWide) this.roar('sweep')
		else if (kind === 'jab' || kind === 'hook' || kind === 'shove') this.roar('jab')
		if (isWide || kind === 'shove') {
			this.hall.cam.kick(rx(boss.yaw) * -1.5 * near, 0, rz(boss.yaw) * -1.5 * near)
			return
		}
		const far = Option.match(boss.b, {
			onNone: Function.constant(3),
			onSome: blow => (blow.ring ? 0 : Number.min(blow.len, 4.2))
		})
		const at = {x: boss.x + fx(boss.yaw) * far, z: boss.z + fz(boss.yaw) * far}
		this.roar('slam', kind === 'jab' ? 0.6 : 1)
		this.dust(at, 2.6)
		this.ink([at.x, this.floorAt(at.x, at.z) + 0.1, at.z], 34, {power: 1.7})
		this.stops(0.03)
		this.hall.cam.kick(0, -3.6 * near, 0)
		this.hall.input.rumble(0.8 * near, 0.3, 160)
	}

	bent(value: unknown) {
		const k = Option.match(Schema.decodeUnknownOption(Schema.Struct({k: Schema.Finite}))(value), {
			onNone: Function.constant(0.5),
			onSome: read => read.k
		})
		this.roar('stone', 0.5 + k * 0.5)
		this.ink(this.bossAt, 10)
	}

	broken() {
		this.roar('plate')
		this.hall.play('dead', 0.5, Option.none())
		this.ink(this.bossAt, 60, {power: 2.2})
		this.dust(this.boss, 2.2)
		this.stops(0.12)
		this.hall.cam.kick(0, -3, 0)
		this.hall.input.rumble(0.7, 0.3, 220)
	}

	rises() {
		this.roar('heave')
		this.roar('roar', 0.6)
		this.dust(this.boss, 2.2)
		this.ink(this.bossAt, 16)
		this.hall.cam.kick(0, 2, 0)
	}

	opens() {
		this.roar('kneel', 0.6)
		this.stops(0.06)
	}

	thud() {
		this.roar('slam', 0.7)
		this.dust(this.boss, 2)
		this.hall.cam.kick(0, -2.5, 0)
	}

	returned(value: unknown) {
		Option.map(markedAt(value), read => {
			this.roar('slam')
			this.roar('chop')
			this.stops(0.12)
			this.ink(read.at, 40, {power: 1.8})
			this.hall.cast.splashes.mark('heavy', read.at, 2)
			this.hall.cam.kick(0, -3, 0)
		})
	}

	dead() {
		this.roar('finish')
		this.hall.play('dead', 1, Option.none())
		this.hold = 0.5
		this.slowmo = 1.6
		this.ink(this.bossAt, 80, {power: 2.6, size: 1.4})
		this.hall.cast.splashes.mark('heavy', this.bossAt, 1.8)
		this.hall.input.rumble(1, 1, 700)
	}

	turning() {
		this.roar('plate')
		this.hold = 0.2
	}

	roars(gain: number, drops: number) {
		this.roar('roar', gain)
		this.dust(this.boss, 1.6 + gain)
		this.ink(this.bossAt, drops, {power: 1 + gain})
		this.hall.cam.kick(0, 3 * gain, 0)
		if (gain >= 1) this.hall.input.rumble(1, 0.4, 600)
	}

	comes(who: unknown) {
		this.sounds('kneel', who, 0.5)
		Option.map(placeOf(who), at => {
			this.ink([at.x, at.y + 0.4, at.z], 16)
		})
	}

	gone(value: unknown) {
		Option.map(markedAt(value), read => {
			this.hall.play('chop', 0.7, Option.some({x: read.at[0], z: read.at[2]}))
			this.ink(read.at, 40, {power: 1.6})
		})
	}

	floored(who: unknown) {
		Option.map(placeOf(who), at => {
			this.hall.play('land', 0.8, Option.some(at))
			this.dust(at, 1.3)
			this.ink([at.x, at.y + 0.1, at.z], 18)
		})
	}

	hop(value: unknown, who: unknown) {
		Option.map(markedAt(value), read => {
			this.sounds('hop', who)
			this.hall.cast.splashes.mark('up', read.at, 1.2)
			this.ink(read.at, 14)
		})
	}

	jump(value: unknown, who: unknown) {
		this.sounds('jump', who)
		if (value !== 'jump3' && value !== 'long' && value !== 'high' && value !== 'back') return
		this.sounds('swing', who, 0.6)
		Option.map(placeOf(who), at => {
			this.hall.cast.splashes.mark('up', [at.x, at.y + 0.05, at.z], 1)
		})
	}

	land(value: unknown, who: unknown) {
		const strength = Option.getOrElse(Schema.decodeUnknownOption(Schema.Finite)(value), Function.constant(0.4))
		this.sounds('land', who, clamp(strength + 0.3))
		if (strength < 0.6) return
		Option.map(placeOf(who), at => {
			this.dust(at, 1)
		})
	}

	hurt(name: typeof Harm.Type, value: unknown, who: unknown) {
		if (!isFighter(who)) return
		const isDown = name === 'down'
		const middle: Vec3 = [who.x, who.y + 1.1, who.z]
		const from = Option.match(markedAt(value), {onNone: () => middle, onSome: read => read.at})
		this.sounds(name, who)
		this.ink(middle, isDown ? 40 : 22, {isRed: true, power: 1.4})
		this.hall.cast.splashes.mark('cut', middle, 0.9)
		this.hall.cast.moment(who, 'hurt', Math.atan2(from[0] - who.x, from[2] - who.z))
		if (!this.isMe(who)) return
		this.stops(0.12)
		this.hall.cam.kick(who.vx * 0.3, 1.6, who.vz * 0.3)
		this.hall.input.rumble(1, 1, isDown ? 420 : 260)
	}

	hook(name: typeof Hook.Type, who: unknown) {
		this.sounds('pull', who)
		if (isFighter(who)) this.hall.cast.moment(who, name, who.yaw)
	}

	link(value: unknown) {
		Option.map(Schema.decodeUnknownOption(Schema.Struct({n: Schema.Finite}))(value), read => {
			this.hall.step(read.n)
			this.hall.play('link', 1, Option.none())
		})
	}

	// A slab or a post gives way.
	falls(what: unknown, drops: number) {
		Option.map(placeOf(what), at => {
			this.hall.play('slam', 0.8, Option.some(at))
			this.hall.play('plate', 1, Option.some(at))
			this.dust(at, 2.4)
			this.ink([at.x, at.y + 0.4, at.z], drops, {power: 1.8})
			if (drops < 10) return
			this.hall.cam.kick(0, -4, 0)
			this.stops(0.08)
		})
	}
}
