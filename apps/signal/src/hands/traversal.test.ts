import {assert, describe, it} from '@effect/vitest'

import {Array, Function, MutableRef, Option, Struct} from 'effect'

import {Asks} from './asks.ts'
import {Camera} from './camera.ts'
import {feel} from './feel.ts'
import {clicks} from './mouse.ts'
import {Press} from './presses.ts'
import {Touch} from './touch.ts'
import {coalesced, shortcut} from './waiting.ts'

import {Game} from '#rules/game.ts'
import {RAD, forRange} from '#rules/math.ts'
import {ActorInput, FRIENDS, HZ, RUN, Word} from '#rules/wire.ts'
import {createTestLand} from '#test/land.ts'

const PAGE = {aspect: 16 / 9, calm: false, standing: []}

describe('touch regrip sprint, keyboard shortcut safety and camera elasticity', () => {
	it('preserves touch sprint across short thumb regrips', () => {
		const touch = new Touch()
		touch.resize({high: 678, left: 0, low: 0, right: 0, top: 0, wide: 466})
		// Land left thumb and push past sprint threshold (PAST.most = 84 pt).
		touch.down({at: 100, id: 1, still: false, x: 100, y: 560})
		touch.move({at: 150, id: 1, x: 100, y: 460})
		touch.tick(150)
		assert.isAbove(Math.hypot(touch.stick.x, touch.stick.y), 1.1)
		// Lift thumb for 150 ms and land nearby (short regrip).
		touch.up({at: 200, id: 1, x: 100, y: 460}, 'released')
		touch.tick(200)
		touch.down({at: 350, id: 2, still: false, x: 108, y: 465})
		touch.tick(350)
		assert.isAbove(Math.hypot(touch.stick.x, touch.stick.y), 1.1)
	})

	it('treats Ctrl+W and Ctrl+Space as browser/OS shortcuts while leaving Shift free for sprint', () => {
		assert.isFalse(shortcut({altKey: false, ctrlKey: true, key: 'Control', metaKey: false}))
		assert.isFalse(shortcut({altKey: false, ctrlKey: true, key: 'w', metaKey: false, repeat: true}))
		assert.isTrue(shortcut({altKey: false, ctrlKey: true, key: 'w', metaKey: false}))
		assert.isTrue(shortcut({altKey: false, ctrlKey: true, key: ' ', metaKey: false}))
		assert.isFalse(shortcut({altKey: false, ctrlKey: false, key: 'Shift', metaKey: false}))
	})

	it('has no points between two pictures where the browser gives none', () => {
		assert.deepStrictEqual(coalesced({}), [])
		const points = [{clientX: 0}, {clientX: 1}]
		assert.deepStrictEqual(coalesced({getCoalescedEvents: Function.constant(points)}), points)
	})

	it.each([
		{over: 'menu', press: Press.Cut},
		{over: 'menu', press: Press.Load},
		{over: 'map', press: Press.Load}
	])('calls off a blow loaded with button $press when the $over takes over', one => {
		const touch = new Touch()
		const asks = new Asks(touch)
		const game = new Game(createTestLand())
		game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
		const me = Option.getOrThrow(game.m.fighter(0))
		const input = new ActorInput()
		const clock = MutableRef.make(1000)
		function hold(steps: number) {
			forRange(0, steps, () => {
				clock.current += 1000 / HZ
				touch.tick(clock.current)
				for (const said of touch.glass.hear()) asks.say(said.word, {held: said.at - said.born})
				asks.next(input)
				game.step([input])
			})
		}
		asks.press({at: clock.current, flick: Option.none(), hold: 'pressed', press: one.press})
		hold(HZ)
		assert.isTrue(me.act.winds)
		// Over the map the button is let go as ever; the menu takes it.
		asks.press({
			at: clock.current,
			flick: Option.none(),
			hold: one.over === 'menu' ? 'taken' : 'released',
			press: one.press
		})
		asks.leave()
		hold(2)
		assert.isFalse(me.act.on)
		hold(HZ)
		assert.isFalse(me.act.on)
	})

	it.each([
		{moves: [], name: 'a tap heard long after it was over', up: 1050, word: Word.Cut},
		{moves: [1050], name: 'one that moved as it ended', up: 1050, word: Word.Cut},
		{moves: [], name: 'a long press whose end has the time it began at', up: 1000, word: Word.Heavy}
	])('tells $name', one => {
		const touch = new Touch()
		touch.resize({high: 678, left: 0, low: 0, right: 0, top: 0, wide: 466})
		touch.down({at: 1000, id: 1, still: false, x: 380, y: 560})
		for (const at of one.moves) touch.move({at, id: 1, x: 381, y: 560})
		touch.tick(1600)
		touch.up({at: one.up, id: 1, x: 380, y: 560}, 'released')
		assert.strictEqual(Option.getOrThrow(Array.last(touch.glass.hear())).word, one.word)
	})

	it('calls off a charged thumb let go in the same picture as the menu opens', () => {
		const touch = new Touch()
		touch.resize({high: 678, left: 0, low: 0, right: 0, top: 0, wide: 466})
		const asks = new Asks(touch)
		const input = new ActorInput()
		function words() {
			return Array.makeBy(6, () => {
				asks.next(input)
				return input.word
			})
		}
		touch.down({at: 1000, id: 1, still: false, x: 400, y: 600})
		for (const at of [1100, 1250, 1400, 1550]) touch.tick(at)
		touch.up({at: 1560, id: 1, x: 400, y: 600}, 'released')
		// Nothing was heard yet when the second finger opens the menu.
		asks.leave()
		assert.deepStrictEqual(touch.glass.hear(), [])
		assert.deepStrictEqual(words(), [Word.Drop, 0, 0, 0, 0, 0])

		// The one still down when the menu opens is called off as well.
		touch.down({at: 3000, id: 2, still: false, x: 400, y: 600})
		for (const at of [3100, 3250, 3400]) touch.tick(at)
		touch.clear(3410)
		asks.leave()
		assert.deepStrictEqual(words(), [Word.Drop, 0, 0, 0, 0, 0])
	})

	it.each([
		{ending: 'taken' as const, word: Word.Drop},
		{ending: 'released' as const, word: Word.Heavy}
	])('ends a held left button that is $ending with word $word', one => {
		const touch = new Touch()
		const asks = new Asks(touch)
		for (const press of clicks(0, 1, 'released')) asks.press({...press, at: 1000})
		for (const at of [1100, 1250, 1400, 1550]) touch.tick(at)
		for (const press of clicks(1, 0, one.ending)) asks.press({...press, at: 1600})
		const words = Array.map(touch.glass.hear(), Struct.get('word'))
		assert.deepStrictEqual(words, [Word.Touch, Word.Charge, one.word])
	})

	it('applies speed-coupled FOV breath, arm pull-back, look-ahead, touchdown dip and slope pitch drift cleanly', () => {
		const land = {
			...createTestLand(),
			floor: (_x: number, z: number) => z * 0.3,
			ground: (_x: number, z: number) => z * 0.3,
			near: () => []
		}
		const game = new Game(land)
		game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
		game.join(FRIENDS, Option.some({x: 0, y: 3, yaw: Math.PI, z: 10}))
		const me = Option.getOrThrow(game.m.fighter(0))
		const foe = Option.getOrThrow(game.m.fighter(FRIENDS))
		const player = Option.some({foe: (slot: number) => game.m.fighter(slot), land, me, untilRise: Infinity})
		const camera = new Camera(land)
		camera.step(1 / 60, player, PAGE)
		assert.closeTo(camera.view.fov, feel.camera.fov.rest * RAD, 1e-4)

		// 1. Sprinting widens FOV up toward +3.5 deg and drifts uphill pitch without mutating track.pitch.
		const startPitch: number = camera.track.pitch
		const input = new ActorInput()
		input.z = RUN
		forRange(0, 45, () => {
			game.step([input])
			game.step([input])
			camera.step(1 / 60, player, PAGE)
		})
		assert.isAbove(camera.view.fov, feel.camera.fov.rest * RAD + 2.5 * RAD)
		assert.isAtMost(camera.view.fov, feel.camera.fov.rest * RAD + 3.6 * RAD)
		assert.strictEqual(camera.track.pitch, startPitch)
		// Uphill pitch drift tilts look slightly higher (less negative view.pitch).
		assert.isAbove(camera.view.pitch, -startPitch + 0.5 * RAD)

		// 2. A hand that turns the view moves nothing but that.
		const fov: number = camera.view.fov
		const drift: number = camera.view.pitch + camera.track.pitch
		camera.track.turn({toggle: false, wheel: 0, x: 5, y: 0})
		camera.step(1 / 60, player, PAGE)
		assert.closeTo(camera.view.fov, fov, 0.1 * RAD)
		assert.closeTo(camera.view.pitch + camera.track.pitch, drift, 1e-9)
		forRange(0, 75, () => {
			camera.step(1 / 60, player, PAGE)
		})

		// 3. Dash widens FOV toward +5 deg.
		input.word = Word.Dodge
		game.step([input])
		input.done()
		forRange(0, 10, () => {
			game.step([input])
			game.step([input])
			camera.step(1 / 60, player, PAGE)
		})
		assert.isAbove(camera.view.fov, feel.camera.fov.rest * RAD + 3.8 * RAD)

		// 4. Lock-on lets the breath and the elasticity wear off, not all in one picture.
		camera.track.lock = Option.some(foe)
		const wide: number = camera.view.fov
		camera.step(1 / 60, player, PAGE)
		assert.closeTo(camera.view.fov, wide, 0.6 * RAD)
		forRange(0, 90, () => {
			camera.step(1 / 60, player, PAGE)
		})
		assert.closeTo(camera.view.fov, feel.camera.fov.rest * RAD, 0.05 * RAD)

		// 5. Reduced-motion (calm) tones down FOV breath and zeroes slope drift.
		camera.track.lock = Option.none()
		const calmCam = new Camera(land)
		calmCam.step(1 / 60, player, {...PAGE, calm: true})
		me.velocity.put(0, 0, 8.9)
		forRange(0, 45, () => {
			calmCam.step(1 / 60, player, {...PAGE, calm: true})
		})
		assert.isBelow(calmCam.view.fov, feel.camera.fov.rest * RAD + RAD)
		assert.closeTo(calmCam.view.pitch, -calmCam.track.pitch, 1e-3)

		// 6. Vertical touchdown dip fires on landing when unlocked.
		const flat = {...createTestLand(), floor: Function.constant(0), ground: Function.constant(0), near: () => []}
		const dropGame = new Game(flat)
		dropGame.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
		const jumper = Option.getOrThrow(dropGame.m.fighter(0))
		const dropPlayer = Option.some({foe: () => Option.none(), land: flat, me: jumper, untilRise: Infinity})
		const dropCam = new Camera(flat)
		dropCam.step(1 / 60, dropPlayer, PAGE)
		const restingEyeY: number = dropCam.view.eye.y
		jumper.alt = 0.2
		jumper.vy = -8
		dropCam.step(1 / 60, dropPlayer, PAGE)
		jumper.alt = 0
		jumper.vy = 0
		const lowestEyeY = MutableRef.make(restingEyeY)
		forRange(0, 12, () => {
			dropCam.step(1 / 60, dropPlayer, PAGE)
			if (dropCam.view.eye.y < lowestEyeY.current) lowestEyeY.current = dropCam.view.eye.y
		})
		assert.isBelow(lowestEyeY.current, restingEyeY - 0.035)
		forRange(0, HZ, () => {
			dropCam.step(1 / 60, dropPlayer, PAGE)
		})
		assert.closeTo(dropCam.view.eye.y, restingEyeY, 0.05)
	})
})
