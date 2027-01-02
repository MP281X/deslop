// How a body feels in the hand: every value of it, in metres, seconds and radians unless it says otherwise. Each kind has
// a record of its own, read at the moment it is used, so that a changed value counts from the next step on. What he does
// has a group of its name; what a blow does to who is struck is in the four that begin with `hit`, and in `stagger`.
// What the thumb has to do for it and how the camera follows is in `hands/feel.ts`.

import {exactTan} from './exact.ts'
import type {Curve} from './gait.ts'

const USUAL = {
	// How a blow finds whom it is meant for.
	aim: {
		// Round the way of his thumb, in which somebody is meant who is not locked on.
		cone: (60 * Math.PI) / 180,
		// How far an enemy may turn while it winds up.
		helps: (12 * Math.PI) / 180,
		// Seconds for which whoever comes at him is met where he will be.
		leads: 0.12,
		// How near somebody has to be to be meant.
		near: 3,
		// Locked on somebody.
		reach: 5.5,
		// How far he may turn to whom he is locked on.
		turns: (45 * Math.PI) / 180
	},
	climb: {
		// A lip that a jump just misses: how far above his feet, how far they come over it, his speed up at most, and on at
		// least.
		catch: 0.48,
		// The most speed up at which it does.
		catchBelow: 1.6,
		catchClears: 0.14,
		catchRise: 5.35,
		catchSpeed: 3.2,
		// How far his feet come over a ledge.
		clears: 0.06,
		// The highest ledge taken at a run.
		highest: 1.27,
		// The share of his speed he keeps over a low one, and over the highest.
		keeps: 0.92,
		keepsLeast: 0.72,
		// The least speed he takes one at.
		least: 2.5,
		// How high a low one is.
		low: 0.65,
		// The least speed he comes up with.
		vault: 3.4
	},
	// The light cuts, one to three. Metres and seconds, but milliseconds for `chain` and `keeps`.
	cut: {
		// From one to the next in a row of three.
		chain: 520,
		// So far above the ground it is the one straight down.
		falls: 0.6,
		// The step it takes with nobody there.
		free: 0.6,
		// That a press is kept until the next.
		keeps: 180,
		// What he pays for one that met nothing.
		late: 0.1,
		// The step it takes to somebody: at least, up to so far from him, and at most.
		least: 0.25,
		meets: 1.45,
		most: 1.1,
		// What the first one may skip of its start by how long the thumb was down.
		skips: 0.036,
		// Turned further away than that he turns before it begins, at most so long.
		waits: 0.12,
		waitsFrom: 0.9
	},
	dash: {
		// At its end, held on: the speed it hands over to his legs, and what he slides on with otherwise.
		carries: 9.6,
		carriesStill: 3.4,
		// Before a blow bites, from when on one gets out of it.
		early: 0.45,
		// What he pays for one when nobody struck, and how near an enemy has to be for that.
		late: 0.15,
		lateNear: 6,
		// How far his trunk leans into it.
		leans: 0.5,
		// In which a blow through the place he dashed from was meant for him: longer, and he only walked away in time.
		meant: 0.3,
		// From the start of one to the next. Two blows, whoever strikes them, are at least a second apart: no pair needs a
		// dash given back.
		pause: 0.9,
		// How near an enemy that strikes has to be for one to be in time.
		reach: 5,
		// Milliseconds after a cut in which one slips past.
		slips: 150,
		// In which it goes through everything.
		through: 0.2,
		// The speed down past which it no longer catches him.
		tooFast: 9,
		// The share of it that deep water takes.
		wade: 0.32
	},
	fall: {
		// The share of the harm when his blade goes into the ground first.
		bladeHurts: 0.35,
		// How far his hips give at a landing, by its speed and at most, and how they come back up.
		dips: 0.2,
		dipsDamps: 19,
		dipsMost: 2.4,
		dipsStiff: 260,
		// How much stronger gravity is on the way down, and the speed down at which all of it is there.
		falls: 1.6,
		fallsFrom: 2.2,
		// The speed from which gravity grows.
		from: 13,
		// Metres a second squared.
		gravity: 20,
		// The speed that makes a hard landing.
		hard: 11.6,
		// The speed from which a fall costs life, and how much more costs all of it.
		hurts: 24.6,
		// The share of his speed a hard landing leaves.
		keeps: 0.25,
		kills: 34,
		// Seconds he falls over nothing until he is brought back.
		lost: 0.69,
		// How much gravity grows.
		more: 90,
		// The cut out of the air: straight down that fast, the share of his speed it leaves him, the speed up at which it was
		// held before, and how soon that is reached.
		plunge: 15,
		plungeKeeps: 0.2,
		poise: 1.2,
		poises: 30,
		// With a dash asked for just before: the share of the harm at least, and the share of his speed.
		rollHurts: 0.45,
		rolls: 0.85,
		// How much harder he may land on sand and earth.
		soft: 1.5,
		// The speed at which gravity has grown.
		to: 18
	},
	// How he walks and runs: seven values each, by speed, at 0.4, 1.2, 2.2, 3.2, 4.5, 6.6 and 8.9 metres a second.
	gait: {
		// How far ahead a foot lands, as a share of the way of a step.
		ahead: [0.42, 0.4, 0.38, 0.35, 0.31, 0.3, 0.3] satisfies Curve,
		// How far the hips go up and down.
		bob: [0.006, 0.014, 0, -0.018, -0.028, -0.03, -0.03] satisfies Curve,
		// Degrees the chest turns against the hips.
		chest: [2, 6, 10, 15, 18, 17, 18] satisfies Curve,
		// The share of a stride that a foot stands.
		duty: [0.64, 0.58, 0.46, 0.36, 0.29, 0.24, 0.19] satisfies Curve,
		// How soon arms and trunk come to rest after his feet.
		ends: 13,
		// How high the hips are, and the degrees they turn.
		high: [-0.05, -0.045, -0.05, -0.05, -0.05, -0.09, -0.1] satisfies Curve,
		hips: [3, 6, 8, 11, 13, 14, 15] satisfies Curve,
		// How high a foot goes, and the degrees at which it rolls off.
		lift: [0.05, 0.08, 0.14, 0.21, 0.28, 0.34, 0.38] satisfies Curve,
		off: [22, 36, 42, 48, 52, 56, 58] satisfies Curve,
		// Seconds a stride.
		stride: [0.95, 0.78, 0.64, 0.58, 0.53, 0.47, 0.44] satisfies Curve,
		// The degrees at which a foot meets the ground, and those at which it trails.
		strike: [-8, -15, -10, -4, 0, 4, 4] satisfies Curve,
		trail: [22, 32, 40, 45, 50, 53, 56] satisfies Curve
	},
	ground: {
		// How soon his body answers the ground, and how soon it catches up with a climb.
		answers: 15,
		catches: 32,
		// How far down he lets a foot hang over before he falls.
		drop: 0.5,
		// How fast his body follows it up and down: metres a second standing, and more for each of his speed.
		follows: 0.4,
		followsRun: 1.3,
		// How hard he is drawn to the mean height of the ground round him.
		settles: 7,
		// How fast his body comes down after his feet.
		soft: 40,
		// The steepest slope he walks up: its rise over a metre.
		steep: exactTan((46 * Math.PI) / 180),
		// The highest step he takes without a climb.
		step: 0.45,
		// The deepest water he stands in.
		wade: 0.85
	},
	// What the place that was struck gives at once, while the rest of the picture stands: along the blow and round.
	hitJolt: {
		belly: {chest: -0.14, chestNod: -0.16, chestTurn: 0.3, down: 0.01, head: -0.14, headTurn: -0.12, hips: -0.1},
		// All of it.
		gives: 1,
		head: {chest: 0.24, chestNod: 0.24, chestTurn: 0.3, down: 0.01, head: 0.4, headTurn: 0.4, hips: 0.05},
		// Seconds it takes.
		lasts: 0.02,
		leg: {chest: -0.1, chestNod: -0.12, chestTurn: 0.08, down: 0.05, head: -0.14, headTurn: -0.12, hips: -0.1},
		// How far the whole body goes.
		place: {ahead: 0.06, aside: 0.05},
		top: {chest: 0.24, chestNod: 0.24, chestTurn: 0.3, down: 0.01, head: -0.14, headTurn: -0.12, hips: 0.05}
	},
	// How long the picture stands for him when something meets.
	hitPause: {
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
	// The pose a blow bends him into, by its strength: from the back or the front, from a side, driven down or lifting.
	hitPose: {
		blade: {lifted: 0.55, sinks: 0.35, turn: 0.7},
		chest: {aside: 0.42, back: 0.38, driven: 0.55, level: 0.7, lifted: 1.25, on: 0.3, turn: 0.62},
		hands: {aside: 0.1, lifted: 0.16, sinks: 0.1},
		head: {driven: 0.35, lifted: 0.45, turn: 0.3},
		hips: {aside: 0.16, back: 0.1, on: 0.12, turn: 0.28},
		// How much more of it a light blow brings.
		hurt: 1,
		place: {ahead: 0.1, aside: 0.09, driven: 0.13, sinks: 0.03}
	},
	// What a blow that throws him about does to each part of him, by its strength.
	hitPush: {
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
		// Metres a second that are left of his own speed, or out of a dash he would slide on for twenty metres.
		keeps: 5,
		// How far his body goes along, and how far down.
		place: 0.6,
		// How far he reels once his balance is gone.
		reels: 2.6,
		sinks: 0.22,
		// More of it when he is thrown.
		throws: 1.1
	},
	hook: {
		// How soon his turning answers.
		answers: 26,
		// Metres a second squared until he stands.
		brakes: 100,
		// How little his trunk swings on the rope, and `stiff` how soon it lies along it.
		damps: 22,
		// Before him, where a light enemy stands again.
		front: 1.8,
		// Metres a second squared until he is as fast as he gets.
		grows: 120,
		// His speed as he stands again.
		last: 3,
		// Until the hook bites.
		out: 0.045,
		// That the rope waits for a friend to finish his blow.
		patience: 1.5,
		// From him, where a friend stands again.
		side: 1.2,
		// How fast somebody comes on it.
		speed: 28,
		stiff: 230,
		// How fast he turns along the rope.
		turns: 13
	},
	jump: {
		// After an edge, in which he can still jump.
		coyote: 0.09,
		// What a rise under his feet adds to his speed up, a metre, and at most.
		crest: 0.16,
		crestMost: 0.85,
		// A jump right on landing, asked for once and not hammered, with nobody near: the speed it adds to what he lands
		// with, up to which, and seconds after landing in which it still counts.
		flows: {gains: 2.2, most: 11.4, within: 0.1},
		// The share of gravity at the top while the thumb is held.
		hangs: 0.58,
		// The speed up or down where that begins, and where it is full.
		hangsFrom: 1.8,
		hangsTo: 0.2,
		// Off a wall in the air: his speed away from it and up, and how much another wall has to look another way.
		kicks: 6.8,
		// The least he has to be above the ground for it.
		kicksFrom: 0.35,
		// How much less up each more of them gives until he stands again.
		kicksLess: 1.1,
		kicksOther: 0.4,
		kicksUp: 6.4,
		// His speed on at least.
		least: 4.4,
		// The most speed he takes along, out of a dash or from one jump into the next.
		most: 13,
		// The most it turns him.
		redirect: (25 * Math.PI) / 180,
		// His speed up: a metre high, 0.63 s long.
		rise: 6.3,
		// What gravity grows to on the way up once the thumb is lifted.
		shortens: 1.85,
		// The speed up below which it no longer does.
		shortensTo: 0.8
	},
	// How his trunk leans by what pulls at it.
	lean: {
		// Speeding up, and in a turn.
		ahead: 0.36,
		aside: 0.46,
		brakes: 0.1,
		// How little it swings, and how soon it answers.
		damps: 17,
		// How soon he feels that he speeds up or brakes.
		feels: 17,
		// Thrown out of balance: how hard his trunk is held, and how little it swings.
		reels: 34,
		reelsDamps: 4.6,
		// Degrees he leans as he runs, by speed as in `gait`. A blade on the shoulder: he stands taller, and leans in by more
		// as he walks.
		runs: [9, 14, 17, 19, 20, 30, 34] satisfies Curve,
		// Up a slope, and back down one.
		slope: 0.26,
		stiff: 150
	},
	// The loaded blow, from the press to its step.
	load: {
		// Held so long, a light blow hurts him but does not throw him out of it.
		bears: 0.45,
		// How much faster its start goes on once it is let go of early.
		catches: 3,
		// Seconds held until it is full.
		full: 0.9,
		// What he pays for one that met nothing.
		late: 0.3,
		// Held so long, it goes by itself.
		longest: 3,
		// Between two bodies, at which the outer half of his blade meets, and the furthest it carries him, on and back.
		meets: 1.75,
		most: 1.8,
		mostBack: 0.5,
		// The thumb held so far off somebody, it is not meant for him.
		off: 1.2,
		// How his legs pull while he loads.
		pull: 22,
		// How near one is whom it is meant for.
		reach: 6,
		// How fast he walks while he loads.
		runs: 1.5,
		// How much longer its first step gets, fully loaded.
		steps: 0.12,
		// Let go of at once, what it skips of its start: that share of how long the thumb was down, and at most.
		taps: 0.4,
		tapsMost: 0.16,
		// How fast he turns while he loads.
		turns: 7.5
	},
	// How his weight answers: metres a second squared, and seconds late. What brakes him at the end of a move is in `stop`; out
	// of a run it is `pull`, as it is into one.
	move: {
		// Turned round while he is on his way, and from which angle on, as its cosine.
		against: 60,
		againstFrom: 0.7,
		// In the air, and at the top of a jump held long.
		air: 26,
		apex: 32,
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
		// Faster than he runs: how soon that goes on the ground, and in the air.
		sheds: 15,
		shedsAir: 2.5,
		// The same while he walks or keeps his front to an enemy.
		shedsSlow: 60,
		// Turned round with hardly any balance left.
		tired: 60
	},
	// A flick up, against a blow. Seconds and metres.
	parry: {
		// Until he can parry again.
		again: 0.145,
		// That a blow already met can still be parried.
		past: 0.08,
		// The furthest it looks for a blow.
		reach: 4.4,
		// In which it throws a blow back, and in which it bears one.
		throws: 0.22,
		wards: 3
	},
	// What a thumb asks for too early: milliseconds that a press is kept. For a cut they are in `cut`.
	press: {
		// Longer to defend, any, and to jump just before the ground.
		defends: 60,
		keeps: 150,
		landing: 100
	},
	// The rope he swings on. Metres, seconds, metres a second.
	rope: {
		// What the air takes of his speed: a share of it a second for each metre a second.
		air: 0.011,
		// How strong his arm is on it: what it adds to half the square of his speed in a second, at most.
		arm: 120,
		// How hard the rope may pull, and while it snaps taut.
		bears: 240,
		bites: 90,
		// So fast across where the stick points he would only go round the hold.
		circles: 6,
		// How high his boots pass over the ground.
		clears: 1,
		// Hanging slower than that he climbs it, so fast.
		climbs: 5,
		climbsBelow: 4.5,
		// How fast the hook flies.
		fliesAt: 190,
		// How long what he brings off a rope still counts once he stands, and the most he jumps on with.
		fresh: 0.9,
		freshMost: 19,
		// How soon his arm hauls as fast as it can: metres a second squared.
		hauls: 60,
		// Off the ground as it bites.
		hops: 7.4,
		// It snaps taut for so long.
		jolts: 0.03,
		// What a jump off it adds, and the least speed up it gives.
		jumps: 3.4,
		jumpsLeast: 7.4,
		// What his legs give along the swing, and round somebody, and the speed past which they give nothing.
		kicks: 5,
		kicksBelow: 15,
		kicksRound: 12,
		// How fast he leans round into a turn, in radians a second: high on the swing and under the hold.
		leans: {eases: 4, high: 0.5, low: 1.5},
		// The least time it holds him.
		least: 0.2,
		// Nobody on it or off it is seen faster.
		most: 40,
		// Until the hook flies.
		out: 0.035,
		// Seconds ahead of him he looks at the ground.
		sees: 0.4,
		// How soon he runs out what it gave him, on the ground.
		sheds: 5,
		// The shortest rope, and round somebody.
		short: 3,
		shortRound: 3.4,
		// Seconds of skidding over the ground until he stands.
		skids: 0.35,
		// His speed round somebody at least.
		slings: 12,
		// Metres of it that are out at most before it slips through his hand.
		slips: 1.4,
		// How hard he still steers once it let him go.
		steers: 13,
		// The share of what would draw him aside that he leans out against.
		straight: 0.7,
		// How fast he hauls it in until he clears the ground; `winds` after that.
		takes: 11,
		// Up over an edge: metres over it, where behind it and how far above it he may stand, how far under it and beside it at
		// most. Faster than `vaults` he goes over it in one.
		tops: {behind: [0.9, 1.4, 0.5, 0.25], fast: 6, high: 5.9, over: 1.05, steps: [0, 1.2], vaults: 7, wide: 4.6},
		// Drawn along by what lies no higher than `under` over the floor, or than that share of the rope, and where he stands
		// by what is nearer than `short` or steeper over him: how strong, how short it gets, how fast, how he leaves the
		// ground, how near it lets him go, and after how long also if he comes no nearer.
		tows: {arm: 300, ends: 1, fast: 22, flat: 0.3, hops: 4, near: 3.2, short: 9, steep: 1.05, turns: 0.6, under: 3.4},
		// The share of the speed a wall takes that his boots turn up it.
		treads: 0.5,
		// At most so much more of his speed is turned in one step, along the ground or along the swing.
		turns: 1.25,
		winds: 1.6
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
		// How many seconds of it he forgets in one.
		longFades: 5,
		// Seconds of running from which that while begins to count, and until it counts in full.
		longFrom: 0.3,
		// The most that count.
		longMost: 1.5,
		longTo: 0.7,
		// At half of the thumb's way, and what all of it would add.
		pace: 1.7,
		paceMore: 6.2,
		// That a lifted thumb does not end a sprint.
		regrips: 0.24,
		// Out of a sprint, and into it.
		slows: 0.18,
		speeds: 0.32,
		sprint: 8.9
	},
	// What the ground takes of his grip.
	soil: {
		// What dry stone adds as he starts, and how late he answers there.
		dry: 0.22,
		dryLate: 0.014,
		// How soon ground, slope and water stop counting in a fight, and count again after it.
		fades: 20,
		marsh: 0.08,
		returns: 6,
		// Wet stone.
		slick: 0.15,
		snow: 0.13
	},
	stagger: {
		// Of an enemy, against one friend. What blows took of it counts up in `posture`; once all of it is gone it falls on a
		// knee, and a hero off his feet.
		balance: 80,
		// The share a blow still counts on one who bears it.
		borne: 0.2,
		// Without a blow, until the balance fills up again.
		calm: 4,
		// After one it bore, and after any for a hero.
		calmBorne: 1,
		// What a cut at a drawn arm takes of it.
		cut: 14,
		// Without a blow, until those that threw it no longer count together.
		flinches: 1.7,
		// Dead, he is thrown by a blow of that strength: metres a second along it and up.
		flings: {far: 3.4, from: 3.4, to: 6, up: 3.6},
		// How long it stands through light blows once it had enough of them.
		hardens: 0.5,
		// The least life one loses who is down on its knee.
		kneels: 27,
		// Of an enemy, against one friend.
		life: 68,
		// What a parry takes of the balance.
		parry: 40,
		// Between two light cuts, for them to count as a row.
		quick: 0.8,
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
	// How he comes to stand at the end of a move: metres a second squared, but for `endsLate` seconds and the share `tired`.
	stop: {
		// At the very end.
		brakes: 9,
		// After its step.
		ends: 30,
		endsLate: 0.05,
		// On his knee.
		kneels: 14,
		// What is left of a move's own brakes with hardly any balance left.
		tired: 0.5
	},
	// What a thumb that lands stirs at once, before it asks for anything.
	touch: {
		// The share of it in a move.
		acting: 0.5,
		// Radians a second of the blade and the head, metres a second of the hand.
		blade: 1.75,
		hand: 0.3,
		head: 0.5
	},
	// How fast he turns: radians a second.
	turn: {
		// How soon his turning answers, by `stiff`, and how far ahead of the end it slows down.
		answers: 2.4,
		eases: 0.55,
		// How soon his head looks where it matters, and how little it swings.
		head: 190,
		headDamps: 25,
		// How soon his hips turn to where he goes, and in a dash.
		hips: 17,
		hipsDash: 38,
		// How much where the stick points counts against where he is going.
		leads: 2.2,
		// How soon hips and chest turn ahead of him.
		looks: 11,
		most: 17,
		// On the spot, in steps.
		pivot: 5,
		// A second more, and in a slow move.
		push: 420,
		pushSlow: 170,
		// In a slow move, or a loaded blow on its way.
		slow: 11,
		// How soon he answers.
		stiff: 26,
		// The least a foot on the ground lets him turn on his way.
		swings: 12
	},
	water: {
		// How hard it holds a boot that comes down, and lifts one that goes up.
		brakes: 3,
		// Metres: from where on it counts for his steps, and where in full.
		from: 0.04,
		full: 0.65,
		// The share of a jump that is left in it, and in the deepest.
		jumps: 0.95,
		// Metres: from where on it holds him back in a jump, and where in full.
		jumpsFrom: 0.25,
		jumpsFull: 0.7,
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
		// How soon his feet stay, how soon they are free again, and once the thumb is off.
		frees: 25,
		freesOff: 12,
		// How far round it has gone, until it counts and until it counts in full.
		from: 3.3,
		plants: 10,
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

// The usual one but for what is its own: a new record for each kind. What lies deeper, a curve or a pose, is
// the same one for all until a kind replaces it.
export function handlingOf(own: Partial<{readonly [Group in keyof Handling]: Partial<Handling[Group]>}> = {}) {
	return {
		aim: {...USUAL.aim, ...own.aim},
		climb: {...USUAL.climb, ...own.climb},
		cut: {...USUAL.cut, ...own.cut},
		dash: {...USUAL.dash, ...own.dash},
		fall: {...USUAL.fall, ...own.fall},
		gait: {...USUAL.gait, ...own.gait},
		ground: {...USUAL.ground, ...own.ground},
		hitJolt: {...USUAL.hitJolt, ...own.hitJolt},
		hitPause: {...USUAL.hitPause, ...own.hitPause},
		hitPose: {...USUAL.hitPose, ...own.hitPose},
		hitPush: {...USUAL.hitPush, ...own.hitPush},
		hook: {...USUAL.hook, ...own.hook},
		jump: {...USUAL.jump, ...own.jump},
		lean: {...USUAL.lean, ...own.lean},
		load: {...USUAL.load, ...own.load},
		move: {...USUAL.move, ...own.move},
		parry: {...USUAL.parry, ...own.parry},
		press: {...USUAL.press, ...own.press},
		rope: {...USUAL.rope, ...own.rope},
		run: {...USUAL.run, ...own.run},
		soil: {...USUAL.soil, ...own.soil},
		stagger: {...USUAL.stagger, ...own.stagger},
		stick: {...USUAL.stick, ...own.stick},
		stop: {...USUAL.stop, ...own.stop},
		touch: {...USUAL.touch, ...own.touch},
		turn: {...USUAL.turn, ...own.turn},
		water: {...USUAL.water, ...own.water},
		whirl: {...USUAL.whirl, ...own.whirl}
	} satisfies Handling
}
