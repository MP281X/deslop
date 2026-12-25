// Every move, acted: key poses with their moments, held where the eye should rest and quick where it should not.
// A line is one pose: `@` when it is reached (0 to 1 up to the blow, 1 to 2 after it) and how he gets there (o arrives softly, i starts slowly, l even, nothing both), then what differs from how he stands.
import {Array, Function, Number, Option, Record, Schema, String, Tuple, pipe} from 'effect'

const ALWAYS: Span = [-1, 99]
const NEVER: Span = [9, -9]
const WAYS: Readonly<Record<string, Way>> = {i: 'i', l: 'l', o: 'o'}

// Hands are measured from the chest, feet from where he stands; +x is his left, +z ahead. h c n: hips, chest and neck, turned by Y, bowed by P, leaning by R. R L: the hands, s: where the blade points, l r: the feet and how they tip.
// S: head over heels, tuck: how small he makes himself, two: both hands on the hilt, grip: the left one shut, kn eb: knees apart, elbows up.
export const BASE = {
	Lx: 0.3,
	Ly: -0.39,
	Lz: 0.04,
	Rx: -0.37,
	Ry: -0.37,
	Rz: 0.05,
	S: 0,
	cP: -0.05,
	cR: 0.09,
	cY: -0.06,
	eb: 0,
	grip: 0,
	hP: -0.02,
	hR: -0.07,
	hY: -0.16,
	hx: -0.048,
	hy: 0.812,
	hz: 0,
	kn: 0,
	lp: 0,
	lx: 0.15,
	ly: 0.09,
	lz: 0.115,
	nP: 0.03,
	nR: -0.03,
	nY: 0.24,
	rp: 0,
	rx: -0.105,
	ry: 0.09,
	rz: -0.045,
	sx: -0.5,
	sy: -0.52,
	sz: 0.7,
	tuck: 0,
	two: 0
}

export type Stance = Readonly<typeof BASE>
export type Way = typeof Way.Type
export const Way = Schema.Literals(['both', 'i', 'l', 'o'])

export type Acted = typeof Acted.Type
export const Acted = Schema.Literals([
	'air1',
	'air2',
	'bounce',
	'dive',
	'dodge',
	'down',
	'dull',
	'flip',
	'heave',
	'hurt',
	'kick',
	'l1',
	'l2',
	'l3',
	'land',
	'parry',
	'plunge',
	'pull',
	'rise',
	'skid',
	'slide',
	'throw'
])

export type Key = {readonly at: number; readonly pose: Stance; readonly way: Way}
export type Span = readonly [number, number]
export type Score = {
	// When the blow lands, in seconds; 0 where nothing lands.
	readonly at: number
	readonly end: number
	readonly keys: readonly Key[]
	// While both feet stand, in the move's own time.
	readonly on: Span
	// How fast he forgets the pose he came from.
	readonly quick: number
	// While the blade paints: from a part of the way to the blow, to seconds after it.
	readonly swing: Span
}

function numberIn(text: string) {
	return Option.getOrElse(Number.parse(text), Function.constant(0))
}

export function score(text: string) {
	return pipe(
		String.split(text, '@'),
		Array.map(String.trim),
		Array.filter(String.isNonEmpty),
		Array.map(line => {
			const words = String.split(line, /\s+/u)
			const head = words[0]
			const way = WAYS[String.takeRight(head, 1)] ?? 'both'
			const changes = pipe(
				words,
				Array.drop(1),
				Array.map(word => {
					const name = String.replace(word, /[-.\d]+$/u, '')
					return Tuple.make(name, numberIn(String.takeRight(word, word.length - name.length)))
				})
			)
			return {
				at: numberIn(way === 'both' ? head : String.takeLeft(head, Number.decrement(head.length))),
				pose: {...BASE, ...Record.fromEntries(changes)},
				way
			} satisfies Key
		})
	)
}

