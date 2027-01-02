// How the controls and the camera feel: every threshold, delay and spring of them, in one place. Each is read where it is
// used and nowhere copied, so that Dev can change one while somebody plays.
export const feel = {
	// Metres, seconds and degrees; a rate is how much of the way is made up for each second.
	camera: {
		// Metres he is led by when he moves: a share of his speed, at most this far.
		ahead: {most: 0.38, rate: 4.2, share: 0.045},
		// Behind him with nothing in the way, and how near a wall may push the eye.
		// Between walls that leave less, or under a roof, it may come this near, and at a wall right behind him nearer still.
		// There it is metres higher and looks degrees further down.
		arm: {least: 0.25, length: 5.5, over: 1, shortest: 2.45, tight: 1.25, tilt: 32},
		// How much of the springs reduced motion leaves.
		calm: 0.2,
		// The eye comes in at once and goes out again only after a while in the clear: metres a second at most, and from
		// behind something that hides him.
		clear: {hidden: 480, in: 12, most: 7, out: 2.7, wait: 0.3},
		// He lands: how hard a fall pushes the eye down, and how far it goes.
		dip: {drag: 22, hardest: 3.6, high: 0.08, low: -0.22, share: 0.34, softest: 0.45, spring: 160},
		// How fast a fall gets faster, as far as the eye looks ahead.
		falls: 24,
		// Seconds ahead of him it makes room.
		foresees: 0.45,
		// Standing, and how much wider it gets when he runs, dashes and flies.
		fov: {dash: 5, flies: 9, in: 11, out: 6.5, rest: 56, runs: 3.5},
		// Above his feet, and how fast that follows him up and down.
		// A climb is looked up ahead of: seconds of it.
		height: {above: 1.28, climbs: 0.22, most: 0.55, rate: 14},
		// Metres the ground may lift the lens before that comes nearer instead, from how many over it it slows down, and how
		// fast it sinks back.
		lens: {high: 2.2, sinks: 3, soft: 0.8},
		// The first picture stands nearer to him and beside his shoulder until he has walked away from the start.
		// Its pitch is in radians.
		opening: {aside: 0.235, closer: 1.56, from: 0.4, pitch: -0.027, to: 5.5},
		// `keeps` is the share of the picture under its middle he does not sink below. If he would, it looks `after` him so
		// fast, and `most` so far down.
		pitch: {after: 18, down: 40, keeps: 0.36, most: 62, rest: 11, up: -14},
		// Metres it falls back when he runs and flies.
		pull: {flies: 0.55, rate: 5, runs: 0.35},
		// How fast all of that wears off once he is locked on.
		rests: 7,
		// Metres from his head to a roof that is near, and how fast the eye gets used to a tight place, to a wall it would be
		// in, and to the open.
		roof: {in: 3, out: 1.2, room: 2.8, wall: 12},
		// On a rope: degrees it nods with him up and down, how fast it is back after what he passed, metres it falls back,
		// the speeds between which it opens, and how it steps aside from what is narrower than so many metres.
		rope: {
			from: 9,
			nods: 9,
			out: 9,
			// Metres the arm goes up over a slope behind him, how far it clears it, and how fast it comes and goes.
			over: {clears: 0.8, down: 4, least: 0.9, most: 3, up: 16},
			pull: 1.3,
			rate: 5,
			slips: {before: 5, behind: 2.5, beside: 0.6, narrow: 3.4, rate: 8},
			to: 17
		},
		// Degrees it looks along a slope, and down in a fall between two speeds.
		slope: {down: 6.5, falls: {from: 9, most: 18, to: 16}, rate: 3.5, up: 5.5},
		// Speeds between which he counts as running.
		speed: {from: 4.8, to: 8.9},
		// Radians a point turns the view, and how much of that up and down.
		turn: {tilt: 0.6, way: 0.0072},
		// Seconds the camera leaves the view alone after a hand has turned it.
		yields: {free: 1.2, locked: 0.24}
	},
	// Points and milliseconds, for a thumb that cuts, dodges and jumps.
	fight: {
		// Until the arms begin to load.
		charge: 200,
		// Between up and the sides a flick has to be this much longer.
		doubt: {far: 26, wide: 0.42},
		// What a stroke needs to be a flick, from landing and out of a rest: points away, those if it runs over the edge of the
		// glass, and points a millisecond. From landing a gentle one counts as well, for nothing else moves down here.
		flick: {fresh: {far: 10, fast: 0.5, over: 4}, rested: {far: 17, fast: 0.7, over: 8}},
		// After which a press that is let go was no cut any more.
		heavy: 260,
		// After setting out in which a stroke may still turn out to be a flick, and the same once it is over.
		late: 260,
		open: 170,
		// Half of what counts as up, in radians.
		up: 0.95,
		// A thumb that goes this far without a flick only wanders.
		wander: 30
	},
	// Which part of the glass does what: points from its bottom and sides, and at most this share of it.
	glass: {left: {far: 200, share: 0.45}, low: {far: 340, share: 0.46}, right: {far: 200, share: 0.5}},
	hook: {
		// Metres that have to be free behind what draws him along.
		beyond: 7,
		// Metres ahead of him that it takes hold of a floor to draw him along.
		drawn: 18,
		// Metres behind what draws him along that must not be water: there he may come down.
		dry: [7, 12],
		// Where it feels for the face of something: radians aside and up, and round him when there is nothing before him.
		feelers: {aside: [0, -0.35, 0.35, -0.8, 0.8], round: [-1, 1, -1.25, 1.25], up: [0.2, 0.5, 0.85, 1.3, 1.47]},
		// A thumb that leaves the rope with a flick, as anywhere: points, in so many milliseconds.
		flick: {far: 24, within: 90},
		// Metres a second in the air from which the way he flies is the way he wants to go.
		flies: 4,
		// Where it looks for a floor: metres ahead, and radians aside.
		floor: {ahead: [0.5, 1, 1.5, 2.5, 4, 6, 9, 12, 15, 18, 21, 24], aside: [0, -0.3, 0.3, -0.75, 0.75]},
		// Milliseconds a touch is held to throw it from its button, and on a hold or an enemy.
		held: {button: 65, target: 180},
		// How much better another hold has to be.
		keep: 0.5,
		// Metres that a hold has to be off: the edge of a wall he stands at is one.
		least: 1.5,
		// Milliseconds from one look for a hold to the next.
		looks: 45,
		// Metres over his boots that something has to be high for the rope to take its side.
		over: 2,
		// The rope that suits his speed: metres standing, for each metre a second, and at most.
		rides: {each: 0.55, least: 9, most: 19},
		// Metres that a hold no higher than his shoulder has to be off, and any other that leads no further.
		short: 5,
		// What speaks against a hold, in radians: each of them aside, more so one that turns him, and out of his sight, off the slant of a good swing, the
		// share it is too long or short, each metre it lacks to swing under and to lie before him, a wall across his way, the floor, one too low to
		// swing on, one he cannot go on from, and each metre that lies from where it draws best. Past the most it is none.
		shy: {
			across: 0.8,
			aside: 0.9,
			floor: 0.25,
			long: 0.35,
			low: 1.7,
			metre: 0.07,
			most: 3,
			room: {each: 0.15, under: 5},
			short: {each: 0.12, under: 6},
			slant: 0.6,
			stops: 0.6,
			view: {each: 0.4, from: 0.6},
			wide: {each: 2.5, from: 0.7}
		},
		// Radians off straight up at which a swing begins best, and the places tried on each solid: shares of the rope ahead
		// and up.
		slant: 0.87,
		slants: [
			{ahead: 0.76, up: 0.64},
			{ahead: 0.5, up: 1},
			{ahead: 0.9, up: 0.25}
		],
		// Points a tap may move, and from its middle within which a sign is touched.
		slop: 10,
		// Metres over his boots from which a floor right before him is a step up.
		step: 0.8,
		touch: 64,
		// Ropes tried for one picture.
		tries: 30,
		// Milliseconds a press waits for the throw to become possible again.
		waits: 1200
	},
	lock: {
		// Metres within which he can lock on to a boss, and stays so: with his back to a rock at the edge of its ground he would
		// lose it from sight.
		boss: 32,
		// The share of the picture, from its middle to its side, that neither of them leaves, and how fast it looks round.
		both: {rate: 9, share: 0.7},
		// From how near a blow from outside the picture is told on its margin.
		danger: 7,
		// Radians off his look within which somebody can be locked to, wherever he is in the picture, with no room for the eye.
		faced: 0.7,
		// Somebody further off, or not after him, is let go once he was behind a wall for this many seconds.
		hidden: 0.5,
		// Metres within which who is after him keeps the lock behind a trunk, and gets it when the one before has fallen: so
		// many seconds later.
		near: 7,
		passes: 0.5,
		// Seconds until the view follows at full speed.
		ramp: 0.1,
		// Metres within which he can lock on to anybody else.
		range: 14,
		// How fast it does, and at most, in radians a second.
		rate: 13,
		// With less than the least metres behind him for a moment, or one of the two outside the picture, the view goes round
		// him by those of these degrees from where it is best, if that is enough better, and back once there are more
		// metres. It is a little shy of going far, and goes where it fits so many degrees to either side too.
		round: {
			after: 0.05,
			back: 4.6,
			beside: [-10, 0, 10],
			better: 0.08,
			least: 2.8,
			out: 16,
			rate: 9,
			shy: 0.05,
			turns: [0, -30, 30, -58, 58, -82, 82, -105, 105, -130, 130]
		},
		// The eye goes beside his shoulder, so that who he fights stands next to him in the picture: metres, on a narrow
		// glass, how fast, and how many degrees it looks back. It stays there for seconds after, to see him fall. With a wall
		// right behind him it goes so many times further round him.
		shoulder: {lasts: 1.6, narrow: 2.2, rate: 5, tight: 1.3, turns: 7, wide: 1.8},
		// Degrees he may stand off the line to who he fights before the view follows, and from which it does so fully.
		still: {from: 0.3, to: 3.5},
		// Somebody tall: degrees his life stroke stays off the edge of the picture, metres the eye goes back for each he is
		// taller, from which height on, and at most.
		tall: {back: 0.55, edge: 4, from: 2.6, most: 1.5},
		// Degrees it looks down on somebody close, and metres from there to where it no longer does. So many more on who goes
		// low. `keeps` is the share of the picture over its middle he does not leave, however close the eye is to the hero.
		tilt: {close: 12, far: 9, keeps: 0.38, low: 12, near: 1, rate: 6},
		// Points from an enemy's chest-to-head segment within which a tap locks on.
		touch: 64,
		turn: 4.4
	},
	mouse: {
		// Points of the view for each of the mouse, and past which a move is the system's own jump.
		turn: 0.5,
		warp: 200
	},
	pad: {
		// Do not let a resting controller take over from a keyboard or a thumb.
		dead: 0.28,
		// How far a trigger is pulled to count.
		pull: 0.35,
		// Points a millisecond.
		turn: 1.2
	},
	walk: {
		// Points: nothing until the first, walking until the second, running until the third.
		dead: 3,
		edge: 54,
		// Milliseconds and points within which a thumb that comes back goes on where it was.
		regrip: {lost: {far: 90, ms: 450}, runs: {far: 56, ms: 240}, walks: {far: 32, ms: 120}},
		// Points past which he runs, back to which he goes on running, and the reach used beside the glass edge.
		runs: {least: 66, long: 92, most: 84},
		// How far a key leans the stick when he walks.
		slow: 0.4,
		// Milliseconds he may stand between two keys and still run on.
		stands: 150,
		walk: 27
	}
}
