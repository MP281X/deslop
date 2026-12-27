// What is drawn where feet, blades and hammers meet the place.
import {Number} from 'effect'

import type {Surface} from './daylight.ts'
import {SIDES, flat, floorTint, moved, puff, scatter, splash, stain} from './pieces.ts'
import type {Recipe} from './pieces.ts'

import {forRange} from '#rules/math.ts'

const STRIKES = {
	soot(cards, stroke) {
		const cloud = cards.card('mid', 'soot', 'face', stroke.at, 0.55 * stroke.power, 'soot')
		cards.send({...cloud, drag: 2, traits: ['quick', 'toLight'], velocity: [0, 0.5, 0], wind: 0.5})
		stain(cards, stroke.spot, {at: stroke.at, clip: 'sootmark', life: 6, size: 0.4 * stroke.power, way: stroke.way})
	},
	stone(cards, stroke) {
		const back = [-stroke.way[0], -stroke.way[1] + 0.5, -stroke.way[2]] as const
		const fan = cards.card('top', 'fan', 'face', stroke.at, 0.34 * stroke.power, 'fire')
		cards.send({...fan, along: back, near: 0.35, traits: ['quick']})
		scatter(cards, stroke.spot, {
			at: stroke.at,
			clip: 'chip',
			count: 4,
			life: 0.9,
			size: 0.075,
			speed: 2.6 * stroke.power,
			spread: 1.9,
			stuff: 'stone',
			tint: 1.9,
			way: [back[0], 0.7, back[2]]
		})
		scatter(cards, stroke.spot, {
			at: stroke.at,
			clip: 'spark',
			count: 2,
			life: 0.5,
			size: 0.1,
			speed: 4 * stroke.power,
			spread: 1.8,
			stuff: 'fire',
			way: [back[0], 0.5, back[2]]
		})
	},
	water(cards, stroke) {
		splash(cards, stroke, 1.35 * stroke.power)
	},
	wood(cards, stroke) {
		scatter(cards, stroke.spot, {
			at: stroke.at,
			clip: 'splinter',
			count: 9,
			life: 1,
			size: 0.13,
			speed: 3 * stroke.power,
			spread: 1.4,
			stuff: 'wood',
			way: [-stroke.way[0], 0.6, -stroke.way[2]]
		})
		const cloud = cards.card('mid', 'dust', 'face', stroke.at, 0.28 * stroke.power, 'wood')
		cards.send({...cloud, along: [-stroke.way[0], 0.4, -stroke.way[2]], traits: ['quick']})
	}
} satisfies Record<Surface, Recipe>

