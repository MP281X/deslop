// Events are authoritative; positions are
// those the camera sees, including corrections between server frames.
import {Array, Effect, Option, pipe} from 'effect'

import type {HttpClient} from 'effect/http'

import {Blade} from './blade.ts'
import {Brush} from './brush.ts'
import {makeBirds, makeWheat} from './country.ts'
import {Cracks} from './cracks.ts'
import {Embers} from './embers.ts'
import {Flop} from './flop.ts'
import {makeHills} from './hills.ts'
import {Impacts, colourOf} from './impact.ts'
import {Keyhole} from './keyhole.ts'
import {Pen} from './pen.ts'
import {Prints} from './prints.ts'
import {makeProgram} from './program.ts'
import {Shore} from './shore.ts'
import {Spray} from './spray.ts'
import {Stains} from './stains.ts'
import {Wave} from './wave.ts'
import {makeWeather} from './weather.ts'
import {World} from './world.ts'

import type {Standing} from '#hands/subject.ts'
import type {Biome} from '#render/biome.ts'
import type {ActorPose} from '#render/cast.ts'
import type {CameraTuple, Engine, RenderStateOptions} from '#render/engine.ts'
import type {Fighter} from '#rules/fighter.ts'
import type {WireEvent} from '#rules/frame.ts'
import type {Land} from '#rules/land.ts'

export type Picture = {
	readonly aspect: number
	readonly biome: Biome
	readonly calm: boolean
	readonly cam: CameraTuple
	readonly clock: number
	readonly events: readonly WireEvent[]
	readonly metres: number
	readonly pose: (nth: number) => Option.Option<ActorPose>
	readonly seconds: number
	readonly slot: number
	readonly standing: readonly Standing[]
	readonly wall: number
}
export type Effects = {
	readonly draw: (pass: GPURenderPassEncoder) => void
	readonly grow: Effect.Effect<void, never, HttpClient.HttpClient>
	readonly update: (frame: Picture) => RenderStateOptions
}

