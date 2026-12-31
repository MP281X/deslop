// How a body feels in the hand: every value of it, in metres, seconds and radians unless it says otherwise. Each kind has
// a record of its own, read at the moment it is used, so that a changed value counts from the next step on.

import {exactTan} from './exact.ts'

const USUAL = {
	// How a blow finds whom it is meant for.
	aim: {
		// Round the way of his thumb, in which somebody is meant who is not locked on.
		cone: (60 * Math.PI) / 180,
		// How near an enemy that strikes has to be for a dash to be in time.
		dashes: 5,
		// How far an enemy may turn while it winds up.
		helps: (12 * Math.PI) / 180,
		// How near one is whom a loaded blow is meant for, unless the thumb is held so far off him.
		loads: 6,
		loadsOff: 1.2,
		// Between two bodies, at which the outer half of his blade meets.
		meets: 1.75,
		// The furthest a loaded blow carries him.
		most: 1.8,
		// How near somebody has to be to be meant.
		near: 3,
		// The furthest a flick up looks for a blow to parry.
		parries: 4.4,
		// Locked on somebody.
		reach: 5.5,
		// How far he may turn to whom he is locked on.
		turns: (45 * Math.PI) / 180
	},
	// The pose a blow bends him into, by its strength: from the back or the front, from a side, driven down or lifting.
	bends: {
		blade: {lifted: 0.55, sinks: 0.35, turn: 0.7},
		chest: {aside: 0.42, back: 0.38, driven: 0.55, level: 0.7, lifted: 1.25, on: 0.3, turn: 0.62},
		hands: {aside: 0.1, lifted: 0.16, sinks: 0.1},
		head: {driven: 0.35, lifted: 0.45, turn: 0.3},
		hips: {aside: 0.16, back: 0.1, on: 0.12, turn: 0.28},
		// How much more of it a light blow brings.
		hurt: 1,
		place: {ahead: 0.1, aside: 0.09, driven: 0.13, sinks: 0.03}
	},
	climb: {
		// A lip that a jump just misses: how far above his feet, his speed up at most, and on at least.
		catch: 0.48,
		catchClears: 0.14,
		catchRise: 5.35,
		catchSpeed: 3.2,
		// How far his feet come over a ledge, and `catchClears` over a lip.
		clears: 0.06,
		// The highest ledge taken at a run.
		highest: 1.27,
		// The share of his speed he keeps over a low one, and over the highest.
		keeps: 0.92,
		keepsLeast: 0.72,
		// The least speed he takes one at, and the least he comes up with.
		least: 2.5,
		vault: 3.4
	},
	dash: {
		// In which a blow through the place he dashed from was meant for him: longer, and he only walked away in time.
		meant: 0.3,
		// From the start of one to the next. Two blows, whoever strikes them, are at least a second apart: no pair needs a
		// dash given back.
		pause: 0.9,
		// In which it goes through everything.
		through: 0.2,
		// The speed down past which it no longer catches him.
		tooFast: 9,
		// The share of it that deep water takes.
		wade: 0.32
	},
	fall: {
		// The speed from which gravity grows.
		from: 10,
		// Metres a second squared.
		gravity: 20,
		// The speed that makes a hard landing.
		hard: 9.5,
		// The speed from which a fall costs life, and how much more costs all of it.
		hurts: 22,
		// The share of his speed a hard landing leaves.
		keeps: 0.25,
		kills: 30,
		// How much gravity grows.
		more: 90,
		// The cut out of the air: straight down that fast, after it was held at that speed up.
		plunge: 15,
		poise: 1.2,
		// The share of his speed left with a dash asked for just before.
		rolls: 0.85,
		// How much harder he may land on sand and earth.
		soft: 1.5,
		// The speed at which gravity has grown.
		to: 14
	},
	ground: {
		// How far down he lets a foot hang over before he falls.
		drop: 0.5,
		// How fast his body follows it up and down: metres a second standing, and more for each of his speed.
		follows: 0.4,
		followsRun: 1.3,
		// How fast his body comes down after his feet.
		soft: 40,
		// The steepest slope he walks up: its rise over a metre.
		steep: exactTan((46 * Math.PI) / 180),
		// The highest step he takes without a climb.
		step: 0.45,
		// The deepest water he stands in.
		wade: 0.85
	},
	hook: {
		// An arm and a blade, at which he stops before an enemy.
		arm: 2.3,
		// Metres a second squared until he stands.
		brakes: 100,
		// Hands-free momentum after the vault off a ring.
		coast: 0.48,
		// Before him, where a light enemy stands again.
		front: 1.8,
		// Metres a second squared until he is as fast as he gets.
		grows: 120,
		// His speed as he stands again.
		last: 3,
		// The most speed he takes along off a ring.
		launch: 18,
		// Before a ring, from where a jump lets go early.
		lets: 8,
		// What each metre of a rope longer than the short one adds to his speed.
		metre: 0.4,
		// Until the hook bites.
		out: 0.045,
		// That the rope waits for a friend to finish his blow.
		patience: 1.5,
		short: 40,
		// From him, where a friend stands again.
		side: 1.2,
		speed: 28,
		speedMost: 64,
		// How much higher than a jump the vault goes.
		vault: 1.15
	},
	// What the place that was struck gives at once, while the rest of the picture stands: along the blow and round.
	jab: {
		belly: {chest: -0.14, chestNod: -0.16, chestTurn: 0.3, down: 0.01, head: -0.14, headTurn: -0.12, hips: -0.1},
		// All of it.
		gives: 1,
		head: {chest: 0.24, chestNod: 0.24, chestTurn: 0.3, down: 0.01, head: 0.4, headTurn: 0.4, hips: 0.05},
		leg: {chest: -0.1, chestNod: -0.12, chestTurn: 0.08, down: 0.05, head: -0.14, headTurn: -0.12, hips: -0.1},
		// How far the whole body goes.
		place: {ahead: 0.06, aside: 0.05},
		top: {chest: 0.24, chestNod: 0.24, chestTurn: 0.3, down: 0.01, head: -0.14, headTurn: -0.12, hips: 0.05}
	},
	jump: {
		// After an edge, in which he can still jump.
		coyote: 0.09,
		// What a rise under his feet adds to his speed up, a metre, and at most.
		crest: 0.16,
		crestMost: 0.85,
		// The share of gravity at the top while the thumb is held.
		hangs: 0.58,
		// His speed on at least.
		least: 4.4,
		// The most it turns him.
		redirect: (25 * Math.PI) / 180,
		// His speed up: a metre high, 0.63 s long.
		rise: 6.3,
		// What gravity grows to on the way up once the thumb is lifted.
		shortens: 1.85
	},
	// How his trunk leans by what pulls at it.
	lean: {
		// Speeding up, and in a turn.
		ahead: 0.36,
		aside: 0.46,
		brakes: 0.1,
		// How little it swings, and how soon it answers.
		damps: 17,
		// Up a slope, and back down one.
		slope: 0.26,
		stiff: 150
	},
	// How his weight answers: metres a second squared, and seconds late.
	move: {
		// Turned round while he is on his way.
		against: 60,
		// In the air, and at the top of a jump held long.
		air: 26,
		apex: 32,
		// At the end of a move.
		brakes: 9,
		// After its step.
		ends: 30,
		endsLate: 0.05,
		// How much all of this changes in a second, free and in a move.
		jolt: 6000,
		joltActing: 2600,
		late: 0.018,
		// In the step of a move.
		lunges: 90,
		lungesLate: 0.016,
		pull: 90,
		// While its legs run by themselves in a move.
		roams: 60,
		// Turned round with hardly any balance left.
		tired: 60,
		// While a blow is loaded.
		winds: 22
	},
	// What a thumb asks for too early or too late: milliseconds, those of `late`, `parries`, `throws` and `wards` seconds.
	press: {
		// From one cut to the next in a row of three.
		chain: 520,
		// That a press is kept: into a cut, longer to defend, any, and to jump just before the ground.
		cut: 180,
		defends: 60,
		keeps: 150,
		landing: 100,
		// What he pays for a cut that met nothing, for a dash when nobody struck, and for a loaded blow.
		lateCut: 0.1,
		lateDash: 0.15,
		lateHeavy: 0.3,
		// Until he can parry again.
		parries: 0.145,
		// After a cut, in which a dash slips.
		slips: 150,
		// In which a parry throws a blow back, and in which it bears one.
		throws: 0.3,
		wards: 3
	},
	run: {
		// From the nearest enemy, from where on he runs freely.
		alone: 4.5,
		// Locked on somebody, sideways and back, and how far off the way to him each begins.
		aside: 3.9,
		asideFrom: 0.8,
		back: 3.2,
		backFrom: 1.9,
		// At the least of the thumb's way, and what half of it adds.
		creep: 0.5,
		creepMore: 2.4,
		// What a while of running adds.
		long: 1.8,
		// Seconds of running from which that while begins to count, and until it counts in full.
		longFrom: 0.3,
		longTo: 0.7,
		// At half of the thumb's way, and what all of it would add.
		pace: 1.7,
		paceMore: 6.2,
		// That a lifted thumb does not end a sprint.
		regrips: 0.24,
		// Out of a sprint, and into it.
		slows: 0.18,
		speeds: 0.32,
		sprint: 8.9,
		// While he loads.
		winds: 1.5
	},
	// What the ground takes of his grip.
	soil: {
		// What dry stone adds as he starts, and how late he answers there.
		dry: 0.22,
		dryLate: 0.014,
		marsh: 0.08,
		// Wet stone.
		slick: 0.15,
		snow: 0.13
	},
	stagger: {
		// Of an enemy, against one friend. What blows took of it counts up in `posture`; once all of it is gone it falls on a
		// knee.
		balance: 80,
		// His own.
		balanceOwn: 100,
		// The share a blow still counts on one who bears it.
		borne: 0.2,
		// Without a blow, until the balance fills up again.
		calm: 4,
		// What a cut at a drawn arm takes of it.
		cut: 14,
		// The least life one loses who is down on its knee.
		kneels: 27,
		// Of an enemy, against one friend.
		life: 68,
		// Held so long, a light blow hurts him but does not throw him out of loading.
		loads: 0.45,
		// What a parry takes of the balance.
		parry: 40,
		// What fills up in a second: the share of an enemy's, and so much of his own.
		recovers: 0.08,
		// The strength of a blow that throws him off his feet.
		throws: 5.2
	},
	// How far the thumb has to be out.
	stick: {
		// Until he moves at all.
		creeps: 0.06,
		// Until it is held anywhere.
		dead: 0.05,
		// Until it says which way he means to go.
		goes: 0.3,
		// Until it turns him.
		looks: 0.1,
		// All of its way, and beyond it, where he sprints.
		runs: 0.93,
		sprints: 1.1,
		// Half of its way: he walks up to there.
		walks: 0.5
	},
	// How long the picture stands for him when something meets.
	stop: {
		// A blow borne.
		bears: 0.05,
		crit: 0.12,
		// The last moments, in which it ends.
		ends: 0.016,
		// Thrown off his feet by a door.
		hurled: 0.04,
		// His blade on what does not give.
		knocks: 0.045,
		// A blow he throws back.
		parries: 0.1,
		// His door on a wall.
		rebounds: 0.065,
		// How slowly it goes on meanwhile.
		share: 0.02,
		// His blade turned aside.
		turned: 0.06,
		// A great blow of his on a wall.
		walls: 0.07
	},
	// What a blow that throws him about does to each part of him, by its strength.
	thrust: {
		blade: 0.8,
		bladeTurn: 1.6,
		chest: 4,
		chestNod: 4.2,
		chestTurn: 3.6,
		// All of it.
		gives: 1,
		head: 3.4,
		headNod: 3.6,
		headTurn: 4,
		hips: 1.3,
		hipsTurn: 1.6,
		// How far his body goes along, and how far down.
		place: 0.6,
		// How far he reels once his balance is gone.
		reels: 2.6,
		sinks: 0.22,
		// More of it when he is thrown.
		throws: 1.1
	},
	// A second.
	turn: {
		// In a move at most.
		acting: 17,
		// While he loads.
		loading: 7.5,
		most: 17,
		// On the spot, in steps.
		pivot: 5,
		// A second more, and in a slow move.
		push: 420,
		pushSlow: 170,
		// In a slow move, or a loaded blow on its way.
		slow: 11,
		// How soon he answers.
		stiff: 26
	},
	water: {
		// How hard it holds a boot that comes down, and lifts one that goes up.
		brakes: 3,
		// The share of a jump that is left in it, and in the deepest.
		jumps: 0.95,
		jumpsLeast: 0.82,
		lifts: 8,
		// How much higher his feet go.
		steps: 0.35,
		// How much longer his steps are, and in the deepest.
		stride: 0.12,
		strideMost: 0.26
	},
	// A thumb that goes round and round: turns a second, but for `from`, `to` and `rests`.
	whirl: {
		// Where he begins to brake, and where he only turns on the spot.
		brakes: 0.5,
		// How far round it has gone, until it counts and until it counts in full.
		from: 3.3,
		// Seconds without a turn that end it.
		rests: 0.075,
		// Where his feet begin to stay, and where they stand.
		roots: 1.25,
		stands: 1.55,
		to: 4.2,
		turns: 0.8
	}
}

