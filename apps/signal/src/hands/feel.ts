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
		arm: {least: 0.25, length: 5.5, shortest: 2.45, tight: 1.25, tilt: 32},
		// With less than the least metres of arm where it is asked, it leans to one of these degrees up and down, or turns by
		// as many round him, if that is enough better. Each radian counts as so much of the arm, and halfway there it may have
		// so many metres less. It goes there at so many radians a second at most.
		bend: {
			better: 0.06,
			least: 1.7,
			most: 5,
			passes: 0.6,
			rate: 10,
			shy: {pitch: 0.12, yaw: 0.35},
			tilts: [-14, 4, 11, 28, 45, 62, 78, 87],
			turns: [0, -30, 30, -60, 60]
		},
		// How much of the springs reduced motion leaves.
		calm: 0.2,
		// The eye comes in at once and goes out again only after a while in the clear: metres a second at most, out and in.
		clear: {in: 12, most: 7, near: 12, out: 2.7, wait: 0.3},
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
		// Under a roof: how tight it is from there on, metres a second the arm comes in and goes out, how near to him it does not
		// come for what lies ahead, how long it is, and how much longer in a fight. It looks so many seconds ahead, and as if
		// he stood so many metres to either side or the arm so many radians higher or lower, at so many of them a second.
		inside: {
			fights: 0.8,
			from: 0.2,
			in: 9,
			least: 0.8,
			length: 3,
			looks: [0.08, 0.16, 0.24, 0.34, 0.45],
			opens: 9,
			out: 6,
			sides: [-0.35, -0.15, 0.15, 0.35],
			steps: 4,
			swings: 3,
			tilts: [-0.3, -0.12, 0.12, 0.3]
		},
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
	// Which part of the glass does what: compact corner patch for attacks, lower corner for walk, the rest turns the view.
	glass: {fight: {high: 152, share: 0.32, tall: 0.3, wide: 140}, walk: {high: 216, share: 0.39, tall: 0.34, wide: 185}},
	hook: {
		// A thumb that leaves the rope with a flick, as anywhere: points, in so many milliseconds.
		flick: {far: 24, within: 90},
		// Milliseconds a touch is held to throw it from its button, and on a hold or an enemy.
		held: {button: 90, target: 180},
		// How many radians nearer to the middle another one has to be.
		keep: 0.12,
		// Metres over his boots from which a hold swings him clear of the ground; a lower one is drawn thin.
		lifts: 4,
		// Radians his look goes over his head: he stands in the lower half of the picture.
		over: 0.14,
		// Metres from which a hold shows, pale, before the rope reaches it.
		sees: 27,
		// What speaks against a hold, in radians beside the middle: that the rope does not reach it, and each metre more; that
		// it is nothing but ground; each metre it is too close or too low to swing on; and how little looking up at it counts.
		shy: {bare: 0.45, close: {each: 0.12, within: 5}, far: 0.5, low: {each: 0.13, under: 6}, metre: 0.04, over: 0.3},
		// Points a tap may move, and from its middle within which a sign is touched.
		slop: 10,
		touch: 64,
		// Milliseconds a press waits for the throw to become possible again.
		waits: 1200,
		// Radians beside the middle of the picture at most, for a hold of the land and for somebody.
		wide: {hold: 1, one: 0.42}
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
			shy: 0.04,
			turns: [0, -30, 30, -58, 58, -82, 82, -105, 105, -130, 130]
		},
		// The eye goes beside his shoulder, so that who he fights stands next to him in the picture: metres, on a narrow
		// glass, how fast, and how many degrees it looks back. It stays there for seconds after, to see him fall. With a wall
		// right behind him it goes so many times further round him.
		shoulder: {flank: 7, lasts: 1.6, narrow: 2.2, rate: 5, swaps: 5, tight: 1.3, turns: 7, wide: 1.8},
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