export const SCORES = {
	air1: {
		at: 0.085,
		end: 0.3,
		keys: score(`
@0 hy.8 hY-.95 cY-.95 cP.1 nY1.1 Rx-.44 Ry.16 Rz-.14 sx-.6 sy.5 sz-.6 Lx.22 Ly.06 Lz.42 ly.44 lz.22 lp.3 ry.36
  rz-.24 rp1
@1i hy.8 hY.25 cY.25 cP.3 nY-.2 Rx-.06 Ry.02 Rz.58 sx-.2 sy-.05 sz1 Lx.46 Ly.02 Lz-.05 ly.34 lz-.12 lp.9 ry.5
  rz.18 rp.5
@1.4o hy.8 hY1.35 cY.95 cP.25 nY-.9 Rx.28 Ry-.02 Rz.42 sx1 sy-.1 sz-.25 Lx.48 Ly.08 Lz-.12 ly.28 lz-.24 lp1.1
  ry.52 rz.12 rp.6
@2 hy.8 hY.8 cY.5 Rx.05 Ry-.15 Rz.42 sx.9 sy-.4 sz0 Lx.46 Ly.18 Lz0 ly.3 lz-.1 lp.8 ry.4 rz.06 rp.6
`),
		on: NEVER,
		quick: 55,
		swing: [0.15, 0.09]
	},
	air2: {
		at: 0.085,
		end: 0.3,
		keys: score(`
@0 hy.8 hY.95 cY.95 cP.2 nY-.9 Rx.24 Ry-.2 Rz.42 sx.9 sy-.5 sz-.2 Lx.46 Ly.05 Lz-.1 ly.34 lz-.1 lp.8 ry.46 rz.16
  rp.4
@1i hy.8 hY-.4 cY-.2 cP.1 Rx-.16 Ry.08 Rz.58 sx.1 sy.12 sz1 Lx.44 Ly.1 Lz.05 ly.52 lz.1 lp.4 ry.36 rz-.14 rp1
@1.5l hy.8 hY-3.5 cY-.85 cP0 nY.7 Rx-.52 Ry.12 Rz.2 sx-1 sy.15 sz.1 Lx.44 Ly.14 Lz.12 ly.54 lz.06 lp.5 ry.42
  rz-.1 rp1
@2o hy.8 hY-6.1 cY-.35 Rx-.46 Ry.1 Rz.1 sx-.8 sy.3 sz-.5 Lx.46 Ly.2 Lz.05 ly.3 lz.12 lp.4 ry.26 rz-.2 rp.8
`),
		on: NEVER,
		quick: 55,
		swing: [0.15, 0.16]
	},
	bounce: {
		at: 0,
		end: 0.35,
		keys: score(`
@0 hy.84 hP.1 cP.4 nP-.4 Lx.36 Ly-.14 Lz.3 Rx-.4 Ry-.12 Rz.2 sx-.6 sy-.2 sz-.7 ly.62 lz.24 lp.3 ry.58 rz.18 rp.4
  kn.3
@.35 hy.84 hP.12 cP.42 nP-.45 Lx.38 Ly-.06 Lz.28 Rx-.42 Ry-.06 Rz.16 sx-.6 sy0 sz-.7 ly.64 lz.25 lp.3 ry.6 rz.2
  rp.4 kn.3
@.75o hy.86 hP-.14 cP-.28 nP-.2 Lx.44 Ly.56 Lz.02 Rx-.44 Ry.52 Rz-.02 sx-.3 sy.6 sz-.8 ly.12 lz.1 lp.9 ry.2
  rz-.26 rp1.2
@1 hy.84 hP.04 cP-.05 Lx.46 Ly.34 Lz.06 Rx-.46 Ry.28 Rz0 sx-.45 sy.3 sz-.8 ly.3 lz.16 lp.4 ry.22 rz-.24 rp.9
`),
		on: NEVER,
		quick: 45,
		swing: NEVER
	},
	dive: {
		at: 0,
		end: 0.5,
		keys: score(`
@0 hy.84 hP.2 cP-.3 nP-.3 Rx-.14 Ry.5 Rz.14 sx0 sy.7 sz-.6 two1 ly.44 lz.16 lp.5 ry.36 rz-.2 rp1
@.45 hy.9 hP1.45 cP.18 nP-.45 Rx-.09 Ry.62 Rz.14 sx0 sy1 sz.05 two1 ly.9 lz-.5 lp2.2 ry.8 rz-.56 rp2
@1o hy.9 hP1.98 cP.05 nP-.35 Rx-.09 Ry.64 Rz.12 sx0 sy1 sz.03 two1 ly1.24 lz-.54 lp2.9 ry1.16 rz-.58 rp2.7
`),
		on: NEVER,
		quick: 26,
		swing: NEVER
	},
	dodge: {
		at: 0,
		end: 0.6,
		keys: score(`
@0 hy.56 hP.62 hY.1 cP.62 cY.35 nP.35 Rx-.24 Ry-.16 Rz.4 sx-1 sy0 sz.2 Lx.26 Ly-.2 Lz.4 rz-.44 rp.8 lz-.1
@.18i hy.4 hP.55 hY.35 hR-.3 cP1.12 cY.45 cR-.3 nP.85 nY.5 nR-.2 S1.25 tuck1 Rx-.3 Ry-.24 Rz.34 Lx.27 Ly-.24
  Lz.34 grip1 sx-1 sy-.1 sz.35
@.44l hy.31 hP.55 hY.4 hR-.35 cP1.18 cY.35 cR-.25 nP.9 nY.4 S3.5 tuck1 Rx-.3 Ry-.24 Rz.34 Lx.27 Ly-.24 Lz.34
  grip1 sx-1 sy-.1 sz.35
@.66l hy.31 hP.5 hY.2 hR-.15 cP1.05 cY.15 cR-.1 nP.75 nY.2 S5.25 tuck1 Rx-.3 Ry-.24 Rz.34 Lx.27 Ly-.24 Lz.34
  grip1 sx-1 sy-.1 sz.35
@.82l hy.44 hP.5 cP.55 nP-.2 hY0 S6.283 tuck.12 Rx-.44 Ry-.2 Rz.04 sx-.8 sy-.1 sz-.6 Lx.26 Ly-.34 Lz.36 lz.3
  rz-.36 rp.9
@1o S6.283 hy.805 hP.12
`),
		on: [0.8, 9],
		quick: 38,
		swing: NEVER
	},
	down: {
		at: 0,
		end: 1.05,
		keys: score(`
@0 hy.62 hz-.1 hP-.25 cP-.35 nP.4 Lx.44 Ly.06 Lz.28 Rx-.46 Ry.02 Rz.18 lz.28 rz-.26
@.24i hy.4 hP.22 cP.42 nP.45 Lx.26 Ly-.3 Lz.34 Rx-.36 Ry-.34 Rz.2 sx-.5 sy-.4 sz.7 lz.3 rz-.36 ry.1 rp1.35
@.46 hy.39 hP.26 cP.5 nP.55 cR.1 Lx.26 Ly-.32 Lz.32 Rx-.36 Ry-.36 Rz.2 sx-.5 sy-.4 sz.7 lz.3 rz-.36 ry.1 rp1.35
@.8i hy.17 hz.3 hY0 hP1.36 hR0 cY.1 cP.1 cR0 nP-.25 nY.8 Lx.4 Ly.3 Lz.1 Rx-.46 Ry.24 Rz.1 sx-.5 sy1 sz0 lx.16
  ly.13 lz-.34 lp1.45 rx-.14 ry.13 rz-.44 rp1.45
@1o hy.15 hz.3 hY0 hP1.4 hR0 cY.1 cP.1 cR0 nP-.18 nY.8 Lx.4 Ly.3 Lz.1 Rx-.46 Ry.24 Rz.1 sx-.5 sy1 sz0 lx.16
  ly.13 lz-.34 lp1.45 rx-.14 ry.13 rz-.44 rp1.45
`),
		on: [0, 9],
		quick: 30,
		swing: NEVER
	},
	dull: {
		at: 0.1,
		end: 0.42,
		keys: score(`
@0 hY-.6 cY-.8 cP.1 nY.8 Rx-.4 Ry.1 Rz-.1 sx-.5 sy.5 sz-.7 Lx.24 Ly0 Lz.36 lz.3 rz-.3 hy.7
@1i hY0 cY.05 cP.22 Rx-.14 Ry.06 Rz.52 sx-.1 sy.05 sz1 lz.4 rz-.4 rp.5 hy.64 hz.06
@1.28o hx-.04 hy.7 hz-.14 hY-.55 hP-.22 cY-.75 cP-.38 cR.16 nP.4 nY.8 Rx-.52 Ry.34 Rz-.1 sx-.7 sy.55 sz-.55
  Lx.46 Ly.24 Lz.24 lz.36 lp-.35 rz-.38
@1.65 hy.62 hz-.08 hY-.3 hP.2 cY-.3 cP.36 nP-.3 Rx-.46 Ry-.06 Rz-.02 sx-.8 sy0 sz-.6 Lx.42 Ly-.12 Lz.22 lz.24
  rz-.4 rp.3
@2 hy.805
`),
		on: ALWAYS,
		quick: 50,
		swing: [0.3, 0.02]
	},
	flip: {
		at: 0,
		end: 0.45,
		keys: score(`
@0 hy.84 cP.3 S0 Lx.36 Ly0 Lz.3 Rx-.42 Ry0 Rz.16 ly.5 lz.2 ry.44 rz.1 sx-.8 sy-.2 sz-.4
@.16i hy.86 cP.7 hP.3 nP.4 S.9 tuck1 Lx.32 Ly-.24 Lz.32 Rx-.34 Ry-.22 Rz.3 sx-1 sy-.1 sz.1
@.66l hy.86 cP.7 hP.3 nP.4 S5.5 tuck1 Lx.32 Ly-.24 Lz.32 Rx-.34 Ry-.22 Rz.3 sx-1 sy-.1 sz.1
@.84o hy.86 hP-.1 cP-.3 nP-.1 S6.283 Lx.48 Ly.5 Lz0 Rx-.48 Ry.46 Rz-.02 sx-.5 sy.5 sz-.7 ly.14 lz.14 lp.8 ry.18
  rz-.28 rp1.1
@1 hy.84 S6.283 Lx.46 Ly.36 Lz.05 Rx-.46 Ry.3 Rz0 sx-.45 sy.3 sz-.8 ly.28 lz.15 lp.4 ry.22 rz-.24 rp.9
`),
		on: NEVER,
		quick: 45,
		swing: NEVER
	},
	heave: {
		at: 0.24,
		end: 0.7,
		keys: score(`
@0 hy.68 hY-.4 cY-.6 cP.2 Rx-.36 Ry-.22 Rz0 sx-.3 sy-.5 sz-.8 lz.28 rz-.3
@.55o hy.54 hz-.06 hY-.7 hP.22 cY-.95 cP.38 cR-.12 nY1.15 nP-.2 Rx-.36 Ry-.24 Rz-.1 sx-.45 sy-.55 sz-.8 Lx.1
  Ly-.12 Lz.42 lz.36 rz-.36 rp.2
@.75 hy.53 hz-.05 hY-.72 hP.23 cY-1 cP.4 cR-.12 nY1.15 nP-.2 Rx-.36 Ry-.24 Rz-.11 sx-.45 sy-.55 sz-.82 Lx.1
  Ly-.12 Lz.42 lz.36 rz-.36 rp.2
@1i hy.8 hz.1 hY.15 hP-.05 cY.2 cP-.22 nP-.35 Rx-.1 Ry.34 Rz.5 sx.05 sy.75 sz.65 Lx.4 Ly-.02 Lz0 lz.3 rz-.4 rp.9
@1.22o hy.86 hz.12 hY.55 hP-.12 cY.65 cP-.38 cR.1 nY-.5 nP-.42 Rx.06 Ry.64 Rz.1 sx.55 sy.75 sz-.4 Lx.44 Ly-.1
  Lz-.05 lz.28 lp.35 rz-.34 rp1.1
@1.5 hy.85 hz.12 hY.57 hP-.12 cY.68 cP-.38 cR.1 nY-.5 nP-.42 Rx.07 Ry.63 Rz.08 sx.58 sy.7 sz-.46 Lx.44 Ly-.1
  Lz-.05 lz.28 lp.35 rz-.34 rp1.1
@2 hy.805 Rx-.34 Ry0 Rz.2 sx-.6 sy.35 sz-.5 lz.22 rz-.22
`),
		on: ALWAYS,
		quick: 40,
		swing: [0.78, 0.09]
	},
	hurt: {
		at: 0,
		end: 0.34,
		keys: score(`
@0 hy.64 hz-.14 hP-.4 cP-.45 cR.2 nP.5 Rx-.46 Ry.08 Rz.22 sx-.6 sy.7 sz.5 Lx.48 Ly.12 Lz.3 lz.34 rz-.22 lp-.4
@.45 hy.6 hz-.12 hP-.2 cP.1 cR.14 nP.3 Rx-.46 Ry-.06 Rz.2 sx-.7 sy.3 sz.4 Lx.4 Ly-.1 Lz.3 lz.3 rz-.3
@1 hy.805
`),
		on: ALWAYS,
		quick: 60,
		swing: NEVER
	},
	kick: {
		at: 0,
		end: 0.2,
		keys: score(`
@0 hy.76 hz.02 hP.62 cP.36 nP-.55 Lx.26 Ly-.16 Lz.34 Rx-.36 Ry-.1 Rz.1 sx-.5 sy.1 sz-.9 lx.12 ly.62 lz-.4 lp1.35
  rx-.12 ry.42 rz-.44 rp1.35
@.45o hy.94 hz.1 hP.72 cP.02 nP-.62 hY.1 cY.18 Lx.34 Ly.2 Lz.42 Rx-.5 Ry-.12 Rz-.14 sx-.45 sy.15 sz-1 lx.09
  ly.52 lz-.66 lp1.5 rx-.1 ry.36 rz-.56 rp1.4
@1 hy.88 hP.34 cP.08 nP-.25 Lx.46 Ly.1 Lz.2 Rx-.52 Ry.02 Rz-.04 sx-.6 sy.3 sz-.8 lx.11 ly.56 lz.16 lp.3 rx-.12
  ry.34 rz-.4 rp1.2
`),
		on: NEVER,
		quick: 60,
		swing: NEVER
	},
	l1: {
		at: 0.085,
		end: 0.27,
		keys: score(`
@0 hY-.75 cY-.95 cP.12 nY.9 Rx-.4 Ry.12 Rz-.22 sx-.55 sy.45 sz-.75 Lx.2 Ly.02 Lz.42 lz.34 rz-.38 rp.3 hy.66
  hz-.05
@1i hY.1 cY.25 cP.32 cR.1 nY-.1 Rx-.06 Ry.03 Rz.58 sx-.25 sy-.02 sz1 Lx.44 Ly-.05 Lz-.1 lz.5 rz-.52 rp.7 hy.57
  hz.12
@1.35o hY.55 cY.95 cP.34 cR.12 nY-.8 Rx.28 Ry-.08 Rz.44 sx1 sy-.15 sz-.15 Lx.44 Ly-.08 Lz-.2 lz.5 rz-.55 rp.8
  hy.55 hz.14
@1.6 hY.57 cY.98 cP.33 cR.12 nY-.8 Rx.29 Ry-.1 Rz.43 sx1 sy-.2 sz-.22 Lx.44 Ly-.09 Lz-.2 lz.5 rz-.55 rp.8 hy.55
  hz.14
@2 hY.2 cY.4 cP.2 Rx-.05 Ry-.24 Rz.4 sx.8 sy-.55 sz.1 lz.3 rz-.3 hy.68
`),
		on: ALWAYS,
		quick: 55,
		swing: [0.15, 0.08]
	},
	l2: {
		at: 0.085,
		end: 0.27,
		keys: score(`
@0 hY.65 cY.95 cP.25 nY-.8 Rx.26 Ry-.3 Rz.4 sx.9 sy-.55 sz-.2 Lx.44 Ly-.12 Lz-.18 lz.44 rz-.34 hy.58 hz.05
@1i hY-.1 cY-.15 cP.05 cR-.12 Rx-.14 Ry.12 Rz.58 sx.15 sy.22 sz1 Lx.38 Ly-.14 Lz.05 lz-.36 lp.6 rz.46 hy.64 hz.1
@1.35o hY-.6 cY-.95 cP-.12 cR-.14 nY.8 Rx-.46 Ry.34 Rz.14 sx-.75 sy.75 sz-.25 Lx.26 Ly-.04 Lz.4 lz-.46 lp.7
  rz.46 hy.68 hz.1
@1.6 hY-.62 cY-.98 cP-.13 cR-.14 nY.82 Rx-.47 Ry.35 Rz.12 sx-.78 sy.72 sz-.32 Lx.26 Ly-.04 Lz.4 lz-.46 lp.7
  rz.46 hy.68 hz.1
@2 hY-.3 cY-.35 Rx-.42 Ry0 Rz.16 sx-.8 sy.4 sz-.4 lz-.24 rz.26 hy.805
`),
		on: ALWAYS,
		quick: 55,
		swing: [0.15, 0.08]
	},
	l3: {
		at: 0.19,
		end: 0.48,
		keys: score(`
@0 hy.58 hP.3 cP.25 Rx-.24 Ry.22 Rz.24 sx-.3 sy.7 sz-.7 two1 lz.2 rz-.24
@.6o hy1.12 hP-.35 cP-.5 nP.35 hY-.1 cY-.2 Rx-.14 Ry.52 Rz.1 sx-.1 sy.36 sz-1 two1 lx.12 ly.62 lz.24 lp.4 rx-.12
  ry.42 rz-.36 rp1.1
@1i hy.46 hz.14 hP.45 cP.62 nP-.7 hY0 cY0 Rx-.06 Ry-.14 Rz.54 sx0 sy-.24 sz1 two1 lz.56 rz-.5 rp1
@1.5o hy.44 hz.14 hP.48 cP.66 nP-.7 hY0 cY0 Rx-.06 Ry-.2 Rz.52 sx0 sy-.26 sz1 two1 lz.56 rz-.5 rp1
@2 hy.66 hP.14 cP.2 Rx-.32 Ry-.2 Rz.2 sx-.5 sy-.4 sz.6 lz.28 rz-.26
`),
		on: [0.9, 9],
		quick: 55,
		swing: [0.5, 0.1]
	},
	land: {
		at: 0,
		end: 0.38,
		keys: score(`
@0 hy.5 hP.4 cP.4 nP-.3 Lx.24 Ly-.3 Lz.4 Rx-.5 Ry.1 Rz-.1 sx-.6 sy.4 sz-.7 lx.17 lz.26 rx-.18 rz-.3 rp.8 kn.4
@.28o hy.42 hP.52 cP.52 nP-.55 Lx.2 Ly-.42 Lz.38 Rx-.5 Ry.14 Rz-.14 sx-.6 sy.5 sz-.7 lx.17 lz.26 rx-.18 rz-.32
  rp1 kn.4
@.55 hy.45 hP.48 cP.46 nP-.55 Lx.21 Ly-.4 Lz.38 Rx-.49 Ry.08 Rz-.12 sx-.6 sy.4 sz-.7 lx.17 lz.26 rx-.18 rz-.32
  rp.9 kn.3
@1 hy.805
`),
		on: ALWAYS,
		quick: 60,
		swing: NEVER
	},
	parry: {
		at: 0,
		end: 0.24,
		keys: score(`
@0 hy.62 hz.1 hP.24 hY.05 cY.05 cP.18 nP-.3 nY-.05 Rx-.27 Ry.1 Rz.4 sx1 sy.3 sz.06 Lx.3 Ly.16 Lz.34 eb.5 lz.46
  rz-.46 rp.6
@.22o hy.6 hz.04 hP.1 hY.05 cY.05 cP.05 nP-.15 Rx-.26 Ry.12 Rz.3 sx1 sy.32 sz.02 Lx.31 Ly.19 Lz.25 eb.6 lz.46
  rz-.46 rp.4
@.5o hy.61 hz.16 hP.34 hY.05 cY.1 cP.22 nP-.45 Rx-.24 Ry.14 Rz.5 sx1 sy.22 sz.25 Lx.28 Ly.17 Lz.46 eb.5 lz.46
  rz-.5 rp.9
@1 hy.68 Rx-.22 Ry-.1 Rz.38 sx.5 sy.4 sz.6 lz.32 rz-.32
`),
		on: ALWAYS,
		quick: 90,
		swing: NEVER
	},
	plunge: {
		at: 0,
		end: 0.35,
		keys: score(`
@0 hy.86 hP-.1 cP-.35 nP.1 Rx-.12 Ry.52 Rz.18 sx0 sy.2 sz1 two1 ly.4 lz.1 lp.6 ry.36 rz-.18 rp1
@1o hy.86 hP.26 cP.24 nP.25 Rx-.1 Ry.02 Rz.44 sx0 sy-1 sz.1 two1 eb.5 kn.5 ly.62 lz-.02 lp1.1 ry.56 rz-.12 rp1.3
`),
		on: NEVER,
		quick: 34,
		swing: NEVER
	},
	pull: {
		at: 0.1,
		end: 0.36,
		keys: score(`
@0 hy.64 hz.1 hP.3 cP.2 cY.35 Rx-.16 Ry.14 Rz.58 sx0 sy.1 sz1 two0 lz.46 rz-.4 rp.5
@1o hy.58 hz-.1 hP-.25 cP-.1 cY-.35 nP.2 Rx-.24 Ry.02 Rz.36 sx0 sy.25 sz1 two1 lz.46 lp-.2 rz-.3
@1.5 hy.57 hz-.12 hP-.28 cP-.12 cY-.5 nP.2 Rx-.28 Ry0 Rz.28 sx0 sy.3 sz1 two1 lz.46 lp-.2 rz-.3
@2 hy.805
`),
		on: ALWAYS,
		quick: 40,
		swing: NEVER
	},
	rise: {
		at: 0,
		end: 0.5,
		keys: score(`
@0 hy.17 hz.28 hP1.36 cP.1 nP-.3 nY.4 hY0 Lx.32 Ly.02 Lz.2 Rx-.36 Ry.02 Rz.2 sx-.5 sy1 sz0 lz-.34 ly.13 lp1.45
  rz-.42 ry.13 rp1.45
@.34o hy.42 hz.06 hP.95 cP.25 nP-.7 hY0 Lx.24 Ly-.1 Lz.44 Rx-.32 Ry-.12 Rz.4 sx-.7 sy.3 sz.4 lz.2 ly.09 rz-.38
  ry.12 rp1.3
@.62 hy.52 hz.06 hP.55 cP.3 nP-.6 Lx.22 Ly-.26 Lz.36 Rx-.4 Ry-.2 Rz.14 sx-.7 sy-.1 sz-.5 lz.22 rz-.3 rp.7
@1o hy.805 cP-.05
`),
		on: ALWAYS,
		quick: 40,
		swing: NEVER
	},
	skid: {
		at: 0,
		end: 0.16,
		keys: score(`
@0 hy.64 hz-.1 hP-.26 hY-.5 cY-.2 cP.2 nY.6 nP-.1 Lx.42 Ly.1 Lz.36 Rx-.5 Ry0 Rz-.1 sx-.7 sy.1 sz-.7 lz.48 lp-.25
  rz.02
@1o hy.58 hz-.14 hP-.2 hY-.8 cY-.4 cP.34 nY1 nP-.2 Lx.4 Ly-.06 Lz.4 Rx-.5 Ry.06 Rz-.14 sx-.7 sy.2 sz-.7 lz.46
  lp-.15 rz-.06
`),
		on: ALWAYS,
		quick: 45,
		swing: NEVER
	},
	slide: {
		at: 0,
		end: 1,
		keys: score(`
@0 hy.56 hP-.12 hY-.95 cY.25 cP.24 nY.8 nP-.05 Lx.46 Ly.12 Lz.24 Rx-.46 Ry.22 Rz0 sx-.8 sy.4 sz-.4 lx.06 lz.44
  lp.1 rx-.08 rz-.24 rp.1
@1 hy.56 hP-.12 hY-.95 cY.25 cP.24 nY.8 nP-.05 Lx.46 Ly.12 Lz.24 Rx-.46 Ry.22 Rz0 sx-.8 sy.4 sz-.4 lx.06 lz.44
  lp.1 rx-.08 rz-.24 rp.1
`),
		on: NEVER,
		quick: 16,
		swing: NEVER
	},
	throw: {
		at: 0.28,
		end: 0.62,
		keys: score(`
@0 hy.6 hP.3 cP.3 Lx.2 Ly-.36 Lz.36 grip1 lz.26 rz-.24
@.5o hy.52 hz-.06 hP.4 hY-.4 cP.42 cY-.35 nP-.4 Lx.1 Ly-.38 Lz.22 Rx-.42 Ry-.2 Rz-.05 grip1 lz.32 rz-.3 kn.4
@1i hy.8 hz.12 hP0 hY.2 cP-.3 cY.35 nP-.4 Lx.24 Ly.52 Lz.36 Rx-.46 Ry-.05 Rz-.05 lz.3 rz-.36 rp.9
@1.4 hy.8 hz.14 hP.1 hY.3 cP-.2 cY.45 nP-.45 Lx.18 Ly.48 Lz.42 Rx-.46 Ry-.05 Rz-.05 lz.3 rz-.36 rp.9
@2
`),
		on: ALWAYS,
		quick: 34,
		swing: NEVER
	}
} satisfies Readonly<Record<Acted, Score>>
