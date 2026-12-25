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

type Making = {readonly look: Look; readonly steps: Generator<boolean, Picture>}

export class Easel {
	private readonly stage: Stage
	private readonly things: readonly Thing[]
	private readonly made = MutableHashMap.empty<Look, Picture>()
	private readonly failed = MutableHashSet.empty<Look>()
	private making = Option.none<Making>()
	private shown = Option.none<{readonly look: Look; readonly picture: Picture}>()

	constructor(stage: Stage) {
		this.stage = stage
		this.things = makeThings(stage)
	}

	// This phone cannot draw it: it says so once, and draws today's look instead.
	private fail(look: Look, error: unknown) {
		MutableHashSet.add(this.failed, look)
		MutableHashMap.remove(this.made, look)
		this.making = Option.filter(this.making, making => making.look !== look)
		this.shown = Option.filter(this.shown, shown => shown.look !== look)
		reportError(error)
	}

	private begin(look: Look) {
		return {
			look,
			steps: wear(this.stage, look, {isRiding: Option.isSome(this.shown), things: this.things})
		} satisfies Making
	}

	private make(look: Look) {
		// Milliseconds of this frame; with nothing to show yet it takes more.
		const isRiding = Option.isSome(this.shown)
		const until = performance.now() + (isRiding ? 4 : 60)
		const making = pipe(
			this.making,
			Option.filter(old => old.look === look),
			Option.getOrElse(() => this.begin(look))
		)
		this.making = Option.some(making)
		while (performance.now() < until) {
			const step = Result.try(() => making.steps.next())
			if (Result.isFailure(step)) {
				this.fail(look, step.failure)
				return
			}
			if (step.success.done === true) {
				MutableHashMap.set(this.made, look, step.success.value)
				this.making = Option.none()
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
