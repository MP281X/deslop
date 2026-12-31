// Every value that decides how the fight's effects look and how long they last. The effects hold on to its sections and
// read each value at use: set one in place, and the next picture shows it. Metres, seconds and radians unless it says
// otherwise; a list has one entry for each drawing.
import {Option, Schema} from 'effect'

import type {KindName} from '#rules/kinds.ts'
import type {Vec3} from '#rules/math.ts'

// How the edge of a boss's ground is torn: common.wgsl names them.
const RIM = {claws: 2, courses: 1, torn: 0} as const

// Half its length and width; how deep it reaches; until it has grown; how long before it is seen.
const FLAT = {bend: 0, deep: 0.09, grows: 0, strength: 0.92, wait: 0}

// Of each drawing of a blow.
const LIVES: Record<string, number> = {block: 0.17, die: 0.25, fallcut: 0.25, hit: 0.21, parry: 0.21, wall: 0.17}
// When in a move a boss's feet dig into the ground, where the Falls sentinel drips, and what of him strikes besides the
// edge itself.
const BEATS: Record<string, readonly Beat[]> = {
	bound: [{at: 0.55, limb: 'hind'}],
	crossing: [
		{at: 0.22, limb: 'fore'},
		{at: 0.49, limb: 'fore'},
		{at: 0.725, limb: 'hind'}
	],
	nail: [{at: 0.8, limb: 'fore'}]
}
const LIPS: readonly Lip[] = [
	{at: [0, 1.2, 0.42], bone: 0},
	{at: [0.07, 2.55, -0.56], bone: 2},
	{at: [-1.25, 2.95, 0.76], bone: 2},
	{at: [1.11, 0.85, 0.27], bone: 7}
]
const ALSO: Record<string, readonly Limb[]> = {
	breakwater: ['fist'],
	close: ['fan'],
	crossing: ['fan'],
	rip: ['ring'],
	weight: ['fist']
}
const WEIGHTS: Record<string, Weight> = {cut3: 'strong', fallcut: 'strong', heavy: 'heavy'}
// Bone white, wherever it is.
const PAPER = [1, 0.958, 0.852]

// The dyes by their number. The last two are whose stroke it is: an enemy's are the red and the wine.
export const DYE = {amber: 5, ink: 0, night: 7, own: 8, ownDark: 9, paper: 1, red: 2, shade: 4, white: 6, wine: 3}

// What ground.wgsl can draw.
export const STAIN = {crack: 1, lane: 6, pool: 5, ring: 4, scratch: 3, skid: 2, splat: 0, stance: 8, trail: 7} as const

const PLAIN = {
	burns: false,
	drips: false,
	embers: false,
	lane: Option.none(),
	rim: RIM.torn,
	shadow: false,
	shatters: false,
	size: 1,
	track: Option.none()
}
function blade(from: number, to: number) {
	return Option.some({from, to})
}
const BODIES: Record<KindName, BodyEffects> = {
	caged: {...PLAIN, lane: Option.some('pass'), span: blade(0.12, 1.45)},
	doorman: {...PLAIN, burns: true, shatters: true, span: blade(-1.4, 1.4)},
	first: {...PLAIN, span: blade(0.55, 1.5)},
	half: {...PLAIN, span: blade(-0.5, 0.46)},
	hero: {...PLAIN, span: blade(0.25, 1.42), track: Option.some({claws: 0, long: 0.13, wide: 0.05})},
	sentinel: {
		...PLAIN,
		drips: true,
		rim: RIM.courses,
		size: 2.3,
		span: Option.none(),
		track: Option.some({claws: 0, long: 0.3, wide: 0.17})
	},
	stalker: {
		...PLAIN,
		rim: RIM.claws,
		size: 1.5,
		span: Option.none(),
		track: Option.some({claws: 3, long: 0.12, wide: 0.075})
	},
	torn: {...PLAIN, embers: true, shadow: true, span: blade(0.12, 1.45)}
}

