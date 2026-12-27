// One knight as they are seen: body, cloak and the ink inside, mine or a friend's.
import {Array, Effect, Number, Option} from 'effect'

import {Group, Mesh} from 'three'
import type {BufferGeometry, ShaderMaterial} from 'three'

import {Actor} from './actor.ts'
import {Bones} from './bones.ts'
import {Cloak} from './cloak.ts'
import {dressFor, undress} from './dress.ts'
import type {Dress} from './dress.ts'
import {AHEAD, LEFT, NOWHERE, UP} from './frames.ts'
import type {Arm, Footfall, Frame, Leg, Pose} from './pose.ts'
import {robeOf} from './robes.ts'
import {Skin} from './skin.ts'

import {blushing} from '#brush/struck.ts'
import type {Blush} from '#brush/struck.ts'
import {RESTING} from '#rules/body.ts'
import type {Body, FoeView} from '#rules/body.ts'
import {damp} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import type {Place} from '#rules/place.ts'
import type {Drawing} from '#stage/drawing.ts'
import {raw} from '#stage/raw.ts'
import type {Sight} from '#stage/sight.ts'

const TICK = 1 / 120
// A few steps of a run before the first picture, so that nothing is set up while somebody plays.
const PRIMED = {gains: 0.84, steps: 14, top: 6.7}
const STILL: Frame = [LEFT, UP, AHEAD, NOWHERE]
const ARM: Arm = {elbow: NOWHERE, hand: NOWHERE, root: NOWHERE}
const LEG: Leg = {ankle: NOWHERE, boot: STILL, hip: NOWHERE, isPlanted: false, knee: NOWHERE}
// Before the first step.
const NOBODY: Pose = {
	arms: [ARM, ARM],
	chest: STILL,
	empty: 1,
	grips: [STILL, STILL],
	head: STILL,
	isFighting: false,
	legs: [LEG, LEG],
	mode: 'rest',
	pelvis: STILL,
	since: 0,
	spine: [],
	time: 0,
	tip: NOWHERE,
	two: 0,
	velocity: NOWHERE,
	yaw: 0
}

export type KnightOptions = {
	readonly drawing: Drawing
	// From 0 to 7: 0 is the first knight's own.
	readonly mask: number
	readonly place: Place
}

function meshOf(name: string, geometry: BufferGeometry, material: ShaderMaterial) {
	const mesh = new Mesh(geometry, material)
	mesh.name = name
	mesh.frustumCulled = false
	return mesh
}

export class Knight {
	pose = NOBODY
	readonly ready
	readonly root = new Group()
	private actor = Option.none<Actor>()
	private readonly blush: Blush
	private readonly bones = new Bones()
	private readonly cloak = new Cloak()
	private readonly drawing: Drawing
	private readonly dress: Dress
	private readonly skin: Skin

	constructor(options: KnightOptions) {
		this.drawing = options.drawing
		this.dress = dressFor(options.drawing)
		this.skin = new Skin({
			bones: this.bones,
			cloak: this.cloak,
			drawing: options.drawing,
			mask: options.mask,
			vellum: this.dress.vellum
		})
		this.root.name = 'hero'
		const stone = meshOf('Bone and cut stone', this.dress.empty, this.skin.stone)
		const outline = meshOf('hero-ink', this.dress.empty, this.skin.outline)
		this.root.add(
			stone,
			outline,
			meshOf('cloak', this.dress.mantle, this.skin.cloak),
			meshOf('Knight’s living ink', this.dress.spirit, this.skin.ink)
		)
		this.blush = blushing(this.root)
		for (const material of this.skin.materials) raw(material, {isCasting: true})
		this.drawing.castFrom(this.root)
		this.ready = Effect.map(this.dress.parts, parts => {
			stone.geometry = parts.castings.stone
			outline.geometry = parts.castings.outline
			this.actor = Option.some(new Actor(parts.motion, options.place, this.cloak))
			return parts.motion
		})
	}

	private draw(dt: number, pose: Pose) {
		this.pose = pose
		this.bones.follow(pose)
		this.skin.step(dt, pose, this.cloak)
	}

	prime(body: Body) {
		const act = {...RESTING, kind: 'run'} as const
		for (const actor of Option.toArray(this.actor)) {
			Array.reduce(Array.range(1, PRIMED.steps), body.z, (z, step) => {
				const pace = Number.min(PRIMED.top, step * PRIMED.gains)
				const running = {...body, act, dx: 0, dz: -pace, isJumped: step === 1, pace, z}
				this.draw(TICK, actor.step(TICK, {blade: NOWHERE, body: running, foe: {at: NOWHERE}}, Option.none()).pose)
				return z - pace * TICK
			})
		}
	}

	// `blade` is the middle of the enemy's: a parry meets it there.
	step(dt: number, seen: {readonly blade: Vec3; readonly body: Body; readonly foe: FoeView}, sight: Sight) {
		this.root.visible = seen.body.act.kind !== 'lost'
		this.dress.sharpen()
		this.blush.step(dt, seen.body)
		return Option.match(this.actor, {
			onNone: Array.empty<Footfall>,
			onSome: actor => {
				const drawn = actor.step(dt, seen, Option.some(sight))
				this.draw(dt, drawn.pose)
				return drawn.footfalls
			}
		})
	}

	// The colour of a friend's seat, or nobody's: my own teal.
	wear(seat: Option.Option<number>) {
		this.skin.robe.value = robeOf(this.drawing.hand, seat)
	}

	// Lets the eyes through, as much as `share` of it.
	clear(dt: number, share: number) {
		this.skin.thin.value = damp(this.skin.thin.value, share, 9, dt)
		if (this.skin.thin.value < 0.02) this.skin.thin.value = 0
	}

	dispose() {
		this.drawing.castNoMore(this.root)
		this.root.removeFromParent()
		this.skin.dispose()
		undress(this.drawing, this.dress)
	}
}
