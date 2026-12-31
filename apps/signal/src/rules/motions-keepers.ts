// Both sets of keys are in metres from the ground, not scaled human poses. Grip and palm
// pin the striking and bracing limbs. Blade turns the shoulder assembly or the spine fan.
import {Keys, moves, pose} from './motion.ts'
import type {KeyShape, Motion, MoveOptions, WholeKey} from './motion.ts'
import {COMMON} from './motions.ts'

const BRACE: WholeKey = {
	blade: [0, 0, 0],
	chest: [0, 2, 0],
	grip: [-0.64, 1.67, 1.06],
	hips: [0, 0, 0],
	look: [0, 0],
	palm: [1.32, 1.65, 0.4],
	place: [0, 1.95, 0],
	t: 0
}
const PROWL: WholeKey = {
	blade: [0, 0, 0],
	chest: [0, 0, 0],
	grip: [-0.46, 0.17, 1.25],
	hips: [0, 0, 0],
	look: [0, 0],
	palm: [0.46, 0.17, 1],
	place: [0, 1.12, -0.98],
	t: 0
}

const COIL = {blade: [0, -13, 0], chest: [0, 9, 0], hips: [0, -7, 0], look: [0, -12], place: [0, 0.65, -1.2]} as const

const PLANT = {
	blade: [-12, -24, 18],
	chest: [23, 48, 18],
	grip: [-0.18, 0.42, 2.23],
	palm: [1.3, 1.38, 0.8],
	place: [0, 1.29, 0.19]
} as const

type TimingOptions = {
	readonly active: number
	readonly harm: number
	readonly low?: boolean
	readonly opening: number
	readonly step?: readonly [number, number, number]
	readonly touch: number
	readonly warn: Exclude<Motion['warn'], ''>
}

function strike(name: string, rest: WholeKey, timing: TimingOptions, ...keys: readonly KeyShape[]) {
	const touch: number = timing.touch
	const harm: number = timing.harm
	const end = touch + timing.active
	const dur = end + timing.opening
	const [from, to, far] = timing.step ?? [0, 0, 0]
	return {
		armour: [0, dur],
		bite: [touch, end],
		dur,
		even: true,
		free: dur,
		harm,
		iron: true,
		keys: [rest, ...keys, {...rest, t: dur}],
		low: timing.low ?? false,
		lunge: {far, flat: name === 'crossing', from, to},
		next: dur,
		power: harm / 7,
		quake: name === 'weight' || name === 'breakwater',
		tells: touch,
		touch,
		track: touch - 0.24,
		turn: 18,
		warn: timing.warn,
		wear: harm
	} satisfies MoveOptions
}

const rivet = strike(
	'rivet',
	BRACE,
	{active: 0.1, harm: 25, opening: 0.775, touch: 0.6, warn: 'white'},
	{chest: [-26, -7, 7], grip: [-0.1, 2.77, 0.87], palm: [1.44, 2.14, 0.6], t: 0.34},
	{chest: [-20, 1, 7], grip: [-0.24, 2.37, 1.1], place: [0.15, 1.77, -0.14], t: 0.53},
	{chest: [21, 30, 6], grip: [-0.1, 1.35, 1.32], t: 0.6},
	{chest: [46, 32, 8], grip: [0.12, 1.19, 2.94], place: [0.04, 1.68, 0.22], t: 0.695},
	{chest: [34, 28, 8], grip: [0.23, 1.04, 2.75], t: 0.94}
)
const sluice = strike(
	'sluice',
	BRACE,
	{active: 0.2, harm: 32, low: true, opening: 0.95, step: [0.52, 0.83, 1.15], touch: 0.675, warn: 'red'},
	{chest: [-32, 14, 24], grip: [-2.45, 0.52, 0.45], palm: [0.8, 2.5, 1.52], place: [-0.22, 1.49, 0], t: 0.45},
	{chest: [-42, 21, 34], grip: [-2.78, 0.32, 0.8], t: 0.675},
	{chest: [22, 31, 57], grip: [0, 0.27, 2.91], place: [0, 1.13, 0.15], t: 0.775},
	{chest: [81, 32, 16], grip: [2.74, 0.35, 1.08], palm: [1.6, 2.4, -0.54], t: 0.875},
	{chest: [88, 21, 5], grip: [2.56, 0.6, 0.51], t: 1.04}
)