const CRACK = {...FLAT, deep: 0.32, grows: 0.07, kind: STAIN.crack, life: 2.4}
const RING = {...FLAT, deep: 0.32, grows: 0.16, kind: STAIN.ring}
const SKID = {...FLAT, kind: STAIN.skid}
const SPLAT = {...FLAT, grows: 0.05, kind: STAIN.splat, life: 1.9}

export const VALUES = {
	// Drawings a second.
	beat: 24,
	bodies: BODIES,
	// The last places of the soles and the point, which push plants and water.
	brush: {each: 0.075, lasts: 0.25, swings: 15},
	// A heavy gathers strokes from the air, and flashes once it is full.
	charge: {
		core: {length: {from: 0.2625, to: 1.05}, lift: 0.35, outline: 1.8, tip: 0.6, width: {from: 0.02, to: 0.05}},
		flash: {lift: 0.5, lines: 2, long: [0.6, 0.84, 0.6, 0.32], tip: 0.5, turns: 0.4, width: 0.016},
		gather: {
			along: {from: 0.15, to: 1},
			count: {from: 2, to: 7},
			far: {from: 0.75, to: 0.3},
			lift: 0.5,
			long: 0.72,
			scatter: {from: 0.7, to: 1.3},
			tip: 0.8,
			width: {from: 0.012, to: 0.028}
		}
	},
	// Where the Doorman's door fell flat.
	cracks: {
		count: 13,
		dust: {
			count: 44,
			dyes: [DYE.paper, DYE.ink, DYE.paper, DYE.wine],
			fades: {from: 0.08, to: 0.58},
			far: {from: 0.5, to: 1.4},
			lasts: 0.6,
			least: 0.15,
			lift: 0.1,
			near: {from: 0.2, to: 0.8},
			out: 0.35,
			rise: {from: 0.05, to: 0.37},
			thins: 0.5,
			up: 0.04,
			wear: {from: 0.15, to: 0.9},
			wears: 0.15,
			width: 0.03
		},
		// Half the broken ground, along the door and across it.
		half: {long: 1.4, wide: 1},
		lift: 0.03,
		// A crack, and the branch of every other one: the share of its length it takes.
		lines: [
			{along: {from: 0, to: 1}, every: 1, seed: 0, turns: 0, width: 0.021},
			{along: {from: 0.45, to: 0.85}, every: 2, seed: 1, turns: 0.32, width: 0.012}
		],
		long: {from: 0.45, to: 1.4},
		mends: 0.5,
		out: 0.1,
		pixels: 0.7,
		starts: -0.3,
		stays: 9.7,
		stones: {
			count: 16,
			dyes: [DYE.ink, DYE.paper, DYE.paper, DYE.paper],
			falls: 4.9,
			lift: 0.05,
			long: {from: 0.03, to: 0.1},
			outline: 1.2,
			speed: {from: 0.8, to: 2.8},
			turns: {from: 7, to: 16},
			up: {from: 1.6, to: 4.2},
			widths: [0.35, 0.8, 0.7, 0.3]
		},
		wanders: 0.16
	},
	// Water that runs through the stones of the Falls sentinel. It holds back before a stamp and swells before the ground
	// breaks.
	drips: {
		each: 0.17,
		fades: 0.17,
		falls: 4.9,
		far: 26,
		fills: {each: 0.045, move: 'breakwater'},
		lift: 0.12,
		// Where it leaves him: the bone, and the place on him as he was made.
		lips: LIPS,
		long: {from: 0.08, to: 0.24},
		// Of what it held back, the most it lets go at once.
		pent: 0.9,
		scatter: 0.12,
		splash: {long: {from: 0.05, to: 0.2}, width: 0.012},
		stops: 'weight',
		width: 0.014
	},
	// Red, green and blue of each dye but the two of the owner.
	dyes: [
		[0.045, 0.032, 0.072],
		PAPER,
		[1, 0.235, 0.066],
		[0.56, 0.062, 0.075],
		[0.4, 0.3, 0.5],
		[1, 0.7, 0.28],
		[1, 1, 0.985],
		[0.17, 0.1, 0.2]
	],
	// Out of Torn paper's tear: `whole` until he is torn `open`.
	embers: {
		aside: {open: 0.75, whole: 0.12},
		// Beyond this from the eye none is drawn.
		far: 26,
		life: {from: 0.45, to: 1.15},
		lift: 0.06,
		long: {from: 0.022, to: 0.052},
		many: {open: 46, whole: 4},
		out: {open: 1.1, whole: 0.25},
		pixels: 2.6,
		reddens: 0.55,
		scatter: {from: 0.5, to: 1.5},
		shrinks: 0.7,
		slows: 0.35,
		up: {from: 0.5, to: 1.6},
		width: 0.42
	},
	// Blows that run over the ground. How far and how fast is in the rules.
	front: {
		crest: 0.27,
		// Beyond this from the eye none is drawn.
		far: 45,
		// The ground on either side of the way out of a closing one, scratched open.
		gap: {hook: 0.3, inside: 0.8, lift: 0.14, long: 2.6, pixels: 9, points: 9, width: 0.13},
		// How far its crest leans back, against the way it runs.
		leans: 0.1,
		lift: 0.3,
		// Before whoever plays here it rises, so many seconds before it is there, over so many metres.
		rises: {by: 0.17, over: 1.3, within: 0.42},
		// Water that runs in under him before it breaks out.
		runnels: {
			count: 11,
			far: {from: 2.3, to: 4.3},
			lift: 0.1,
			near: 0.75,
			pixels: 8,
			points: 8,
			wanders: 0.2,
			width: 0.07
		},
		// The claw goes round before it closes: three lines, of which the red one is where it will strike.
		scratch: {
			lift: 0.14,
			lines: [
				{dye: DYE.red, out: 0, width: 0.045},
				{dye: DYE.ink, out: 0.13, width: 0.03},
				{dye: DYE.ink, out: 0.29, width: 0.018}
			],
			pixels: 3,
			round: 0.9
		}
	},
	// What the ground is painted in, by number: ground.wgsl names them.
	ground: {
		blood: [0.2, 0.028, 0.036],
		cool: [0.12, 0.5, 0.95],
		hot: [0.8, 0.97, 1],
		ink: [0.045, 0.036, 0.06],
		lane: [0.16, 0.56, 0.98],
		metal: [1, 0.95, 0.88],
		paper: PAPER,
		rim: [0.62, 0.56, 0.5],
		spark: [1, 0.93, 0.78],
		stance: [0.03, 0.02, 0.05]
	},
	impact: {
		block: {length: 0.8, opens: 1.5, scale: 1.25, sparks: 9, thin: [1, 0.7, 0.3], wear: [0, 0, 0.4], width: 0.045},
		// The last blow.
		die: {
			long: [2.3, 2.7, 2.8, 2.8, 2.8, 2.8],
			splash: {length: 1.9, wide: 0.6},
			wear: [0, 0, 0, 0.4, 0.6, 0.8],
			width: [0.14, 0.12, 0.08, 0.05, 0.03, 0.015]
		},
		// Straight down.
		fallcut: {
			apart: 0.22,
			lift: -0.2,
			long: [0.5, 1.1, 1.5, 1.5, 1.2, 0.8],
			scatter: {from: 0.6, to: 1.2},
			tip: 0.12,
			up: 0.25,
			wear: [0, 0, 0, 0, 0.3, 0.3],
			width: 0.012
		},
		// The track of the part that struck, by the weight of the blow.
		hit: {
			dry: [0, 0.13, 0.35, 0.62, 0.86],
			foe: {dry: DYE.wine, wet: DYE.red},
			heavy: {calm: 0.09, core: DYE.paper, lift: 0.72, lip: DYE.red, width: 0.17},
			hero: {dry: DYE.own, wet: DYE.paper},
			lift: 1,
			long: {heavy: 2.3, light: 1.95, strong: 2.35},
			splash: {length: {light: 1.15, strong: 1.4}, wide: {light: 0.3, strong: 0.36}},
			// A second splash for whoever plays.
			splash2: {length: 0.72, turn: 0.24, wide: 0.62},
			thin: [1, 0.86, 0.55, 0.3, 0.18],
			width: {light: 0.0625, strong: 0.09375}
		},
		life: LIVES,
		parry: {
			flick: {lift: 0.48, out: 0.08, outline: 1.5, step: 0.15, tip: 0.24},
			flicks: [
				{angle: -0.29, length: 0.72, width: 0.035},
				{angle: -0.07, length: 0.43, width: 0.021},
				{angle: 0.31, length: 0.93, width: 0.026}
			],
			foe: {bend: 0.02, long: [1.7, 2, 2.1, 2.1], wear: [0, 0, 0, 0.4], width: 0.062},
			hero: {bend: 0.03, long: [2.7, 3.2, 3.3, 3.3], wear: [0, 0, 0, 0.35], width: 0.088},
			thin: [1, 0.85, 0.58, 0.36],
			// If the two weapons lie nearly alike.
			turn: 1.25
		},
		slash: {bend: 0.05, lift: 0.55, middle: 0.46},
		sparks: {
			falls: 0.12,
			far: [0.04, 0.3, 0.62],
			lift: 0.44,
			long: [0.55, 0.5, 0.26],
			// How much wider its dark rim is.
			rim: 1.9,
			scatter: 0.18,
			spread: {from: 0.7, to: 1.3},
			tip: 0.7,
			uneven: {from: 0.45, to: 1.25},
			width: [0.0095, 0.007, 0.0045]
		},
		splash: {falls: 0.144, lift: 0.5},
		// On the glass of the one who is struck.
		torn: {calm: 0.5, wear: [0.16, 0.24, 0.36, 0.5], width: [0.17, 0.14, 0.09, 0.04]},
		wall: {opens: 0.75, power: {from: 0.8, to: 1.5}, sparks: 5}
	},
	// The light in the Doorman's head.
	keyhole: {
		// It burns from this much of his life down, and is dark again above that.
		burns: 0.5,
		burst: {
			count: 13,
			each: 0.06,
			holds: 0.26,
			lasts: 0.4,
			long: {from: 0.55, to: 1.6},
			size: 1.12,
			wide: {from: 0.7, to: 1.3}
		},
		dark: 0.6,
		// How deep in his head it shines, seen from before and from behind.
		deep: {before: 0.24, behind: -0.19},
		glow: {amber: 0.72, beat: 12, count: 5, long: {from: 0.33, to: 0.43}, starts: 0.2, white: 0.42, width: 0.024},
		// Half the hole's width and its height over the middle of his lock plate, from the top; then the rim of the plate.
		hole: [
			[0.385, 0.01],
			[0.354, 0.129],
			[0.248, 0.212],
			[0.11, 0.21],
			[0.011, 0.123],
			[-0.024, 0.086],
			[-0.18, 0.135],
			[-0.342, 0.186]
		],
		lift: 0.35,
		plate: [
			[0.657, 0.05],
			[0.587, 0.27],
			[0.435, 0.466],
			[0.198, 0.549],
			[-0.046, 0.512],
			[-0.202, 0.367],
			[-0.494, 0.453]
		],
		// Of the burst, the ones behind first.
		rays: [
			{dye: DYE.ink, long: 1.09, width: 0.125},
			{dye: DYE.white, long: 1, width: 0.085}
		],
		// Of its burst: from the light, which stands behind him, over the ground.
		shadow: {behind: 1.9, out: 0.06, starts: 0.35, up: 6}
	},
	// The Caged light's own light runs ahead of him, and his point scratches the ground.
	lane: {
		// The share of his run in which it has gone the whole way.
		calm: 0.12,
		eases: 1.6,
		goes: 0.45,
		light: {...FLAT, deep: 0.32, kind: STAIN.lane, strength: 1, wide: 0.42},
		over: 0.12,
		part: 1.6,
		scratch: {...FLAT, deep: 0.2, kind: STAIN.trail, life: 1.1, strength: 1, wide: 0.06},
		// Metres between two scratches.
		step: 0.45,
		touches: 0.3
	},
	marks: {
		// A guard that breaks: two torn passes under the feet.
		broken: {...CRACK, bend: 1, kind: STAIN.stance, life: 1.5, long: 0.82, strength: 1, wide: 0.24},
		crack: {hard: {...CRACK, long: 0.6, wide: 0.6}, slam: {...CRACK, long: 0.52, wide: 0.52}},
		// Metres a second over nine that crack the ground.
		hard: 1.5,
		pool: {...FLAT, deep: 0.32, kind: STAIN.pool, life: 60, long: 1.05, strength: 0.95, wide: 1.05},
		ring: {
			jump: {...RING, life: 0.17, long: 0.38, strength: 0.8, wide: 0.38},
			land: {...RING, life: 0.21, long: 0.55, strength: 0.9, wide: 0.55},
			slam: {...RING, life: 0.25, long: 0.95, wide: 0.95}
		},
		// How far back along the wall an edge is followed: longer the harder it hit.
		scratch: {
			scrape: 0.35,
			stamp: {...FLAT, kind: STAIN.scratch, life: 1.6, wide: 0.09},
			wall: {from: 0.7, life: 2.4, long: 0.95, to: 1.6}
		},
		// Of a slam: a heavy, whatever falls from high, and all else.
		size: {fall: 1.35, heavy: 1, other: 0.9},
		skid: {
			dash: {foe: {...SKID, life: 1.3, long: 0.3, wide: 0.13}, hero: {...SKID, life: 1.3, long: 0.42, wide: 0.13}},
			dashend: {foe: {...SKID, life: 1.6, long: 0.35, wide: 0.15}, hero: {...SKID, life: 1.6, long: 0.55, wide: 0.15}}
		},
		splat: {
			far: {heavy: 1.15, light: 0.55, strong: 0.8},
			stamp: {
				heavy: {...SPLAT, long: 0.85, wide: 0.38},
				light: {...SPLAT, long: 0.3, wide: 0.13},
				strong: {...SPLAT, long: 0.46, wide: 0.21}
			},
			wait: {ground: 0.125, wall: 0.06}
		}
	},
	// The figure itself in flat ink.
	prints: {
		flash: {lasts: 0.035, near: 3, veil: 0.5, width: 0.03},
		// Of its rim, in pixels: once it struck in red and the world is torn open for it, and while it warns.
		rim: {bare: 9, ink: 3.4, red: 5.4, white: 5.4},
		// It creeps over him first, then he melts.
		sink: {creeps: 0.42, gone: 0.985, melts: 0.98, width: 0.02}
	},
	// The ground of a boss.
	ring: {
		// The first blows take the most.
		bend: 1.3,
		// Metres beyond its edge until the last of it is colour.
		clears: 5.2,
		// Dead, he has to lie first.
		falls: 1.05,
		flinch: 0.6,
		// How far off a blow throws it: at least, for each part of his life, and at most.
		jolt: {each: 4, least: 0.45, most: 1.4},
		// He never stands nearer to the edge.
		keeps: 1.5,
		// He counts as so much nearer while it is his.
		kept: 0.6,
		lag: 0.3,
		least: 5,
		// How far down he was the last time, for a moment, if it was not more than `under`.
		missed: {
			dashes: 26,
			fades: 0.7,
			full: 0.95,
			lasts: 2.6,
			lift: 0.14,
			points: 5,
			share: 0.62,
			under: 0.6,
			wanders: 0.1,
			width: 0.05
		},
		opens: 1.1,
		restores: 1.7,
		settles: 0.15,
		// By several blows, at most.
		thrown: 1.8,
		// Until the edge is there after a blow, and after one of `over` this much of his life; the colour comes later.
		time: {big: 0.5, over: 0.2, small: 0.4, wet: 0.55},
		whole: 11
	},
	// Torn paper drops as a sheet.
	sheet: {
		burst: {
			count: 48,
			dyes: [DYE.ink, DYE.ink, DYE.paper, DYE.ink, DYE.wine],
			fades: {from: 0.1, to: 0.5},
			far: {from: 0.55, to: 1.35},
			lasts: 0.5,
			least: 0.1,
			lift: 0.14,
			near: {from: 0.15, to: 0.75},
			out: 0.28,
			// Of every third, which leaves the ground.
			rise: 0.12,
			thins: 0.6,
			up: 0.03,
			wear: {from: 0.1, to: 0.85},
			wears: 0.1,
			width: 0.02,
			widthUp: 0.009
		},
		hem: {
			inside: {from: 0.016, to: 0.116},
			lift: 0.03,
			pixels: 1.1,
			wear: {from: 0.46, to: 0.3},
			width: {from: 0.016, to: 0.04}
		},
		shade: {ends: 0.06, lift: 0.03, starts: 0.1, wear: 0.78},
		// The strip a blade cuts off him.
		slip: {
			bright: 0.05,
			count: 9,
			fades: 0.45,
			falls: 3.2,
			lasts: 0.7,
			lift: 0.1,
			line: {high: 2.35, lasts: 0.12, lift: 0.5, low: 0.1, thin: 0.014, wide: 0.035},
			long: {from: 0.045, to: 0.105},
			outline: 0.9,
			speed: {from: 0.5, to: 1.8},
			turns: {from: 9, to: 17},
			up: {from: 0.4, to: 1.6},
			widths: [0.12, 0.5, 0.42, 0.06]
		},
		sparks: {count: 18, life: {from: 0.5, to: 1}, speed: {from: 0.7, to: 2}, up: {from: 0.9, to: 2.1}}
	},
	// Kicked up by feet: grains and snow, and leaves out of a tuft.
	spray: {
		grain: {
			back: {from: 0.24, to: 0.88},
			count: 2,
			falls: 0.9,
			life: 0.41,
			lift: 0.02,
			long: 0.16,
			side: {from: 0.53, to: 1.53},
			tip: 0.38,
			up: {from: 0.35, to: 0.63},
			wear: {from: 0.1, to: 0.95},
			width: 0.038
		},
		leaf: {lasts: 0.63, lift: 0.01, long: 0.112, power: 0.72, tip: 0.61, width: {from: 0.009, to: 0.032}},
		// Over snow less is enough.
		power: {dry: 0.83, snow: 0.39}
	},
	// Behind an edge while it cuts.
	sweep: {
		fade: [0.12, 0.62],
		foe: {lasts: 0.085, lift: 0.3},
		hero: {lasts: 0.1, lift: 0.45},
		// How far back a blow looks for its track.
		reads: 0.115,
		width: {heavy: 0.2, light: 0.115, strong: 0.15}
	},
	// Prints of a boss's feet, and what a claw or a leap leaves behind it.
	tracks: {
		// By the move: when, and which feet.
		beats: BEATS,
		claw: {apart: 0.055, long: 0.11, width: 0.014},
		far: 24,
		lasts: 9,
		lift: 0.08,
		many: 64,
		// Dragged, a print is so much longer and its claws are too.
		rake: {fore: 4.2, hind: 3.2},
		up: 0.02,
		wear: {from: 0.12, to: 0.95}
	},
	// Hood, mantle and boots of a hero who dashes or flies.
	trail: {
		// How dry the brush is from the start: it splits into hairs.
		dry: 0.36,
		eats: [0.3, 0.62, 0.86],
		flies: 4,
		gap: {each: 0.05, first: 0.34},
		lasts: 0.45,
		lift: {edge: -0.3, paint: -0.27},
		lines: [
			{bone: 4, dark: DYE.ownDark, high: 1.7, light: DYE.own, long: 1.9, offset: 0.02, width: 0.05},
			{bone: 2, dark: DYE.ink, high: 1.38, light: DYE.own, long: 1.5, offset: 0, width: 0.062},
			{bone: 15, dark: DYE.ink, high: 0.12, light: DYE.shade, long: 1.7, offset: 0.02, width: 0.032},
			{bone: 16, dark: DYE.ownDark, high: 0.12, light: DYE.own, long: 1.25, offset: 0.05, width: 0.032}
		],
		pixels: {edge: 3.5, paint: 17},
		// Metres a second at which it has its own size, and by how much it differs from that at most.
		speed: 9,
		stretch: {from: 0.6, to: 1.5},
		wear: {edge: 0.08, paint: 0.13}
	},
	// White closes round the jaws, red opens into teeth.
	warning: {
		// Whatever strikes besides the edge itself, by the move.
		also: ALSO,
		// Dark behind it, so that it stands out on paper and snow too: how much wider than the sign.
		back: {long: 1.12, wide: 1.9},
		// Shade where a weight comes down: ahead of him and beside him, and half its width.
		falls: {ahead: 2.25, aside: -0.18, lift: 0.1, move: 'weight', size: 0.85, starts: 0.12, wear: 0.8},
		from: 0.55,
		// What comes low shows on the ground under it.
		ground: {lift: 0.12, move: 'sluice', points: 9, width: 0.07},
		lift: 1.6,
		outline: 2.4,
		over: 0.05,
		red: {side: {from: 0.08, to: 0.19}, teeth: 9, width: 0.074},
		ringOutline: 2.2,
		shake: 0.03,
		shortest: 0.08,
		to: {from: 0.45, to: 1.04},
		white: {
			// Two strokes of a hand round the tip, no circle: where each begins, how far it goes, how it opens or closes in.
			jaws: [
				{from: 0.35, round: 2.7, wide: {from: 0.84, to: 1.2}},
				{from: 3.75, round: 1.7, wide: {from: 1.12, to: 0.9}}
			],
			ring: {from: 0.62, to: 0.2},
			ringWidth: {from: 0.036, to: 0.062},
			tip: 0.72,
			width: 0.096
		}
	},
	// How heavy a blow lands, by its move. Of the rest an enemy's are strong and a hero's light.
	weights: WEIGHTS,
	// The world torn open by a blow that tells.
	// The whole of it only once in `rests` seconds, for a boss or a death; else the ink tears open round the wound.
	world: {ebbs: 0.7, holds: 1.2, least: 0.3, near: 2.6, opens: [0.1, 0.34, 0.74], rests: 60}
}