export const MOTIONS = {
	// Only a short scrape at the feet; the light strokes where he was are a ribbon.
	dodge(cards, stroke) {
		if (stroke.spot.surface === 'water') {
			splash(cards, stroke, 0.8 * stroke.power)
			return
		}
		puff(cards, stroke.spot, {
			at: stroke.at,
			size: 0.14 * stroke.power,
			tint: 1.45,
			x: -stroke.way[0],
			z: -stroke.way[2]
		})
	},
	// A smith's hammer on the anvil.
	hammer(cards, stroke) {
		const fan = cards.card('top', 'fan', 'face', stroke.at, 0.42 * stroke.power, 'fire')
		cards.send({...fan, along: [stroke.way[0], stroke.way[1] + 0.7, stroke.way[2]], near: 0.1, traits: ['quick']})
		scatter(cards, stroke.spot, {
			at: stroke.at,
			clip: 'spark',
			count: 9,
			life: 1.1,
			size: 0.1,
			speed: 4.2 * stroke.power,
			spread: 1.3,
			stuff: 'fire',
			way: [stroke.way[0] * 0.5, 0.9, stroke.way[2] * 0.5]
		})
	},
	jump(cards, stroke) {
		if (stroke.spot.surface === 'water') {
			splash(cards, stroke, 0.7)
			return
		}
		for (const side of SIDES) {
			const aside = [-stroke.way[2] * side, 0, stroke.way[0] * side] as const
			puff(cards, stroke.spot, {
				at: moved(stroke.at, aside, 0.15),
				size: 0.14,
				stuff: 'smoke',
				x: aside[0],
				z: aside[2]
			})
		}
	},
	// The power is the height he came down from. An ordinary jump is 1.7 m: two low puffs, no higher than his ankles. Over 3.2 m the floor breaks: behind him, no higher than his knees.
	land(cards, stroke) {
		if (stroke.power < 0.5) return
		const isHard = stroke.power > 3.2
		if (stroke.spot.surface === 'water') {
			splash(cards, stroke, isHard ? 1.5 : 1)
			return
		}
		const size = Number.min(0.24, 0.13 + 0.045 * stroke.power) * (isHard ? 1.3 : 1)
		for (const side of SIDES) {
			const aside = [-stroke.way[2] * side, 0, stroke.way[0] * side] as const
			puff(cards, stroke.spot, {
				at: moved(stroke.at, aside, 0.2),
				size,
				stuff: 'smoke',
				x: aside[0] * 1.6,
				z: aside[2] * 1.6
			})
		}
		if (!isHard) return
		const at = [stroke.at[0], stroke.spot.y, stroke.at[2]] as const
		const burst = cards.card('mid', 'land', 'stand', at, Number.min(0.44, 0.22 + 0.04 * stroke.power), 'dust')
		cards.send({
			...burst,
			along: flat(stroke.way),
			first: burst.first + 4,
			frames: burst.frames - 4,
			near: -0.55,
			tint: floorTint(2.3),
			traits: ['quick']
		})
		stain(cards, stroke.spot, {at, clip: 'crack', life: 6, size: 0.8, way: stroke.way})
		for (const side of SIDES) {
			const aside = [-stroke.way[2] * side, 0.55, stroke.way[0] * side] as const
			scatter(cards, stroke.spot, {
				at: [stroke.at[0] + aside[0] * 0.35, stroke.at[1] + 0.04, stroke.at[2] + aside[2] * 0.35],
				clip: 'chip',
				count: 3,
				life: 0.9,
				size: 0.07,
				speed: 2.4,
				spread: 0.8,
				stuff: 'stone',
				tint: 1.9,
				way: aside
			})
		}
	},
	// He went over an edge: only a splash of ink where he was.
	lost(cards, stroke) {
		cards.send({
			...cards.card(
				'mid',
				'splash',
				'face',
				[stroke.at[0], stroke.at[1] + 0.1, stroke.at[2]],
				1.05 * stroke.power,
				'shade'
			),
			traits: ['quick', 'still']
		})
		forRange(0, 4, i => {
			const x = Math.cos(i * 1.6)
			const z = Math.sin(i * 1.6)
			cards.send({
				...cards.card(
					'mid',
					'streak',
					'face',
					[stroke.at[0], stroke.at[1] + 0.5, stroke.at[2]],
					0.26 * stroke.power,
					'shade'
				),
				along: [x, -0.8, z],
				drag: 2,
				traits: ['quick'],
				velocity: [x * 1.2, 1.4, z * 1.2]
			})
		})
	},
	start(cards, stroke) {
		if (stroke.spot.surface === 'water') {
			splash(cards, stroke, stroke.power)
			return
		}
		puff(cards, stroke.spot, {
			at: stroke.at,
			size: 0.13 * stroke.power,
			tint: 1.45,
			x: -stroke.way[0],
			z: -stroke.way[2]
		})
	},
	step(cards, stroke) {
		if (stroke.spot.surface === 'water') {
			splash(cards, stroke, 0.62 * stroke.power)
			return
		}
		const isSoot = stroke.spot.surface === 'soot'
		puff(cards, stroke.spot, {
			at: stroke.at,
			size: (isSoot ? 0.12 : 0.085) * stroke.power,
			stuff: isSoot ? 'soot' : 'dust',
			tint: isSoot ? 0.9 : 1.45,
			x: -stroke.way[0],
			z: -stroke.way[2]
		})
	},
	// The blade meets the floor.
	strike(cards, stroke) {
		STRIKES[stroke.spot.surface](cards, stroke)
	}
} satisfies Record<string, Recipe>
