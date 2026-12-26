// Everybody in a world who is not a knight: the people at work, the enemy, and the soft dark under their feet.
import {Array, Effect, Number, Option, Record} from 'effect'

import type {HttpClient} from 'effect/http'
import {Group, Texture} from 'three'
import type {Camera, ShaderMaterial} from 'three'

import {sewCart} from './cart.ts'
import {Enemy} from './enemy.ts'
import {Figure, View} from './figure.ts'
import type {Ball, posesOf} from './figure.ts'
import type {Sewn} from './garment.ts'
import {lineMaterial, paintMaterial} from './ink.ts'
import peopleUrl from './people.webp?url'
import {Shadows} from './shadows.ts'
import type {Patch} from './shadows.ts'
import {FoundryStaff} from './staff-foundry.ts'
import {GardenStaff} from './staff-garden.ts'
import {HarbourStaff} from './staff-harbour.ts'
import {Poses} from './staff.ts'
import type {Staff} from './staff.ts'
import {plus} from './vectors.ts'
import {sewWorker} from './worker.ts'

import {strikable} from '#brush/struck.ts'
import type {Strike} from '#brush/struck.ts'
import type {Motion} from '#hero/row.ts'
import type {WorldId} from '#places/list.ts'
import type {Body, FoeKind, FoeView} from '#rules/body.ts'
import type {Vec3} from '#rules/math.ts'
import type {Place} from '#rules/place.ts'
import type {Drawing} from '#stage/drawing.ts'
import {raw} from '#stage/raw.ts'
import {fetchPicture} from '#worlds/files.ts'
import type {WorldFileError} from '#worlds/files.ts'

const BALL_OF_WORKER: Ball = {ahead: 0, high: 1.04, radius: 1.598}
const BALL_OF_CART: Ball = {ahead: 1.64, high: 0.68, radius: 1.491}
// Seconds after its fall the enemy lies still and is in the way.
const SETTLED = 0.87
const STAFFS: Readonly<Record<WorldId, (place: Place) => Staff>> = {
	foundry: place => new FoundryStaff(place),
	garden: () => new GardenStaff(),
	harbour: () => new HarbourStaff()
}

type Rival = {readonly enemy: Enemy; readonly figure: Figure}

export class Crowd {
	blade: Vec3 = [0, 0, 0]
	readonly ready: Effect.Effect<void, WorldFileError, HttpClient.HttpClient>
	readonly root = new Group()
	// What the strokes tell when they hit the enemy.
	readonly strike: Strike
	private readonly cart: Option.Option<Figure>
	private readonly drawing: Drawing
	private materials: readonly ShaderMaterial[] = []
	private readonly place: Place
	private readonly plate = new Texture()
	private readonly poses: Poses
	recording = Option.none<Motion>()
	private readonly rivals: Readonly<Record<FoeKind, Option.Option<Rival>>>
	private readonly shadows: Shadows
	private readonly staff: Staff
	private readonly workers: Figure
	private readonly world: WorldId

	constructor(options: {readonly drawing: Drawing; readonly place: Place; readonly world: WorldId}) {
		this.drawing = options.drawing
		this.place = options.place
		this.world = options.world
		this.staff = STAFFS[options.world](options.place)
		this.poses = new Poses(this.staff)
		this.workers = this.figure('folk', sewWorker(), this.staff.workers.length, this.poses.texture)
		this.cart = Array.isReadonlyArrayNonEmpty(this.poses.carts())
			? Option.some(this.figure('cart', sewCart(), this.poses.carts().length, this.poses.texture))
			: Option.none()
		this.rivals = {
			doorman: this.world === 'foundry' ? Option.some(this.rival('doorman')) : Option.none(),
			reaper: Option.some(this.rival('reaper'))
		}
		this.strike = strikable(this.root)
		for (const material of this.materials) raw(material, {isCasting: true})
		this.shadows = new Shadows(options.place, Number.increment(this.staff.workers.length))
		this.root.add(this.shadows.mesh)
		for (const rival of Array.getSomes(Record.values(this.rivals))) this.drawing.castFrom(rival.figure.mesh)
		this.place.ground.setBystanders(this.staff.bystanders())
		// The picture is stored from its top, the shader reads it from its foot.
		this.plate.flipY = false
		this.ready = Effect.map(fetchPicture(peopleUrl, 'flipY'), picture => {
			this.plate.image = picture
			this.plate.needsUpdate = true
		})
	}

