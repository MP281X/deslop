// Which look draws. A new one is made ready a little in every frame while the old one goes on, and once made it stays.
import {MutableHashMap, MutableHashSet, Option, Result, pipe} from 'effect'

import {LOOKS} from './list.ts'
import type {Look, Picture, Thing} from './look.ts'
import {wear} from './skin.ts'
import type {Stage} from './stage.ts'
import {makeThings} from './things.ts'

import type {Camera} from '#game/camera.ts'
import {picked} from '#game/game.ts'
import type {World} from '#game/world.ts'

export class Easel {
	private readonly stage: Stage
	private readonly things: readonly Thing[]
	private readonly made = MutableHashMap.empty<Look, Picture>()
	private readonly failed = MutableHashSet.empty<Look>()
	private readonly making = MutableHashMap.empty<Look, Generator<boolean, Picture>>()
	private shown = Option.none<{readonly look: Look; readonly picture: Picture}>()

	constructor(stage: Stage) {
		this.stage = stage
		this.things = makeThings(stage)
	}

	// This phone cannot draw it: it says so once, and draws today's look instead.
	private fail(look: Look, error: unknown) {
		MutableHashSet.add(this.failed, look)
		MutableHashMap.remove(this.made, look)
		MutableHashMap.remove(this.making, look)
		this.shown = Option.filter(this.shown, shown => shown.look !== look)
		// What it left half made is not for the next one.
		this.stage.take()
		reportError(error)
	}

	private make(look: Look) {
		// Milliseconds of this frame; with nothing to show yet it takes more.
		const isRiding = Option.isSome(this.shown)
		const until = performance.now() + (isRiding ? 4 : 60)
		// One left halfway goes on where it was.
		const steps = pipe(
			this.making,
			MutableHashMap.get(look),
			Option.getOrElse(() => wear(this.stage, look, {isRiding, things: this.things}))
		)
		MutableHashMap.set(this.making, look, steps)
		while (performance.now() < until) {
			const step = Result.try(() => steps.next())
			if (Result.isFailure(step)) {
				this.fail(look, step.failure)
				return
			}
			if (step.success.done === true) {
				MutableHashMap.set(this.made, look, step.success.value)
				MutableHashMap.remove(this.making, look)
				return
			}
			if (isRiding && step.success.value) return
		}
	}

	// Says whether there is a picture.
	draw(world: World, camera: Camera) {
		const wanted = picked(LOOKS, world.choice.one.look)
		const look = MutableHashSet.has(this.failed, wanted) ? LOOKS[0] : wanted
		if (!MutableHashMap.has(this.made, look) && !MutableHashSet.has(this.failed, look)) this.make(look)
		this.shown = pipe(
			this.made,
			MutableHashMap.get(look),
			Option.map(picture => ({look, picture})),
			Option.orElse(() => this.shown)
		)
		return Option.exists(this.shown, shown => {
			const drawn = Result.try(() => {
				shown.picture.draw(world, camera)
			})
			if (Result.isFailure(drawn)) this.fail(shown.look, drawn.failure)
			return Result.isSuccess(drawn)
		})
	}
}