const weight = strike(
	'weight',
	BRACE,
	{active: 0.125, harm: 40, opening: 1.3, step: [0.61, 0.91, 1.4], touch: 0.825, warn: 'red'},
	{chest: [-22, -12, 0], grip: [-1.6, 3.8, 1.84], palm: [1.55, 3.6, 0.87], t: 0.38},
	{
		blade: [0, -15, 0],
		chest: [-14, -19, -6],
		grip: [-0.54, 5.27, 1.56],
		palm: [1.16, 4.6, 0.72],
		place: [0, 2, -0.12],
		t: 0.68
	},
	{chest: [16, 18, 4], grip: [-0.08, 2.29, 2.46], palm: [1.71, 2.77, 1.71], place: [0, 1.73, 0.1], t: 0.825},
	{...PLANT, t: 0.92},
	{...PLANT, t: 1.94}
)
const breakwater = strike(
	'breakwater',
	BRACE,
	{active: 0.9, harm: 35, low: true, opening: 1.3, touch: 0.9, warn: 'red'},
	{chest: [0, -9, 0], grip: [-2.31, 2.58, 1.75], palm: [2.11, 2.77, 1.2], place: [0, 1.57, -0.18], t: 0.57},
	{grip: [-1.44, 3.87, 1.52], palm: [1.59, 3.58, 1.32], t: 0.75},
	{
		blade: [6, 25, -12],
		chest: [0, 51, 2],
		grip: [-0.86, 0.38, 1.58],
		palm: [1, 0.62, 1.47],
		place: [0, 1.3, 0.15],
		t: 0.9
	},
	// Both palms rebound. The iron stays edge-on, unlike the long, open plant.
	{blade: [6, 36, -12], chest: [0, 32, 2], grip: [-1.76, 1.04, 1.31], palm: [1.71, 1.15, 1.25], t: 1.22},
	{blade: [6, 36, -12], chest: [0, 32, 2], grip: [-1.82, 1.23, 1.39], palm: [1.78, 1.28, 1.19], t: 2.41}
)
const rip = strike(
	'rip',
	BRACE,
	{active: 0.175, harm: 36, opening: 1.9, step: [0.65, 0.9, 1.44], touch: 0.75, warn: 'red'},
	{...PLANT, blade: [-34, -31, 17], grip: [-1, 0.37, 1.58], t: 0.34},
	{chest: [-28, 34, 32], grip: [-1.66, 0.35, 1.79], t: 0.75},
	{chest: [34, 27, 9], grip: [0, 1.14, 2.66], t: 0.83},
	{chest: [67, -12, -12], grip: [1.93, 3.64, 1.65], t: 0.925},
	{...PLANT, t: 1.32},
	{...PLANT, t: 2.51}
)

const nail = strike(
	'nail',
	PROWL,
	{active: 0.1, harm: 22, opening: 0.65, touch: 0.55, warn: 'white'},
	{chest: [-21, 8, 15], grip: [-0.08, 0.77, 0.94], look: [18, 1], t: 0.31},
	{chest: [-24, 0, -12], grip: [-0.87, 1.08, 1.4], t: 0.55},
	{chest: [28, 5, 12], grip: [0.52, 0.63, 1.93], place: [0.1, 1, -0.82], t: 0.65},
	{grip: [0.28, 0.17, 1.57], t: 0.82}
)
const broadside = strike(
	'broadside',
	PROWL,
	{active: 0.15, harm: 29, opening: 0.75, step: [0.45, 0.8, 1.17], touch: 0.65, warn: 'red'},
	{blade: [24, 18, 78], chest: [-48, 9, 23], hips: [-15, 0, 0], place: [-0.16, 0.87, -0.91], t: 0.54},
	{blade: [82, 9, 85], chest: [-59, 0, 14], t: 0.65},
	{blade: [171, 4, 76], chest: [71, 2, -12], grip: [0.41, 0.4, 1.37], place: [0.16, 1.02, -0.88], t: 0.8},
	{blade: [150, 12, 42], chest: [57, 14, -4], t: 0.99}
)