export type Handling = typeof USUAL

// The usual one but for what is its own: a new record for each kind, never shared.
export function handlingOf(own: Partial<{readonly [Group in keyof Handling]: Partial<Handling[Group]>}> = {}) {
	return {
		aim: {...USUAL.aim, ...own.aim},
		bends: {...USUAL.bends, ...own.bends},
		climb: {...USUAL.climb, ...own.climb},
		dash: {...USUAL.dash, ...own.dash},
		fall: {...USUAL.fall, ...own.fall},
		ground: {...USUAL.ground, ...own.ground},
		hook: {...USUAL.hook, ...own.hook},
		jab: {...USUAL.jab, ...own.jab},
		jump: {...USUAL.jump, ...own.jump},
		lean: {...USUAL.lean, ...own.lean},
		move: {...USUAL.move, ...own.move},
		press: {...USUAL.press, ...own.press},
		run: {...USUAL.run, ...own.run},
		soil: {...USUAL.soil, ...own.soil},
		stagger: {...USUAL.stagger, ...own.stagger},
		stick: {...USUAL.stick, ...own.stick},
		stop: {...USUAL.stop, ...own.stop},
		thrust: {...USUAL.thrust, ...own.thrust},
		turn: {...USUAL.turn, ...own.turn},
		water: {...USUAL.water, ...own.water},
		whirl: {...USUAL.whirl, ...own.whirl}
	} satisfies Handling
}
