import {assert, it} from '@effect/vitest'

import {Array, Option, pipe} from 'effect'

import {cursorLayout, roomPosition} from './shared.ts'

import {MoveVisitor} from '#presence/contract.ts'

// The folded Duo's installed page.
const DUO = {height: 678, width: 466}

// Whether each step between consecutive positions is one the room would hear.
function meaningfulSteps(positions: readonly {readonly x: number; readonly y: number}[]) {
	return pipe(
		Array.drop(positions, 1),
		Array.zip(positions),
		Array.map(step => MoveVisitor.isMeaningful(step[1], step[0]))
	)
}

it('places a mouse and a single finger the same way, clamped inside the shared viewport', () => {
	assert.deepStrictEqual(roomPosition([{clientX: 233, clientY: 339}], DUO), Option.some({x: 0.5, y: 0.5}))
	assert.deepStrictEqual(roomPosition([{clientX: 466, clientY: -4}], DUO), Option.some({x: 0.999999, y: 0}))
	assert.deepStrictEqual(roomPosition([{clientX: 10, clientY: 10}], {height: 0, width: 466}), Option.none())
})

it('ignores a pinch, whose fingers name no one place', () => {
	assert.deepStrictEqual(
		roomPosition(
			[
				{clientX: 100, clientY: 100},
				{clientX: 300, clientY: 500}
			],
			DUO
		),
		Option.none()
	)
	assert.deepStrictEqual(roomPosition([], DUO), Option.none())
})

it('keeps a finger scrolling the page where it rests on screen, and moves the cursor as it drags across', () => {
	// The page scrolls under a still finger, so the cursor stays where the finger rests and the room hears nothing new.
	const scroll = Array.getSomes(Array.makeBy(6, () => roomPosition([{clientX: 120, clientY: 400}], DUO)))
	assert.deepStrictEqual(meaningfulSteps(scroll), Array.replicate(false, 5))
	// A swipe moves the cursor with the finger at every step.
	const swipe = Array.getSomes(
		Array.makeBy(6, step => roomPosition([{clientX: 120 + step * 12, clientY: 400 - step * 40}], DUO))
	)
	assert.deepStrictEqual(meaningfulSteps(swipe), Array.replicate(true, 5))
})

it('keeps cursors inside the viewport after resizing to smaller screens and hides labels over the reading column', () => {
	const DESKTOP = {height: 982, width: 1512}
	const SAFARI = {height: 678, width: 382}
	const point = Option.getOrThrow(roomPosition([{clientX: 1480, clientY: 970}], DESKTOP))

	const onDesktop = cursorLayout({github: false, name: 'You', ...point}, DESKTOP)
	assert.isFalse(onDesktop.over)
	assert.isTrue(onDesktop.flipped)
	assert.isAtMost(onDesktop.x, DESKTOP.width)
	assert.isTrue(onDesktop.upward)
	assert.isAtMost(onDesktop.y, DESKTOP.height)

	// After resizing down to Duo folded / Safari, the same room coordinates stay strictly on screen.
	const onDuo = cursorLayout({github: false, name: 'You', ...point}, DUO)
	assert.isTrue(onDuo.over)
	assert.isAtLeast(onDuo.x, 0)
	assert.isAtMost(onDuo.x, DUO.width)
	assert.isAtLeast(onDuo.y, 0)
	assert.isTrue(onDuo.upward)
	assert.isAtMost(onDuo.y, DUO.height)

	// A long GitHub name near the left edge of a narrow screen hides its label and stays unflipped so the icon stays on screen.
	const narrowLeft = cursorLayout(
		{github: true, name: 'a-very-long-github-username-for-testing', x: 0.02, y: 0.999999},
		SAFARI
	)
	assert.isTrue(narrowLeft.over)
	assert.isFalse(narrowLeft.flipped)
	assert.isAtLeast(narrowLeft.x, 0)
	assert.isTrue(narrowLeft.upward)
	assert.isAtMost(narrowLeft.y, SAFARI.height)
})
