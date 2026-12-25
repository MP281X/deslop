import type {AnswerKind, BlowSpec, BossSpec} from './boss.ts'

// The Doorman: carries a massive door, closes off spam, learns your habits visibly, and opens into a second face at half health.
import type {BlowKind} from '#room/shared.ts'

export const FULL = 5400
export const SLABS = 12

export const BLOWS: Readonly<Record<BlowKind, BlowSpec>> = {
	arm: {arc: 3.1, dur: 0.38, len: 7.4, ring: false, step: 4.5, tell: 0.92},
	crush: {dur: 0.12, len: 5, ring: false, step: 3, tell: 0.95},
	drop: {dur: 0.16, len: 3.8, ring: true, tell: 1.05},
	hook: {dur: 0.1, len: 7.6, ring: false, step: 4.6, tell: 1.55},
	jab: {dur: 0.12, len: 9, ring: false, step: 5, tell: 0.8},
	late: {dur: 0.1, len: 5.4, ring: false, step: 3.6, tell: 1.55},
	shove: {dur: 0.2, len: 4.6, ring: false, step: 2.8, tell: 0.8},
	slam: {dur: 0.1, len: 5.2, ring: false, step: 3.2, tell: 0.9},
	slide: {dur: 1.1, len: 20, ring: false, speed: 18, tell: 0.9},
	sweep: {arc: 2.2, dur: 0.26, len: 4.6, ring: false, step: 3, tell: 0.9}
}

export const ANSWER: Readonly<Record<BlowKind, AnswerKind>> = {
	arm: 'jump',
	crush: 'aside',
	drop: 'jump',
	hook: 'hand',
	jab: 'hand',
	late: 'aside',
	shove: 'spring',
	slam: 'aside',
	slide: 'through',
	sweep: 'jump'
}

export const DOORMAN: BossSpec = {
	answers: ANSWER,
	blows: BLOWS,
	full: FULL,
	id: 'doorman',
	name: 'Doorman',
	one: [
		['slam'],
		['sweep'],
		['shove'],
		['late'],
		['slide'],
		['drop'],
		['shove', 'slam'],
		['slam', 'sweep'],
		['sweep', 'late']
	],
	radius: 0.8,
	slabs: SLABS,
	two: [['jab'], ['arm'], ['crush'], ['hook'], ['slide'], ['drop'], ['jab', 'arm'], ['crush', 'hook'], ['arm', 'jab']]
}
