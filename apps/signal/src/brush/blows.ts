// What is drawn when a blow meets somebody. Timing, size and the point of the hit are the same in every world; the world only changes the drawings and their colours.
import {Number} from 'effect'

import {flat, moved, scatter, stain} from './pieces.ts'
import type {Recipe} from './pieces.ts'

import {forRange} from '#rules/math.ts'

export const BLOWS = {
	// The ink runs out of a fallen knight for as long as he lies there, in rags that rise behind him.
	bleed(cards, stroke) {
		const angle = cards.random() * 6.3
		const x = Math.cos(angle)
		const z = Math.sin(angle)
		const size = (0.22 + 0.1 * cards.random()) * stroke.power
		const at = [stroke.at[0] + x * 0.12, stroke.at[1], stroke.at[2] + z * 0.12] as const
		const rag = cards.card('back', 'streak', 'face', at, size, 'shade')
		const up = 1.1 + 0.5 * cards.random()
		cards.send({
			...rag,
			along: [x * 0.35, -1, z * 0.35],
			drag: 1,
			near: -0.35,
			rate: 8,
			traits: ['quick'],
			velocity: [x * 0.35, up, z * 0.35],
			wind: 0.7
		})
	},
	// The only one that may cover the enemy: a white burst behind a black body, then the fire over it, then it comes apart.
	fell(cards, stroke) {
		const burst = cards.card('mid', 'slash', 'face', stroke.at, 1.37 * stroke.power, 'white')
		cards.send({
			...burst,
			along: stroke.way,
			first: Number.increment(burst.first),
			frames: 2,
			life: 0.13,
			near: -0.7,
			traits: ['quick']
		})
		const fire = cards.card('top', 'slash', 'face', stroke.at, 1.12 * stroke.power, 'fire')
		cards.send({
			...fire,
			along: stroke.way,
			first: fire.first + 2,
			frames: fire.frames - 2,
			near: 0.35,
			traits: ['quick'],
			wait: 0.13
		})
		scatter(cards, stroke.spot, {
			at: stroke.at,
			clip: 'plate',
			count: 9,
			life: 2.4,
			size: 0.17,
			speed: 3.6,
			spread: 2.4,
			stuff: 'bronze',
			way: [stroke.way[0] * 0.6, 0.8, stroke.way[2] * 0.6]
		})
		scatter(cards, stroke.spot, {
			at: stroke.at,
			clip: 'spark',
			count: 5,
			life: 0.8,
			size: 0.13,
			speed: 5.5,
			spread: 2,
			stuff: 'fire',
			way: [stroke.way[0], 0.5, stroke.way[2]]
		})
		const smoke = cards.card(
			'mid',
			'soot',
			'face',
			[stroke.at[0] + stroke.way[0] * 0.3, stroke.at[1] - 0.2, stroke.at[2] + stroke.way[2] * 0.3],
			0.8,
			'soot'
		)
		cards.send({...smoke, drag: 2, traits: ['quick', 'toLight'], velocity: [0, 0.5, 0], wait: 0.22, wind: 0.4})
		stain(cards, stroke.spot, {
			at: moved(stroke.at, stroke.way, 0.7),
			clip: 'sootmark',
			life: 7,
			size: 0.7,
			way: stroke.way
		})
	},
	// And gathers in him again.
	gather(cards, stroke) {
		forRange(0, 7, i => {
			const angle = i * 0.9 + cards.random()
			const far = 0.55 + 0.25 * cards.random()
			const x = Math.cos(angle)
			const z = Math.sin(angle)
			const size = (0.2 + 0.08 * cards.random()) * stroke.power
			const at = [stroke.at[0] + x * far, stroke.at[1] + 0.25 + 0.16 * i, stroke.at[2] + z * far] as const
			cards.send({
				...cards.card('back', 'streak', 'face', at, size, 'shade'),
				along: [-x, 0.5, -z],
				near: -0.35,
				traits: ['quick', 'backward'],
				velocity: [-x * far * 1.6, 0.5, -z * far * 1.6],
				wait: i * 0.08
			})
		})
	},
	// Stopped: cold, flat, thrown back at him who struck. No orange, no chip, nothing beyond the blade.
	guard(cards, stroke) {
		const wall = cards.card('top', 'wall', 'face', stroke.at, 0.62 * stroke.power, 'clash')
		cards.send({...wall, along: stroke.way, near: 0.45, traits: ['quick', 'still', 'keepUp']})
		scatter(cards, stroke.spot, {
			at: [stroke.at[0] - stroke.way[0] * 0.1, stroke.at[1], stroke.at[2] - stroke.way[2] * 0.1],
			clip: 'spark',
			count: 4,
			life: 0.45,
			size: 0.11,
			speed: 3.6,
			spread: 1.2,
			stuff: 'clash',
			way: [-stroke.way[0], 0.55, -stroke.way[2]]
		})
	},
	// The first drawing is black with a pale edge, behind a white body.
	heavy(cards, stroke) {
		const slash = cards.card('top', 'slash', 'face', stroke.at, 0.82 * stroke.power, 'fire')
		cards.send({...slash, along: stroke.way, frames: 5, near: -1.15, traits: ['quick']})
		scatter(cards, stroke.spot, {
			at: moved(stroke.at, stroke.way, 0.2, 0.1),
			clip: 'plate',
			count: 5,
			life: 1.4,
			size: 0.16,
			speed: 4.2 * stroke.power,
			spread: 1.9,
			stuff: 'bronze',
			way: [stroke.way[0], 0.8, stroke.way[2]]
		})
		scatter(cards, stroke.spot, {
			at: stroke.at,
			clip: 'spark',
			count: 4,
			life: 0.6,
			size: 0.13,
			speed: 6 * stroke.power,
			spread: 1.9,
			stuff: 'fire',
			way: [stroke.way[0], 0.5, stroke.way[2]]
		})
		stain(cards, stroke.spot, {
			at: moved(stroke.at, stroke.way, 0.4),
			clip: 'crack',
			life: 6,
			size: 0.6 * stroke.power,
			way: stroke.way
		})
	},
	// Blows. The body itself says what happened to it. The ink stands behind the one who is hit and sticks out past him, so neither is hidden.
	hit(cards, stroke) {
		const thrust = cards.card('top', 'thrust', 'face', stroke.at, 0.52 * stroke.power, 'fire')
		cards.send({
			...thrust,
			along: stroke.way,
			first: Number.increment(thrust.first),
			frames: 5,
			near: -0.55,
			traits: ['quick']
		})
		scatter(cards, stroke.spot, {
			at: moved(stroke.at, stroke.way, 0.2, 0.1),
			clip: 'plate',
			count: 3,
			life: 1.1,
			size: 0.13,
			speed: 3.4 * stroke.power,
			spread: 1.5,
			stuff: 'bronze',
			way: [stroke.way[0], 0.75, stroke.way[2]]
		})
		scatter(cards, stroke.spot, {
			at: stroke.at,
			clip: 'spark',
			count: 3,
			life: 0.5,
			size: 0.11,
			speed: 5 * stroke.power,
			spread: 1.6,
			stuff: 'fire',
			way: [stroke.way[0], 0.5, stroke.way[2]]
		})
	},
	// He himself is drawn red; out of his back come a red splash and a rag of his ink.
	hurt(cards, stroke) {
		const thrust = cards.card(
			'mid',
			'thrust',
			'face',
			[stroke.at[0] + stroke.way[0] * 0.05, stroke.at[1], stroke.at[2] + stroke.way[2] * 0.05],
			0.46 * stroke.power,
			'red'
		)
		cards.send({
			...thrust,
			along: [stroke.way[0], stroke.way[1] + 0.05, stroke.way[2]],
			first: Number.increment(thrust.first),
			frames: 5,
			near: -0.45,
			traits: ['quick']
		})
		const rag = cards.card(
			'back',
			'streak',
			'face',
			[stroke.at[0] + stroke.way[0] * 0.45, stroke.at[1] - 0.15, stroke.at[2] + stroke.way[2] * 0.45],
			0.34 * stroke.power,
			'shade'
		)
		cards.send({
			...rag,
			along: [-stroke.way[0], -0.1, -stroke.way[2]],
			drag: 4,
			frames: 5,
			near: -0.6,
			traits: ['quick'],
			velocity: flat(stroke.way, 1.6)
		})
		scatter(cards, stroke.spot, {
			at: [stroke.at[0] + stroke.way[0] * 0.2, stroke.at[1], stroke.at[2] + stroke.way[2] * 0.2],
			clip: 'spark',
			count: 3,
			life: 0.5,
			size: 0.11,
			speed: 4 * stroke.power,
			spread: 1.5,
			stuff: 'red',
			way: [stroke.way[0], 0.5, stroke.way[2]]
		})
	},
	// The best one.
	parry(cards, stroke) {
		const wheel = cards.card('top', 'wheel', 'face', stroke.at, 0.5 * stroke.power, 'clash')
		cards.send({...wheel, along: flat(stroke.way), near: 0.4, traits: ['quick', 'keepUp']})
		scatter(cards, stroke.spot, {
			at: stroke.at,
			clip: 'spark',
			count: 5,
			life: 0.8,
			size: 0.12,
			speed: 6 * stroke.power,
			spread: 1.3,
			stuff: 'fire',
			way: [stroke.way[0], 0.35, stroke.way[2]]
		})
	}
} satisfies Record<string, Recipe>
