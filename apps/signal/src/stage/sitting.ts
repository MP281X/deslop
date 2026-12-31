// The figure sits down and waits: it drops its sword, the bar tears where it stood, and it looks around until it can go on.
import {Array, Effect, FiberHandle, MutableRef, Number, Option, Schema, pipe} from 'effect'

import {find, percent, place} from './cutout.ts'
import {BLADE, GROUND, SEATS} from './drawing.ts'
import restInkUrl from './rest-ink.webp?url'

// The torn edge of the bar, from top to bottom.
const TEAR: readonly {readonly across: number; readonly down: number}[] = [
	{across: -0.011, down: 0},
	{across: 0.009, down: 0.24},
	{across: -0.013, down: 0.41},
	{across: 0.015, down: 0.63},
	{across: -0.007, down: 0.8},
	{across: 0.008, down: 1}
]

// Why it sits: the line broke, our own work did not come, the world is full, or this browser can't play at all.
export const Wait = Schema.Literals(['full', 'line', 'none', 'ours'])

// Whether it sits already and only waits for something else now, and at which share the bar tears.
export type Sat = {readonly already: boolean; readonly share: number}

// The blade with its middle at `x`, `y`. As drawn it leans by 23 degrees.
function bladeAt(x: number, y: number, turn: number) {
	const across = Number.round((x - BLADE.x) / BLADE.width - 0.5, 3)
	const down = Number.round((y - BLADE.y) / BLADE.height - 0.5, 3)
	return `translate(${percent(across)},${percent(down)}) rotate(${turn - 23}deg)`
}

// In his hand, and where it falls: our own fault leaves it stuck in the ground, any other wait lying flat.
const HELD = `${bladeAt(976 + 419 / 2, 1547 + 275 / 2, -90 - (Math.atan2(275, 419) * 180) / Math.PI)} scale(.85)`
const STUCK = {at: bladeAt(1452, GROUND + 95 - 592 / 2, 187), easing: 'cubic-bezier(.6,0,.9,.6)', lasts: 260}
const FLAT = {at: bladeAt(1085, GROUND - 20, 91), easing: 'cubic-bezier(.45,.1,.7,1.25)', lasts: 380}

export const makeSitting = Effect.fnUntraced(function* (options: {readonly still: boolean}) {
	const looks = yield* FiberHandle.makeRuntime<never>()
	const draws = yield* FiberHandle.makeRuntime<never>()
	const blade = yield* find('blade')
	const ink = yield* find('ink')
	const sword = yield* find('part-sword')
	const torn = yield* find('torn')
	const heads = Array.fromIterable(document.querySelectorAll('.head'))
	const move = MutableRef.make(Option.none<Animation>())

	place(blade, BLADE, 0.635)
	yield* Effect.forEach(SEATS, seat => Effect.map(find(seat.id), el => place(el, seat.box)), {
		concurrency: 1,
		discard: true
	})
	ink.addEventListener('load', () => {
		ink.classList.add('here')
	})
	ink.addEventListener('error', () => {
		draws(
			Effect.andThen(
				Effect.sleep('2 seconds'),
				Effect.sync(() => {
					ink.setAttribute('src', `${restInkUrl}?${performance.now()}`)
				})
			)
		)
	})

	function face(id: string) {
		for (const head of heads) head.classList.toggle('on', head.id === id)
	}
	function turns(id: string, after: number) {
		return Effect.andThen(
			Effect.sleep(after),
			Effect.sync(() => {
				face(id)
			})
		)
	}
	const looksAround = options.still
		? Effect.void
		: turns('back', 2600).pipe(Effect.andThen(turns('low', 1500)), Effect.forever)

	function moves(frames: Keyframe[], timing: KeyframeAnimationOptions) {
		Option.map(move.current, animation => {
			animation.cancel()
		})
		move.current = options.still ? Option.none() : Option.some(blade.animate(frames, timing))
	}
	function holdsSword() {
		return Option.exists(Number.parse(getComputedStyle(sword).opacity), opacity => opacity > 0.5)
	}

	return {
		looksUp() {
			face('up')
			looks(Effect.andThen(turns('low', 1100), looksAround))
		},
		rises() {
			face('')
			looks(Effect.void)
			const lay: string = blade.style.transform
			blade.style.setProperty('opacity', '0')
			moves(
				[
					{opacity: 1, transform: lay},
					{opacity: holdsSword() ? 1 : 0, transform: HELD}
				],
				{duration: 240, easing: 'cubic-bezier(.3,.1,.3,1)'}
			)
		},
		sits(wait: typeof Wait.Type, sat: Sat) {
			const at = Number.clamp(sat.share, {maximum: 0.985, minimum: 0.02}) + 0.016
			const edge = pipe(
				TEAR,
				Array.map(point => `${percent(at + point.across)} ${percent(point.down)}`),
				Array.join(',')
			)
			torn.style.setProperty('clip-path', `polygon(${edge},100% 100%,100% 0)`)
			face('low')
			looks(looksAround)
			if (wait === 'none') {
				blade.style.setProperty('opacity', '0')
				ink.setAttribute('src', restInkUrl)
				return
			}
			// The blade falls from his hand, from where it lies already, or from above if the sword had not come yet.
			const to = wait === 'ours' ? STUCK : FLAT
			const held = !sat.already && holdsSword()
			const loose: string = sat.already ? getComputedStyle(blade).transform : 'translateY(-30%) rotate(30deg)'
			blade.style.setProperty('transform', to.at)
			blade.style.setProperty('opacity', '1')
			moves(
				[
					{opacity: held || sat.already ? 1 : 0, transform: held ? HELD : loose},
					{opacity: 1, transform: to.at}
				],
				{duration: to.lasts, easing: to.easing}
			)
		}
	}
})
