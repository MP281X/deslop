// Strokes, splashes, sparks and warnings of everybody in a world: two meshes, however many fight.
import {Array, Effect, Function, HashSet, MutableHashMap, Option, pipe} from 'effect'

import {Group, Mesh, Vector3} from 'three'
import type {Object3D} from 'three'

import {Cards} from './cards.ts'
import {Fencer} from './fencer.ts'
import type {Fighter} from './fencer.ts'
import {Fires} from './fires.ts'
import {Ink} from './ink.ts'
import type {Blade, Manner} from './ribbon.ts'
import {Ribbons} from './ribbons.ts'
import {sickleOf} from './sickle.ts'
import type {Strike} from './struck.ts'

import type {FoeView, Happening} from '#rules/body.ts'
import type {Vec3} from '#rules/math.ts'
import type {Drawing, Stage} from '#stage/drawing.ts'
import {openPictures} from '#worlds/pictures.ts'
import type {Pictures} from '#worlds/pictures.ts'

const WIND: Vec3 = [0.54, 0.21, -0.19]
// The enemy's stroke, among those of the knights.
const FOE = -1

// A sweep reaches a knight a thirtieth of a second after it starts, so its drawing begins with the last of the wind-up.
function isSweeping(foe: FoeView) {
	const progress = Option.getOrElse(foe.progress, Function.constant(0))
	return (foe.action === 'strike' && progress < 0.62) || (foe.action === 'warn' && progress > 0.8)
}

export type BrushOptions = {
	// Where the enemy's mesh hangs, and how it shows a blow.
	readonly crowd: {readonly root: Object3D; readonly strike: Strike}
	readonly drawing: Drawing
	readonly stage: Stage
}

export class Brush {
	// The sheet with all drawings. Nothing shows before it is there.
	readonly ready
	readonly root = new Group()
	private readonly cards: Cards
	private readonly eye = new Vector3()
	private readonly fencers = MutableHashMap.empty<number, Fencer>()
	private fires = Option.none<Fires>()
	private readonly ink: Ink
	private manner: Manner = 'hook'
	private news: readonly Happening[] = []
	private readonly options: BrushOptions
	private pictures = Option.none<Pictures>()
	private readonly ribbons: Ribbons
	private readonly strokes: Mesh
	private wasSwept = false

	constructor(options: BrushOptions) {
		this.options = options
		this.ink = new Ink(options.drawing.hand, WIND)
		this.cards = new Cards(options.drawing, options.stage.place.ground)
		this.ribbons = new Ribbons(this.cards)
		const cards = new Mesh(this.cards.geometry, this.ink.cards)
		cards.renderOrder = 20
		this.strokes = new Mesh(this.ribbons.strip.geometry, this.ink.strip)
		this.strokes.renderOrder = 21
		this.strokes.visible = false
		cards.frustumCulled = false
		this.strokes.frustumCulled = false
		this.root.add(cards, this.strokes)
		this.ready = Effect.flatMap(openPictures(options.stage, [this.ink.sheet()], {isPressed: false}), pictures => {
			this.pictures = Option.some(pictures)
			return pictures.sharpen()
		})
	}

	// Drawn at the next step, when knights and enemy have taken the pose of the blow.
	tell(happening: Happening) {
		this.news = Array.append(this.news, happening)
	}

	// Once 120 times a second, after everybody has moved. `clock` is the one the crowd moves by.
	step(dt: number, knights: readonly Fighter[], foe: FoeView, clock: number) {
		const sickle = sickleOf(this.options.crowd.root, {isDoor: foe.kind === 'doorman'})
		const strike = this.options.crowd.strike
		const both = this.meet(knights)
		this.light()
		for (const one of both) {
			const own = Array.filter(this.news, happening => happening.by === one.knight.id)
			one.fencer.arrive(dt, one.knight, own, {foe, sickle, strike})
		}
		this.news = []
		strike.step(dt, foe)
		for (const one of both) one.fencer.cut(one.knight)
		this.sweep(knights, foe, sickle)
		for (const fires of Option.toArray(this.fires)) {
			fires.step(
				clock,
				Array.map(knights, knight => knight.body)
			)
		}
		for (const one of both) one.fencer.lie(one.knight)
		this.show(dt)
	}

	// Everybody who is here with whoever draws for them; nothing stays of those who left.
	private meet(knights: readonly Fighter[]) {
		const here = HashSet.fromIterable(Array.map(knights, knight => knight.id))
		MutableHashMap.forEach(this.fencers, (fencer, id) => {
			if (HashSet.has(here, id)) return
			fencer.leave()
			MutableHashMap.remove(this.fencers, id)
		})
		return Array.map(knights, knight => {
			const fencer = pipe(
				this.fencers,
				MutableHashMap.get(knight.id),
				Option.getOrElse(() => new Fencer(knight.id, this.options.drawing, this.cards, this.ribbons))
			)
			MutableHashMap.set(this.fencers, knight.id, fencer)
			return {fencer, knight}
		})
	}

	// The fires of the foundry, once its light is known.
	private light() {
		if (this.options.drawing.hand !== 'foundry' || Option.isSome(this.fires)) return
		this.fires = Option.some(new Fires(this.cards, WIND))
	}

	private sweep(knights: readonly Fighter[], foe: FoeView, sickle: Option.Option<Blade>) {
		const isSwept = Array.some(knights, knight => knight.body.isFighting) && isSweeping(foe)
		if (isSwept) this.manner = foe.attack === 'redLunge' || foe.kind === 'doorman' ? 'red' : 'hook'
		if (!isSwept && !this.wasSwept) return
		// The last point is where it struck.
		for (const blade of Option.toArray(sickle)) this.ribbons.cut(FOE, blade, this.manner)
		if (!isSwept) this.ribbons.end(FOE)
		this.wasSwept = isSwept
	}

	private show(dt: number) {
		this.ribbons.rest()
		this.cards.time += dt
		this.ink.turn(this.cards.time)
		this.eye.setFromMatrixPosition(this.options.stage.camera.matrixWorld)
		this.strokes.visible = this.ribbons.draw(this.eye.toArray())
	}

	dispose() {
		for (const pictures of Option.toArray(this.pictures)) pictures.dispose()
		this.ink.dispose()
		this.cards.geometry.dispose()
		this.ribbons.strip.geometry.dispose()
	}
}