const bound = strike(
	'bound',
	PROWL,
	{active: 0.125, harm: 28, opening: 1, step: [0.55, 0.82, 2.28], touch: 0.675, warn: 'white'},
	{...COIL, t: 0.47},
	{...COIL, t: 0.565},
	{
		blade: [0, 32, 0],
		chest: [0, -18, 0],
		grip: [-0.35, 1.12, 1.91],
		palm: [0.38, 0.96, 1.7],
		place: [0, 1.32, -0.84],
		t: 0.69
	},
	{
		chest: [0, 17, 0],
		grip: [-0.37, 0.57, 1.78],
		look: [0, 8],
		palm: [0.39, 0.75, 1.79],
		place: [0, 1.4, -0.84],
		t: 0.8
	},
	{...COIL, t: 0.94}
)
const crossing = strike(
	'crossing',
	PROWL,
	{active: 0.175, harm: 34, opening: 0.85, step: [0.725, 0.93, 5.85], touch: 0.725, warn: 'red'},
	{...COIL, grip: [-0.57, 0.22, 0.85], t: 0.22},
	{grip: [-0.44, 0.38, 1.3], t: 0.35},
	{chest: [-13, 6, 9], grip: [-0.51, 0.17, 0.81], t: 0.49},
	{...COIL, grip: [-0.45, 0.31, 1.27], t: 0.7},
	{
		blade: [-15, 23, -42],
		chest: [12, -2, 18],
		grip: [-0.61, 0.78, 1.77],
		palm: [0.28, 0.39, 1.36],
		place: [0, 1.14, -0.83],
		t: 0.81
	},
	{blade: [-30, 15, -58], chest: [25, 8, 24], place: [0, 1, -0.89], t: 0.92},
	{...COIL, t: 1.11}
)
const close = strike(
	'close',
	PROWL,
	{active: 0.8, harm: 33, low: true, opening: 1.8, touch: 0.95, warn: 'red'},
	{blade: [0, 38, 0], chest: [0, -10, 0], grip: [-1, 0.81, 1.38], look: [0, -18], t: 0.51},
	{blade: [0, 48, 0], chest: [28, 13, 16], grip: [0.52, 0.18, 1.53], place: [0, 0.93, -1.07], t: 0.92},
	{blade: [0, 38, 0], chest: [0, 9, 0], grip: [-0.37, 0.17, 1.32], t: 1.68},
	{...COIL, t: 1.95},
	{...COIL, t: 2.87}
)

// First the support goes, then the weight it was carrying. Neither of these bodies
// can drop its "weapon": the iron and the claws stay attached in the final pose.
const CRUMBLE = {
	dur: 99,
	ends: 0.9,
	even: true,
	free: 99,
	grip: 14,
	keys: [
		BRACE,
		{chest: [-13, -15, 6], grip: [-1.6, 2.1, 1.05], t: 0.16},
		{...PLANT, chest: [23, 68, -12], palm: [1.28, 0.36, 1.75], t: 0.45},
		{
			blade: [-12, -39, 31],
			chest: [23, 66, -17],
			grip: [-0.45, 0.39, 2.15],
			hips: [0, 0, -12],
			place: [0.18, 0.66, 0.25],
			t: 0.65
		},
		{chest: [26, 62, -29], palm: [1.5, 0.35, 1.73], place: [0.19, 0.74, 0.33], t: 0.72},
		{chest: [28, 73, -34], hips: [0, 5, -21], place: [0.3, 0.57, 0.39], t: 0.96},
		{t: 99}
	],
	lying: true
} satisfies MoveOptions
const FOLD = {
	dur: 99,
	ends: 0.6,
	even: true,
	free: 99,
	grip: 12,
	keys: [
		PROWL,
		{blade: [0, 22, 0], chest: [8, -17, 0], grip: [-0.59, 0.47, 1.36], t: 0.14},
		{chest: [14, 8, 35], grip: [-0.37, 0.13, 1.71], palm: [0.63, 0.18, 1.27], place: [0, 0.55, -0.97], t: 0.31},
		{blade: [0, -22, -48], chest: [7, 7, 67], hips: [0, 0, 45], look: [-12, 9], place: [0, 0.44, -0.92], t: 0.44},
		{blade: [0, -31, -54], chest: [4, 3, 78], hips: [0, 0, 56], look: [-18, 16], place: [0, 0.39, -0.9], t: 0.63},
		{t: 99}
	],
	lying: true
} satisfies MoveOptions

export const SENTINEL_MOVES = {
	carry: new Keys([BRACE], {even: true}),
	motions: moves({...COMMON, breakwater, die: CRUMBLE, dieback: CRUMBLE, rip, rivet, sluice, weight}),
	spent: pose({...BRACE, ...PLANT})
}
export const STALKER_MOVES = {
	carry: new Keys([PROWL], {even: true}),
	motions: moves({...COMMON, bound, broadside, close, crossing, die: FOLD, dieback: FOLD, nail}),
	spent: pose({...PROWL, ...COIL})
}