class Fight {
	private readonly brush = new Brush()
	private readonly impacts: Impacts
	readonly stains: Stains
	readonly prints = new Prints()
	private readonly blades = new WeakMap<Fighter, Blade>()
	private readonly cracks: Cracks
	private readonly embers: Embers
	private readonly flop: Flop
	private readonly keyhole: Keyhole
	private readonly land: Land
	private readonly pen: Pen
	private readonly shore = new Shore()
	private readonly spray: Spray
	private waves: Wave[] = []
	private readonly world = new World()
	constructor(pen: Pen, land: Land, engine: Engine) {
		this.stains = new Stains(engine)
		this.impacts = new Impacts(pen)
		this.embers = new Embers(pen)
		this.cracks = new Cracks(pen, land)
		this.flop = new Flop(pen, land, this.embers)
		this.keyhole = new Keyhole(pen, land)
		this.spray = new Spray(pen)
		this.pen = pen
		this.land = land
	}
	private hear(event: WireEvent, frame: Picture) {
		for (const wave of this.waves) if (wave.shorten(event)) return
		this.waves[this.waves.length] = new Wave(event, colourOf(frame, event.source), this.pen, this.land)
	}
	blade(body: Fighter) {
		const blade = this.blades.get(body) ?? new Blade(body, this.pen)
		this.blades.set(body, blade)
		return blade
	}
	private bladeAt(frame: Picture, slot: number) {
		return pipe(
			frame.standing,
			Array.findFirst(one => one.body.slot === slot),
			Option.map(one => this.blade(one.body))
		)
	}
	private receive(frame: Picture) {
		if (Array.isReadonlyArrayEmpty(frame.events)) return
		for (const event of frame.events) {
			Option.map(this.bladeAt(frame, event.source), blade => {
				Option.map(this.stains.hear(event, frame, blade), impact =>
					this.impacts.hear(impact, frame, blade, this.bladeAt(frame, event.target))
				)
				blade.hear(event)
				if (event.n === 'dashend') blade.trail.stop()
			})
			if (event.n === 'wave') this.hear(event, frame)
			this.flop.hear(event, frame)
			this.cracks.hear(event, frame)
			this.keyhole.hear(event, frame)
			this.spray.hear(event, frame)
			if (!frame.calm) this.world.hear(event, frame.slot, frame.wall, this.pen)
		}
	}
	update(frame: Picture) {
		this.pen.look(frame.cam)
		this.prints.begin(frame.events, frame.wall)
		for (const one of frame.standing) {
			Option.map(frame.pose(one.nth), pose => {
				const blade = this.blade(one.body)
				blade.watch(pose, frame.wall, frame.seconds)
				if (one.nth === 0) {
					if (frame.calm || one.body.away) this.brush.clear()
					else this.brush.touch(frame.wall, pose.pieces, blade.sweep.tip, one.body.fast)
				}
			})
		}
		this.receive(frame)
		this.stains.step(frame)
		for (const one of frame.standing) {
			this.pen.dip(one.colour)
			pipe(
				frame.pose(one.nth),
				Option.filter(() => !one.body.kind.foe),
				Option.map(pose => this.blade(one.body).trail.draw(one.body, pose, this.pen, frame.seconds))
			)
		}
		if (Array.isArrayNonEmpty(this.waves)) {
			this.waves = Array.filter(this.waves, wave => frame.clock - wave.event.t / 1000 <= 1.1)
			for (const wave of this.waves) wave.draw(frame.clock, {edges: !frame.calm && wave.event.source === frame.slot})
		}
		for (const one of frame.standing) {
			this.pen.dip(one.colour)
			this.blade(one.body).draw(frame.wall)
		}
		this.cracks.draw(frame)
		this.flop.draw(frame)
		this.keyhole.draw(frame)
		for (const one of frame.standing) {
			if (one.body.kind.glides && !frame.calm) this.embers.shed(one, frame.wall, frame.seconds)
			this.spray.shed(one, frame.wall, frame.seconds, {calm: frame.calm})
		}
		this.embers.draw(frame.wall)
		this.spray.draw(frame.wall)
		this.impacts.draw(frame)
		for (const one of frame.standing) {
			const blade = this.blade(one.body)
			blade.warn(Math.floor(frame.wall * 24))
			this.prints.add(one, {
				calm: frame.calm,
				dt: frame.seconds,
				ink: this.world.active,
				pen: this.pen,
				red: this.world.redFor(one.body.slot),
				sign: blade.sign,
				wall: frame.wall
			})
		}
		return {
			brush: this.brush.words,
			...this.shore.step(frame),
			...this.world.state(frame.wall, frame.slot, frame.standing)
		}
	}
}

export const makeEffects = Effect.fnUntraced(function* (engine: Engine, land: Land) {
	const pen = new Pen()
	const fight = new Fight(pen, land, engine)
	const [birds, weather, draw] = yield* Effect.all(
		[makeBirds(engine), makeWeather(engine), makeProgram(engine, pen, fight.prints, fight.stains.ground)],
		{concurrency: 'unbounded'}
	)
	const fields = Array.empty<{draw: (pass: GPURenderPassEncoder) => void; update: (frame: Picture) => void}>()
	return {
		draw(pass) {
			birds(pass)
			for (const field of fields) field.draw(pass)
			weather.draw(pass)
			draw(pass)
		},
		grow: Effect.forEach(
			[makeHills(engine), makeWheat(engine)],
			task =>
				pipe(
					task,
					Effect.map(field => {
						fields[fields.length] = field
					}),
					Effect.ignore({log: 'Warn', message: 'The landscape could not be loaded'})
				),
			{concurrency: 'unbounded', discard: true}
		),
		update(frame) {
			for (const field of fields) field.update(frame)
			const state = fight.update(frame)
			weather.gust.update(frame, one => one.body.kind.foe && fight.blade(one.body).sign !== 0)
			return state
		}
	} satisfies Effects
})