	private figure(name: string, geometry: Sewn, most: number, poses: ReturnType<typeof posesOf>) {
		const uniforms = {...this.drawing.light.uniforms, peoplePlate: {value: this.plate}, poses: {value: poses}}
		const paint = paintMaterial(uniforms, this.drawing.light, this.world)
		const line = lineMaterial(uniforms)
		const figure = new Figure({geometry, line, most, name, paint})
		this.materials = [...this.materials, paint, line]
		this.root.add(figure.mesh, figure.ink)
		return figure
	}

	private rival(kind: FoeKind) {
		const enemy = new Enemy(kind)
		return {enemy, figure: this.figure(enemy.name, enemy.sew(this.world), 1, enemy.poses)} satisfies Rival
	}

	// The enemy as it stands now. Its shadow can fall into the picture while it is outside, so it is always drawn.
	private pose(clock: number, foe: FoeView) {
		Option.map(Option.all({motion: this.recording, rival: this.rivals[foe.kind]}), one => {
			one.rival.enemy.step(clock, foe, one.motion)
			one.rival.figure.show([one.rival.enemy.stand(foe)], {isInked: true})
			this.blade = one.rival.enemy.blade
		})
	}

	door(foe: FoeView) {
		if (foe.kind !== 'doorman') return Option.none()
		return Option.map(this.rivals.doorman, one => one.enemy.door(foe.yaw))
	}

	move(clock: number, bodies: readonly Body[], foe: FoeView) {
		const isOver = foe.fallen > SETTLED
		this.staff.move(clock, bodies, {isOver})
		this.place.ground.setBystanders([
			...this.staff.bystanders(),
			...(isOver ? [{r: 0.46, tall: 0.455, x: foe.at[0], y: foe.at[1], z: foe.at[2]}] : [])
		])
		// Strokes meet the blade where it is at this very step.
		if (foe.kind === 'doorman' || Array.some(bodies, body => body.isFighting)) this.pose(clock, foe)
		else for (const rival of Option.toArray(this.rivals[foe.kind])) rival.enemy.watch(clock, foe)
	}

	update(clock: number, foe: FoeView, camera: Camera) {
		const view = new View(camera)
		this.poses.step(clock)
		for (const rival of Array.getSomes(Record.values(this.rivals))) {
			if (rival.enemy.kind !== foe.kind) rival.figure.show([], {isInked: false})
		}
		this.pose(clock, foe)
		this.workers.showSeen(this.poses.stands(), view, BALL_OF_WORKER)
		Option.map(this.cart, cart => {
			cart.showSeen(this.poses.carts(), view, BALL_OF_CART)
		})
		this.shadows.lay([
			...Array.map(this.staff.workers, worker => ({at: worker.at, long: 1.024, wide: 0.864})),
			...this.wide(foe)
		])
	}

	// The bigger patches: under the cart, and in the garden under the enemy.
	private wide(foe: FoeView) {
		if (this.world === 'garden') return [{at: foe.at, long: 1.6, wide: 1.4}] satisfies readonly Patch[]
		return Array.map(this.poses.carts(), cart => ({
			at: plus(cart.at, [Math.sin(cart.yaw), 0, Math.cos(cart.yaw)], 1.68),
			long: 1.73,
			wide: 1.46
		}))
	}

	dispose() {
		for (const rival of Array.getSomes(Record.values(this.rivals))) {
			this.drawing.castNoMore(rival.figure.mesh)
			rival.figure.dispose()
			rival.enemy.poses.dispose()
		}
		this.workers.dispose()
		Option.map(this.cart, cart => {
			cart.dispose()
		})
		for (const material of this.materials) material.dispose()
		this.poses.texture.dispose()
		this.plate.dispose()
		this.shadows.dispose()
		this.place.ground.setBystanders([])
		this.root.removeFromParent()
	}
}
