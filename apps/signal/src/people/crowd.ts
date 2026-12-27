// Everybody in a world who is not a knight: the people at work, the enemy, and the soft dark under their feet.
import {Array, Effect, Option, Record} from 'effect'

import type {HttpClient} from 'effect/http'
import {Group, Texture} from 'three'
import type {Camera, ShaderMaterial} from 'three'

import {Enemy} from './enemy.ts'
import {Figure} from './figure.ts'
import type {posesOf} from './figure.ts'
import type {Sewn} from './garment.ts'
import {lineMaterial, paintMaterial} from './ink.ts'
import {sew} from './kiln.ts'
import peopleUrl from './people.webp?url'
import {Shadows} from './shadows.ts'

import {strikable} from '#brush/struck.ts'
import type {Strike} from '#brush/struck.ts'
import type {Body, FoeKind, FoeView} from '#rules/body.ts'
import type {Vec3} from '#rules/math.ts'
import type {Place} from '#rules/place.ts'
import type {Drawing} from '#stage/drawing.ts'
import {raw} from '#stage/raw.ts'
import {fetchPicture} from '#worlds/files.ts'
import type {WorldFileError} from '#worlds/files.ts'

type Rival = {readonly enemy: Enemy; readonly figure: Figure}

export class Crowd {
	edge: Vec3[] = []
	blade: Vec3 = [0, 0, 0]
	readonly ready: Effect.Effect<void, WorldFileError, HttpClient.HttpClient>
	readonly root = new Group()
	// What the strokes tell when they hit the enemy.
	readonly strike: Strike
	private readonly drawing: Drawing
	private materials: readonly ShaderMaterial[] = []
	private readonly place: Place
	private readonly plate = new Texture()
	private readonly rivals: Readonly<Record<FoeKind, Option.Option<Rival>>>
	private readonly shadows: Shadows

	constructor(options: {readonly drawing: Drawing; readonly place: Place}) {
		this.drawing = options.drawing
		this.place = options.place

		this.rivals = {doorman: Option.some(this.rival('doorman')), reaper: Option.some(this.rival('reaper'))}
		this.strike = strikable(this.root)
		for (const material of this.materials) raw(material, {isCasting: true})
		this.shadows = new Shadows(options.place, 1)
		this.root.add(this.shadows.mesh)
		for (const rival of Array.getSomes(Record.values(this.rivals))) this.drawing.castFrom(rival.figure.mesh)

		// The picture is stored from its top, the shader reads it from its foot.
		this.plate.flipY = false
		this.ready = Effect.map(fetchPicture(peopleUrl, 'flipY'), picture => {
			this.plate.image = picture
			this.plate.needsUpdate = true
		})
	}

	private figure(name: string, geometry: Sewn, most: number, poses: ReturnType<typeof posesOf>) {
		const uniforms = {...this.drawing.light.uniforms, peoplePlate: {value: this.plate}, poses: {value: poses}}
		const paint = paintMaterial(uniforms, this.drawing.light)
		const line = lineMaterial(uniforms)
		const figure = new Figure({geometry, line, most, name, paint})
		this.materials = [...this.materials, paint, line]
		this.root.add(figure.mesh, figure.ink)
		return figure
	}

	private rival(kind: FoeKind) {
		const enemy = new Enemy(kind)
		return {enemy, figure: this.figure(enemy.name, sew(kind), 1, enemy.poses)} satisfies Rival
	}

	// The enemy as it stands now. Its shadow can fall into the picture while it is outside, so it is always drawn.
	private pose(clock: number, foe: FoeView) {
		Option.map(this.rivals[foe.kind], one => {
			one.enemy.step(clock, foe)
			one.figure.show([one.enemy.stand(foe)], {isInked: true})
			this.edge = one.enemy.edge
			this.blade = one.enemy.blade
		})
	}

	door(foe: FoeView) {
		if (foe.kind !== 'doorman') return Option.none()
		return Option.map(this.rivals.doorman, one => one.enemy.door(foe.yaw))
	}

	move(clock: number, bodies: readonly Body[], foe: FoeView) {
		// Strokes meet the blade where it is at this very step.
		if (foe.kind === 'doorman' || Array.some(bodies, body => body.isFighting)) this.pose(clock, foe)
		else for (const rival of Option.toArray(this.rivals[foe.kind])) rival.enemy.watch(clock, foe)
	}

	update(clock: number, foe: FoeView, _camera: Camera) {
		for (const rival of Array.getSomes(Record.values(this.rivals))) {
			if (rival.enemy.kind !== foe.kind) rival.figure.show([], {isInked: false})
		}
		this.pose(clock, foe)
		this.shadows.lay([{at: foe.at, long: 1.55, wide: 1.31}])
	}

	dispose() {
		for (const rival of Array.getSomes(Record.values(this.rivals))) {
			this.drawing.castNoMore(rival.figure.mesh)
			rival.figure.dispose()
			rival.enemy.poses.dispose()
		}
		for (const material of this.materials) material.dispose()

		this.plate.dispose()
		this.shadows.dispose()
		this.place.ground.setBystanders([])
		this.root.removeFromParent()
	}
}