// A part of a boss that strikes too: the other fist, the fan on its back, the ring on its shoulder.
export type Limb = typeof Limb.Type
const Limb = Schema.Literals(['fan', 'fist', 'ring'])
// Which of its feet, and when.
export type Beat = {readonly at: number; readonly limb: typeof Feet.Type}
const Feet = Schema.Literals(['fore', 'hind'])
export type Lip = {readonly at: Vec3; readonly bone: number}

export type Range = {from: number; to: number}

// Which effects a body has, besides those that everybody has.
export type BodyEffects = {
	// The light in its head, from half its life on.
	burns: boolean
	// Water runs out of it.
	drips: boolean
	// Embers fly out of its tear.
	embers: boolean
	// The move on whose way its light runs ahead of it, and its point drags behind.
	lane: Option.Option<string>
	// How the edge of its ground is torn.
	rim: number
	// Its shadow is where it will drop.
	shadow: boolean
	// The ground it broke mends once nobody like it is there.
	shatters: boolean
	// How much bigger its strokes and warnings are.
	size: number
	// Along its weapon, between which it paints. Without one it strikes with its own body.
	span: Option.Option<Range>
	// Its prints: how many claws, and half the length and width of the sole.
	track: Option.Option<{claws: number; long: number; wide: number}>
}
export type Weight = typeof Weight.Type
const Weight = Schema.Literals(['heavy', 'light', 'strong'])

export function within(range: Readonly<Range>, share: number) {
	return range.from + (range.to - range.from) * share
}
// Which drawing it is at, so long after it began.
export function beat(age: number) {
	return Math.floor(age * VALUES.beat + 0.001)
}
// The drawing of whatever has no beginning.
export function tick(wall: number) {
	return Math.floor(wall * VALUES.beat)
}
