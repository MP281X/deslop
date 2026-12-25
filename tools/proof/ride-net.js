// How Ride plays on bad connections: `node tools/proof/ride-net.js [part of a case's name]`. The app's own phones and server ride with clumsy people over simulated lines, without a page, many times faster than the clock on the wall, and each case prints one row.
// Every phone has a clock and frames of its own, and nothing is left out: joining, waking and lost lines count like the rest.
import {fork} from 'node:child_process'
import {once} from 'node:events'

import {
	Clock,
	Context,
	Duration,
	Effect,
	Layer,
	Option,
	Queue,
	Scheduler,
	Schema,
	Stream
} from '../../apps/ride/node_modules/effect/dist/index.js'
import {Rpc, RpcGroup, RpcServer, RpcSerialization} from '../../apps/ride/node_modules/effect/dist/rpc/index.js'
import {Socket, SocketServer} from '../../apps/ride/node_modules/effect/dist/socket/index.js'
import {PARTS} from '../../apps/ride/src/giants/crowd.ts'
import {Giant} from '../../apps/ride/src/giants/giant.ts'
import {GIANTS} from '../../apps/ride/src/giants/list.ts'
import {LAND} from '../../apps/ride/src/land/list.ts'
import {RideClient, Room} from '../../apps/ride/src/room/client.ts'
import {Change, RideRpcs, VariantId, Word} from '../../apps/ride/src/room/contract.ts'
import {Rooms} from '../../apps/ride/src/room/server.ts'
import {TOGETHER} from '../../apps/ride/src/together/list.ts'
import {Rule} from '../../apps/ride/src/together/rule.ts'
import {layerSocketProtocol} from '../../packages/runtime/src/client/protocol.ts'
import {CurrentUser, RpcMember} from '../../packages/runtime/src/shared/auth.ts'
import {RpcStream, layerRpcStream} from '../../packages/runtime/src/shared/rpc.ts'

import {Freezes, Way, dice} from './bad-line.js'

const FRAME = 1000 / 60

// Milliseconds go by only as fast as everything in them is done.
class Time {
	now = 0
	#queue = []
	#tasks = []
	scheduler = new Scheduler.MixedScheduler('async', task => {
		this.#tasks.push(task)
		return () => {
			this.#tasks = this.#tasks.filter(one => one !== task)
		}
	})

	at(when, run) {
		const entry = {run, when: Math.max(when, this.now)}
		let n = this.#queue.length
		while (n > 0 && this.#queue[n - 1].when > entry.when) n -= 1
		this.#queue.splice(n, 0, entry)
		return () => {
			entry.run = () => {}
		}
	}

	settle() {
		while (this.#tasks.length > 0) this.#tasks.shift()()
	}

	until(when) {
		this.settle()
		while (this.#queue.length > 0 && this.#queue[0].when <= when) {
			const next = this.#queue.shift()
			this.now = next.when
			next.run()
			this.settle()
		}
		this.now = when
	}

	// The clock of one machine, `ahead` milliseconds of the others and so much faster.
	context(ahead, faster = 0) {
		const millis = () => this.now * (1 + faster) + ahead
		const nanos = () => BigInt(Math.round(millis() * 1e6))
		return Context.make(Clock.Clock, {
			currentTimeMillis: Effect.sync(millis),
			currentTimeMillisUnsafe: millis,
			currentTimeNanos: Effect.sync(nanos),
			currentTimeNanosUnsafe: nanos,
			monotonicTimeNanos: Effect.sync(nanos),
			monotonicTimeNanosUnsafe: nanos,
			sleep: duration =>
				Effect.callback(resume => {
					const cancel = this.at(this.now + Duration.toMillis(duration), () => resume(Effect.void))
					return Effect.sync(cancel)
				})
		}).pipe(Context.add(Scheduler.Scheduler, this.scheduler))
	}
}

// One end of a line, as the page and the server see a web socket.
class End extends EventTarget {
	readyState = 0
	#send
	#shut

	constructor(send, shut) {
		super()
		this.#send = send
		this.#shut = shut
	}

	send(data) {
		if (this.readyState === 1) this.#send(data)
	}

	close(code = 1000) {
		if (this.readyState === 3) return
		this.readyState = 3
		this.#shut(code)
	}

	tell(name, more) {
		if (name === 'open') this.readyState = 1
		if (name === 'close') {
			if (this.readyState === 3) return
			this.readyState = 3
		}
		this.dispatchEvent(Object.assign(new Event(name), more))
	}
}

class Network {
	bytes = 0
	count = 0
	server = Option.none()
	#roll
	#time

	constructor(time, roll) {
		this.#time = time
		this.#roll = roll
	}

	// A web socket needs three ways there and back before it opens: TCP, TLS and the upgrade.
	open(phone) {
		const line = {isGone: false}
		const up = new Way(phone.freezes, this.#roll)
		const down = new Way(phone.freezes, this.#roll)
		const pass = (way, run) => {
			if (line.isGone) return
			const arrives = way.arrives(this.#time.now, phone.line)
			this.#time.at(arrives, () => {
				if (!line.isGone) run()
			})
		}
		const said = (way, other) => data => {
			this.count += 1
			// What the web socket and TCP put around it.
			this.bytes += data.byteLength + 6
			pass(way, () => other().tell('message', {data}))
		}
		const page = new End(
			said(up, () => server),
			code => pass(up, () => server.tell('close', {code}))
		)
		const server = new End(
			said(down, () => page),
			code => pass(down, () => page.tell('close', {code}))
		)
		page.line = line
		page.cut = () => {
			line.isGone = true
			this.#time.at(this.#time.now + 10, () => page.tell('close', {code: 1006}))
			this.#time.at(this.#time.now + 40, () => server.tell('close', {code: 1006}))
		}
		pass(up, () =>
			pass(down, () =>
				pass(up, () =>
					pass(down, () =>
						pass(up, () => {
							if (Option.isNone(this.server)) {
								pass(down, () => page.tell('error', {}))
								return
							}
							server.readyState = 1
							this.server.value(server)
							pass(down, () => page.tell('open', {}))
						})
					)
				)
			)
		)
		phone.sockets.push(page)
		return page
	}
}

const layerMember = Layer.succeed(
	RpcMember,
	RpcMember.of(effect => Effect.provideService(effect, CurrentUser, {id: 'developer', name: 'developer'}))
)

const layerApp = Layer.provide(
	RideRpcs.toLayer(
		Effect.map(Rooms, rooms => ({
			'room.feel': payload => rooms.feel(payload.feeling),
			'room.join': (payload, options) => rooms.join(payload, options.client.id),
			'room.move': (payload, options) => rooms.move(payload, options.client.id)
		}))
	),
	Rooms.layer
)
// The next version, which asks a phone for something this one never heard of.
const Next = RpcGroup.make(
	Rpc.make('room.join', {payload: {other: Schema.String}, stream: true, success: Schema.String})
)
const layerNext = Next.toLayer({'room.join': () => Stream.never})

// The app's server, on a line instead of HTTP.
function startServer(time, network, isNext = false) {
	const fail = error => {
		console.error(error)
		process.exitCode = 1
	}
	const layerLines = Layer.succeed(SocketServer.SocketServer, {
		address: undefined,
		run: handler =>
			Effect.gen(function* () {
				const services = yield* Effect.context()
				network.server = Option.some(end => {
					const run = Effect.flatMap(Socket.fromWebSocket(Effect.succeed(end), {disableReconnects: true}), handler)
					fibers.push(Effect.runForkWith(services)(run))
				})
				return yield* Effect.never
			})
	})
	const fibers = []
	const group = isNext ? Next : RideRpcs
	const layer = RpcServer.layer(group.middleware(RpcStream), {disableTracing: true}).pipe(
		Layer.provide([isNext ? layerNext : layerApp, layerRpcStream, layerMember]),
		Layer.provide(
			Layer.provide(RpcServer.layerProtocolSocketServer, [layerLines, RpcSerialization.layerSchemaBinary()])
		)
	)
	const context = time.context(5e6)
	const fiber = Effect.runForkWith(context)(
		Effect.tapCause(Layer.launch(layer), cause => Effect.sync(() => fail(cause)))
	)
	return () => {
		network.server = Option.none()
		for (const one of [fiber, ...fibers]) one.interruptUnsafe()
	}
}

const CLAY = {shape: () => Option.none()}

// Somebody with one thumb: late by an eighth to a third of a second, forgets one in ten, taps when nervous, and swings to a friend's shoulders.
class Person {
	#aim = 0
	#hold = false
	#isDown = false
	#last = false
	#queue = []
	#roll
	#swing = 0
	#tap = 0
	#want = 0

	constructor(roll) {
		this.#roll = roll
	}

	play(world, now) {
		const roll = this.#roll
		const {rider} = world.mine
		const holds = world.pilot.holds(rider, world.giants.next(rider.s + 6))
		if (holds !== this.#last) {
			this.#last = holds
			if (roll() > 0.1) this.#queue.push({at: now + 120 + roll() * 200, holds})
			if (roll() < 0.08) this.#tap = now + 500
		}
		while (this.#queue.length > 0 && this.#queue[0].at <= now) this.#hold = this.#queue.shift().holds
		const isDown = now < this.#tap ? Math.floor(now / 111) % 2 === 0 : this.#hold
		if (now > this.#swing) {
			this.#swing = now + 250 + roll() * 700
			let to = world.mine.home + (roll() - 0.5) * 9
			let least = 30
			if (rider.air && rider.vy < 5) {
				for (const friend of world.others(world.mine)) {
					const away = Math.hypot(friend.rider.s - rider.s, friend.rider.x - rider.x)
					if (away < least) {
						least = away
						to = friend.rider.x
					}
				}
			}
			this.#want = Math.max(-1, Math.min(1, (to - rider.x) / 5))
		}
		if (!isDown) {
			if (this.#isDown) world.lift(now / 1000)
			this.#isDown = false
			this.#aim = 0
			return
		}
		if (!this.#isDown || world.isDemo) world.press()
		this.#isDown = true
		this.#aim += Math.max(-0.2, Math.min(0.2, this.#want - this.#aim))
		world.slide(this.#aim * 64, 0, now / 1000)
	}
}

class Phone {
	broke = new Map()
	heardThrows = []
	// The giants the server said are broken.
	told = []
	isGone = false
	isSeen = true
	renews = 0
	script = 0
	frames = 0
	sockets = []
	threw = []
	#fiber
	#game
	#person
	#seen
	#wake

	constructor(game, line, kept = Option.none()) {
		this.#game = game
		this.kept = kept
		this.line = line
		this.name = game.phones.length
		this.freezes = new Freezes(line.freeze, dice(game.seed * 31 + this.name))
		this.#person = new Person(dice(game.seed * 977 + this.name * 131 + 5))
		this.context = game.time.context(1e5 + game.roll() * 9e5, line.faster)
		this.open()
		this.pause = 1000 / (line.pictures ?? 60)
		const frame = () => {
			if (this.isGone) return
			game.time.at(game.time.now + this.pause, frame)
			if (this.isSeen) this.frame()
		}
		game.time.at(game.time.now + game.roll() * this.pause, frame)
	}

	// Everything runs on the simulated clock's own scheduler, also what is done at once.
	#run(effect) {
		const fiber = Effect.runForkWith(this.context)(effect)
		this.#game.time.settle()
		return fiber
	}

	#make(effect) {
		return this.#run(effect).pollUnsafe().value
	}

	// The page opens, with what it kept.
	open() {
		this.isSeen = true
		this.room = this.#make(Room.make(CLAY, 1 + Math.floor(this.#game.roll() * 1e6), this.kept))
		this.#seen = this.#make(Queue.unbounded())
		const socket = Layer.effect(Socket.Socket, Socket.fromWebSocket(Effect.sync(() => this.#game.network.open(this))))
		const client = Layer.provide(
			RideClient.layerWithoutProtocol,
			layerSocketProtocol(socket, wake => {
				this.#wake = wake
				return () => {}
			})
		)
		// Asking for the page takes long on a new line.
		const renew = Effect.andThen(
			Effect.sync(() => (this.renews += 1)),
			Effect.sleep('3 seconds')
		)
		this.#fiber = this.#run(
			this.room.play(client, Stream.concat(Stream.succeed(true), Stream.fromQueue(this.#seen)), renew)
		)
		const {world} = this.room
		const {hear, obey, tell} = world
		world.tell = (from, word) => {
			if (from === world.mine && word.to !== from.place) this.threw.push({at: this.#game.time.now, to: word.to})
			tell.call(world, from, word)
		}
		world.obey = (word, from) => {
			if (word.to === world.mine.place && word.to !== from) this.heardThrows.push(this.#game.time.now)
			obey.call(world, word, from)
		}
		world.hear = news => {
			if (news._tag === 'Broke') this.told.push(news.giant)
			hear.call(world, news)
		}
	}

	frame() {
		const {world} = this.room
		this.#person.play(world, this.#game.time.now)
		const began = performance.now()
		this.room.step(this.pause / 1000)
		this.script += performance.now() - began
		this.frames += 1
		for (const n of world.giants.broke) if (!this.broke.has(n)) this.broke.set(n, this.#game.time.now)
	}

	get place() {
		return this.room.world.mine.place
	}

	get rider() {
		return this.room.world.mine.rider
	}

	// A part that came off on another phone after the whole giant broke here is gone too.
	has(broken) {
		const {giants} = this.room.world
		return giants.isBroken(giants.get(Math.floor(broken / PARTS)), broken % PARTS)
	}

	isWith(other) {
		return this.room.world.run === other.room.world.run
	}

	see(isSeen) {
		if (!isSeen) this.kept = this.room.keep()
		this.isSeen = isSeen
		this.#run(Queue.offer(this.#seen, isSeen))
		if (isSeen) this.#wake()
	}

	// The phone sleeps without a word.
	freeze() {
		for (const socket of this.sockets) socket.line.isGone = true
		this.see(false)
	}

	// Lets go for good.
	rest() {
		this.room.world.lift()
		this.#person.play = () => {}
	}

	watchMenu(shows) {
		this.#run(Stream.runForEach(this.room.changes(), choice => Effect.sync(() => shows(choice))))
	}

	close() {
		this.kept = this.room.keep()
		this.isSeen = false
		this.#fiber.interruptUnsafe()
	}

	leave() {
		this.freeze()
		this.isGone = true
	}

	cut() {
		for (const socket of this.sockets) if (socket.readyState !== 3) socket.cut()
	}

	// The old line hangs without a word, the next one goes over another network.
	roam(line) {
		for (const socket of this.sockets) socket.line.isGone = true
		this.line = line
	}
}

class Game {
	phones = []
	time = new Time()

	constructor(seed, lines) {
		this.seed = seed
		this.roll = dice(seed + 77)
		this.network = new Network(this.time, dice(seed))
		this.stop = startServer(this.time, this.network)
		this.time.settle()
		for (const line of lines) this.join(line)
	}

	join(line, kept) {
		const phone = new Phone(this, line, kept)
		this.phones.push(phone)
		return phone
	}

	ride(seconds, each = () => {}) {
		const until = this.time.now + seconds * 1000
		while (this.time.now < until - 0.01) {
			this.time.until(Math.min(until, this.time.now + FRAME))
			each(this.time.now / 1000)
		}
	}

	restart(isNext) {
		this.stop()
		for (const phone of this.phones) phone.cut()
		this.time.at(this.time.now + 1500, () => {
			this.stop = startServer(this.time, this.network, isNext)
		})
	}
}

function share(values, part) {
	return values.toSorted((a, b) => a - b)[Math.floor(values.length * part)] ?? 0
}
const round = (value, digits = 2) => Number(value.toFixed(digits))
const apart = (one, two) => Math.hypot(one.s - two.s, one.x - two.x, one.y - two.y)
const spread = values => Math.max(...values) - Math.min(...values)
const isSame = values => values.every(value => JSON.stringify(value) === JSON.stringify(values[0]))

// Every frame: where each friend is drawn, and where they are.
function measure({acts = {}, lines, seconds}, seed = 11) {
	const game = new Game(seed, lines)
	const waiting = Object.entries(acts).toSorted(([a], [b]) => a - b)
	const errors = []
	const last = new Map()
	// How near each phone saw each friend, by the tick.
	const near = new Map()
	const count = {back: 0, crawl: 0, frames: 0, jumps: 0, own: 0}
	game.ride(seconds, now => {
		while (waiting.length > 0 && Number(waiting[0][0]) <= now) waiting.shift()[1](game)
		if (now < 4) return
		const phones = game.phones.filter(phone => phone.isSeen && !phone.isGone)
		for (const eye of phones) {
			for (const friend of phones) {
				if (!eye.isWith(friend) || (eye !== friend && eye.place === friend.place)) continue
				const {rider} = friend
				const drawn = eye.room.world.figure(friend.place).rider
				const key = `${eye.name} ${friend.name}`
				const before = last.get(key)
				last.set(key, {now, really: rider.s, s: drawn.s, x: drawn.x, y: drawn.y})
				const isNew = before === undefined || now - before.now > 0.05
				const isJump =
					!isNew &&
					apart(drawn, before) > (Math.max(Math.hypot(drawn.vs, drawn.vx, drawn.vy), 95) * eye.pause) / 1000 + 1.5
				if (eye === friend) {
					if (isJump) count.own += 1
					continue
				}
				count.frames += 1
				errors.push(apart(drawn, rider))
				near.set(`${key} ${Math.round(now * 60)}`, apart(drawn, eye.rider))
				if (isJump) count.jumps += 1
				// Off a giant's chest one really flies back, and a broken heart holds the time up.
				const {slow, stop} = friend.room.world
				if (isNew || rider.hurt <= 1 || drawn.hurt <= 1 || rider.vs < 0) continue
				if (drawn.s < before.s - 0.05) count.back += 1
				const really = rider.s - before.really
				// A phone with half the pictures stands still in every other one of these.
				const isEven = eye.pause === friend.pause
				if (isEven && stop <= 0 && slow > 0.9 && really > 0.33 && drawn.s - before.s < really / 2) count.crawl += 1
			}
		}
	})
	const phones = game.phones.filter(phone => phone.isSeen && !phone.isGone)
	const end = game.time.now - 2000
	const late = []
	let missing = 0
	for (const broken of new Set(phones.flatMap(phone => [...phone.broke.keys()]))) {
		const times = phones.flatMap(phone => phone.broke.get(broken) ?? [])
		const giant = Math.floor(broken / PARTS)
		const first = Math.min(...times)
		if (first > end) continue
		const here = phones.filter(phone => giant >= phone.room.world.giants.next(phone.rider.s - 350).n)
		if (here.some(phone => !phone.has(broken) && here.some(other => other.isWith(phone) && other.broke.has(broken))))
			missing += 1
		late.push(...times.map(at => at - first).filter(ms => ms > 0 && ms < 5000))
	}
	// A throw: whether the friend felt it, and saw the other one near.
	const throws = {all: 0, felt: 0, near: 0}
	for (const phone of phones) {
		for (const {at, to} of phone.threw) {
			const friend = phones.find(other => other !== phone && other.isWith(phone) && other.place === to)
			const tick = Math.round(at * 0.06)
			// While its phone slept, the computer rode there.
			if (at > end || !near.has(`${friend?.name} ${phone.name} ${tick}`)) continue
			throws.all += 1
			if (friend.heardThrows.some(heard => heard > at - 50 && heard < at + 2500)) throws.felt += 1
			const ticks = Array.from(
				{length: 60},
				(_, n) => near.get(`${friend.name} ${phone.name} ${tick - 18 + n}`) ?? Infinity
			)
			if (Math.min(...ticks) < 5) throws.near += 1
		}
	}
	game.stop()
	const each = seconds * game.phones.length
	return {
		'metres off': `${round(share(errors, 0.5))} / ${round(share(errors, 0.95))}`,
		'jumps a min': round((count.jumps * 3600) / Math.max(1, count.frames), 1),
		'own jumps': count.own,
		'back, slow %': `${round((100 * count.back) / count.frames)} / ${round((100 * count.crawl) / count.frames)}`,
		'giants missing': missing,
		'break late ms': round(share(late, 0.95), 0),
		'throws felt, near': `${throws.felt}, ${throws.near} of ${throws.all}`,
		'messages, KB a s': `${round(game.network.count / each, 0)}, ${round(game.network.bytes / 1024 / each, 1)}`,
		'ms a s': round(
			phones.reduce((sum, phone) => sum + phone.script, 0) / phones.reduce((sum, phone) => sum + phone.frames / 60, 0),
			1
		)
	}
}

const HOME = {jitter: 15, loss: 0.01, rtt: 80}
const four = (line = HOME) => [line, line, line, line]
const cut = game => game.phones[1].cut()
const sleep = game => game.phones[1].see(false)
const wake = game => game.phones[1].see(true)

// By the second, what happens to whom.
const CASES = {
	'20 ms': {lines: four({jitter: 5, rtt: 20}), seconds: 35},
	'80 ms': {lines: four({jitter: 15, rtt: 80}), seconds: 35},
	'200 ms': {lines: four({jitter: 25, rtt: 200}), seconds: 35},
	'400 ms': {lines: four({jitter: 30, rtt: 400}), seconds: 35},
	'heavy jitter': {lines: [50, 90, 110, 70].map(jitter => ({jitter, rtt: jitter * 1.3})), seconds: 35},
	'1 % lost': {lines: four({jitter: 20, loss: 0.01, rtt: 80}), seconds: 35},
	'5 % lost': {lines: four({jitter: 30, loss: 0.05, rtt: 100}), seconds: 35},
	'15 % lost': {lines: four({jitter: 40, loss: 0.15, rtt: 120}), seconds: 40},
	'still for 0.3-1.4 s': {lines: four({...HOME, freeze: {every: 6000, max: 1400, min: 300}, jitter: 40}), seconds: 45},
	'still for 2-4 s': {lines: four({...HOME, freeze: {every: 12_000, max: 4000, min: 2000}, jitter: 40}), seconds: 45},
	'everybody has another line': {
		lines: [
			{jitter: 5, rtt: 20},
			{...HOME, pictures: 30},
			{faster: 2e-4, jitter: 40, loss: 0.05, rtt: 150},
			{faster: -2e-4, freeze: {every: 8000, max: 3000, min: 500}, jitter: 25, rtt: 300}
		],
		seconds: 35
	},
	'asleep 5 s': {acts: {8: sleep, 13: wake}, lines: four(), seconds: 40},
	'asleep 30 s': {acts: {8: sleep, 38: wake}, lines: four(), seconds: 55},
	'asleep 70 s': {acts: {8: game => game.phones[1].freeze(), 78: wake}, lines: four(), seconds: 95},
	'line cut twice': {acts: {9: cut, 22: cut}, lines: four(), seconds: 40},
	'another network': {
		acts: {10: game => game.phones[1].roam({jitter: 35, loss: 0.03, rtt: 140})},
		lines: four({jitter: 10, rtt: 40}),
		seconds: 40
	},
	'the first one leaves': {acts: {10: game => game.phones[0].leave()}, lines: [HOME, HOME, HOME], seconds: 40},
	'a fourth comes in': {acts: {10: game => game.join(HOME)}, lines: [HOME, HOME, HOME], seconds: 35},
	'a fifth comes in': {acts: {8: game => game.join(HOME)}, lines: four(), seconds: 35},
	'the server restarts': {acts: {15: game => game.restart()}, lines: four(), seconds: 35},
	'it restarts with a new page': {
		acts: {
			15: game => game.restart(),
			15.1: game => game.phones.forEach(phone => phone.close()),
			17: game => game.phones.forEach(phone => phone.open())
		},
		lines: four(),
		seconds: 35
	}
}

const id = name => VariantId.make(name)
const turn = (axis, name, isOn = true) => Change.cases.Turned.make({axis, isOn, variant: id(name)})
const line = (...names) => Change.cases.Lined.make({axis: 'giants', variants: names.map(id)})
const pick = land => Change.cases.Picked.make({axis: 'land', variant: id(land)})
const slide = value => Change.cases.Slid.make({slider: 'gravity', value})
const say = (phone, rule, friend, values = []) => {
	const {world} = phone.room
	world.tell(world.mine, Word.make({rule: id(rule), to: friend.place, values}))
}

// Who carries what, for everybody.
const give = (game, gift) => {
	for (const phone of game.phones) phone.room.touch(Change.cases.Gave.make({gift: id(gift(phone)), place: phone.place}))
	game.ride(1)
}

// Variants as somebody will add them: a file and a line in a list each, and nothing in the network knows of them.
class Walker extends Giant {
	heart = 60
	pose = () => []

	move(dt, around) {
		super.move(dt, around)
		this.x = Math.sin(around.now * 0.7 + this.n) * 12
	}
}
const {body} = GIANTS[0]
GIANTS.push({body, giant: (n, stand) => new Walker(n, stand, body), id: id('walker'), name: 'Walker'})
const [today] = LAND
const waves = {
	begin: start => {
		const way = today.begin(start)
		return Object.assign(Object.create(way), {height: (x, s) => way.height(x, s) + 5 * Math.sin((s - start.from) / 20)})
	},
	id: id('waves'),
	name: 'Waves'
}
LAND.push(waves)
TOGETHER.push({
	id: id('push'),
	name: 'Push',
	rule: game => Object.assign(new Rule(game), {hear: (figure, from, [up]) => figure.rider.nudge(0, 0, up)})
})

// What is right or wrong: each says whether it is, and what it saw.
const CHECKS = {
	'a friend who steers is followed closely': game => {
		const [eye, ...friends] = game.phones
		const errors = []
		game.ride(40, () => {
			for (const {place, rider} of friends) errors.push(Math.abs(eye.room.world.figure(place).rider.x - rider.x))
		})
		const off = share(errors, 0.95)
		return [off < 2.6, `at most ${round(off)} m to the side in 95 of 100 pictures`]
	},
	'seven throws in a row are each heard one way there and back later': game => {
		const [phone, friend] = game.phones
		for (const one of game.phones) one.line = {jitter: 10, rtt: 200}
		// Thumbs up, or one lands on a friend by chance.
		for (const one of game.phones) one.rest()
		game.ride(2)
		friend.heardThrows = []
		const said = Array.from({length: 7}, () => {
			const at = game.time.now
			say(phone, 'throw', friend)
			game.ride(0.02)
			return at
		})
		game.ride(1)
		const late = Math.max(...friend.heardThrows.map((heard, n) => heard - said[n]))
		return [
			friend.heardThrows.length === 7 && late < 280,
			`${friend.heardThrows.length} heard, ${round(late, 0)} ms later`
		]
	},
	'a phone with one picture a second keeps its line': game => {
		const phone = game.phones[1]
		phone.pause = 1000
		game.ride(20)
		return [phone.sockets.length === 1, `${phone.sockets.length - 1} lines lost`]
	},
	'who opens the page sees themselves only where they stay': game => {
		game.phones[3].leave()
		game.ride(6)
		const phone = game.join({...HOME, rtt: 300})
		const seen = []
		game.ride(5, () => {
			const {isReady = () => true} = phone.room
			if (isReady.call(phone.room)) seen.push({place: phone.place, ...phone.rider.spot()})
		})
		const jumps = seen.filter((spot, n) => n > 0 && (apart(spot, seen[n - 1]) > 5 || spot.place !== seen[n - 1].place))
		return [
			jumps.length === 0 && seen.length > 200,
			`${jumps.length} jumps, shown for ${round(seen.length / 60, 1)} of 5 s`
		]
	},
	'a copy of a page has a seat of its own': game => {
		game.phones[3].leave()
		game.ride(6)
		const [, second] = game.phones
		const copy = game.join(HOME, second.room.keep())
		const lines = second.sockets.length
		game.ride(12)
		const seats = new Set(game.phones.map(phone => phone.place)).size
		const lost = second.sockets.length - lines + copy.sockets.length - 1
		return [lost < 2 && seats === 4 && second.isWith(copy), `${seats} seats, ${lost} lines lost`]
	},
	'four stay together when a line dies unheard': game => {
		const isWhole = () =>
			game.phones.every(phone => phone.isWith(game.phones[0])) &&
			new Set(game.phones.map(phone => phone.place)).size === 4
		// One looks away for a moment, then all for longer.
		game.phones[1].freeze()
		game.ride(0.4)
		game.phones[1].see(true)
		game.ride(3)
		const afterOne = isWhole()
		for (const phone of game.phones) phone.freeze()
		game.ride(5)
		for (const phone of game.phones) phone.see(true)
		game.ride(3)
		const afterAll = isWhole()
		// The last one's first word from the server never arrives.
		game.phones.pop().leave()
		game.ride(6)
		// The first one hears of them well before that.
		game.phones[0].line = {jitter: 5, rtt: 40}
		const late = game.join({jitter: 5, rtt: 300})
		for (let n = 0; n < 500 && game.phones[0].room.world.people.length < 4; n += 1) game.ride(0.01)
		const isLost = !late.room.isIn
		late.roam(HOME)
		game.ride(6)
		return [
			afterOne && afterAll && isLost && isWhole(),
			`after one ${afterOne}, after all ${afterAll}, after a lost welcome ${isWhole()}`
		]
	},
	'the clock is right when somebody brings a newer game': game => {
		const [first, second] = game.phones
		first.see(false)
		game.ride(15)
		for (const phone of game.phones.slice(1)) phone.see(false)
		game.restart()
		game.ride(5)
		first.see(true)
		game.ride(3)
		second.see(true)
		const clock = ({room}) => room.watch.read(room.now())
		const errors = []
		game.ride(8, () => {
			if (second.room.isIn && first.room.isIn) errors.push(Math.abs(clock(first) - clock(second)))
		})
		const off = share(errors, 0.95)
		return [errors.length > 300 && off < 0.05, `${round(off * 1000, 0)} ms apart`]
	},
	'who stands on a friend stays there while the way behind is forgotten': game => {
		const [low, high] = game.phones
		low.room.touch(pick('waves'))
		for (const phone of [low, high]) phone.rest()
		high.room.world.press()
		// The other land begins 300 metres on, and the one before is gone half a kilometre later.
		const isOld = () => game.phones.some(({room}) => room.world.sections.length > 1)
		game.ride(2)
		while (Math.min(...game.phones.map(phone => phone.rider.s)) < low.room.world.sections.at(-1).from + 300)
			game.ride(0.5)
		high.rider.stand(Option.some(low.place))
		game.ride(1)
		const was = isOld()
		let falls = 0
		for (let n = 0; n < 1200 && isOld(); n += 1) {
			game.ride(FRAME / 1000)
			if (high.rider.on._tag === 'None') falls += 1
		}
		game.ride(0.5)
		return [was && !isOld() && falls === 0 && high.rider.on._tag === 'Some', `off the hands in ${falls} pictures`]
	},
	'a page opened anew has its seat, also without its key': game => {
		const [, second, third] = game.phones
		const {place} = second
		// Anew twice over a line that died unheard, before it heard anything.
		for (let n = 0; n < 2; n += 1) {
			second.freeze()
			second.close()
			second.open()
			game.ride(0.1)
		}
		game.ride(5)
		third.close()
		third.kept = Option.none()
		game.ride(1.5)
		third.open()
		game.ride(5)
		const seats = new Set(game.phones.map(phone => phone.place)).size
		return [
			isSame(game.phones.map(phone => phone.room.world.run)) && seats === 4 && second.place === place,
			`${seats} seats`
		]
	},
	'all sleep while the server restarts': game => {
		game.ride(22)
		const broken = [...game.phones[0].room.world.giants.broke]
		for (const phone of game.phones) phone.see(false)
		game.restart()
		game.ride(20)
		for (const phone of game.phones) phone.see(true)
		game.ride(5)
		const back = game.phones.flatMap(({room}) =>
			broken.slice(-2).filter(giant => ![...room.world.giants.broke].includes(giant))
		)
		return [
			isSame(game.phones.map(phone => phone.room.world.run)) && back.length === 0,
			`${back.length} of ${broken.length} broken giants are back`
		]
	},
	'the next version starts while one sleeps': game => {
		const [first, second] = game.phones
		first.see(false)
		game.restart(true)
		game.ride(5)
		first.see(true)
		const before = first.renews
		game.ride(3)
		return [first.renews > before && second.renews > 0, `asks for the page ${first.renews - before} times in 3 s`]
	},
	'all change something at once': game => {
		const [first, second, third] = game.phones
		const front = Math.max(...game.phones.map(phone => phone.rider.s))
		first.room.touch(pick('waves'))
		second.room.touch(line('walker'))
		third.room.touch(turn('together', 'push'))
		third.room.touch(slide(40))
		const began = new Map()
		game.ride(2, now => {
			for (const phone of game.phones)
				if (phone.room.world.choice.sliders.gravity === 40 && !began.has(phone)) began.set(phone, now * 1000)
		})
		// Somebody else comes in for the first one, and hears of all of it.
		first.leave()
		game.ride(6)
		game.join(HOME)
		game.ride(3)
		const phones = game.phones.slice(1)
		const worlds = phones.map(phone => phone.room.world)
		const {choice, sections} = worlds[0]
		const ways = worlds.map(({giants, land}) =>
			[0, 90, 400, 900].map(more => [land.height(3, front + more), giants.next(front + more).s])
		)
		const next = worlds[0].giants.next(front).n
		const walks = spread(worlds.map(({giants}) => giants.get(next).x))
		say(second, 'push', phones[2], [60])
		game.ride(0.5)
		const isPushed = worlds.every(world => world.figure(phones[2].place).rider.air)
		const isRight =
			isSame(worlds.map(world => world.choice)) && isSame(ways) && choice.several.giants.join() === 'walker' && isPushed
		const ahead = sections.at(-1).from - front
		return [
			isRight && ahead > 250 && spread([...began.values()]) < 40,
			`${round(spread([...began.values()]), 0)} ms apart, ${round(ahead, 0)} m ahead, a giant walks ${round(walks)} m apart`
		]
	},
	'the rainbow is the same for all, also for who comes in the middle': game => {
		for (const phone of game.phones) phone.line = {jitter: 25, loss: 0.05, rtt: 200}
		game.ride(40)
		game.phones[0].leave()
		game.ride(6)
		game.join(HOME)
		game.ride(2)
		// A heart that has just burst is still on its way to somebody: what all know has to be alike, also in its order.
		const phones = game.phones.slice(1)
		const wrong = []
		const colours = new Set()
		const flown = new Set()
		const gaps = []
		const isLast = n => phones[0].room.world.land.nth(n) % 4 === 3
		const look = () => {
			const lists = phones.map(({room}) => room.world.won)
			const newest = Math.min(...lists.map(won => won.at(-1).giant))
			for (const place of new Set(lists.flatMap(won => won.map(one => one.place)))) colours.add(place)
			const known = lists.map(won =>
				won
					.filter(one => one.giant < newest)
					.slice(-4)
					.map(one => `${one.giant} ${one.place}`)
			)
			wrong.push(!isSame(known))
			const {land, time} = phones[0].room.world
			// Hand in hand, each phone's own rider where that phone has it.
			const last = lists[0].findLast(({giant}) => isLast(giant))
			if (!(time - last?.at > 2 && time - last?.at < 3)) return
			for (const {rider} of phones) if (rider.y > land.base(rider.s) + 20) flown.add(rider)
			gaps.push(spread(phones.map(({rider}) => rider.s)))
		}
		game.ride(60, look)
		// These thumbs may miss the last one of a land: the first at the next one just breaks it.
		const {world} = phones[0].room
		const next = () => world.giants.next(phones[0].rider.s)
		while (!isLast(next().n) || next().s - phones[0].rider.s > 30) game.ride(0.1, look)
		world.shatter({at: world.time, giant: next(), part: 0}, world.mine)
		game.ride(5, look)
		return [
			wrong.filter(Boolean).length / wrong.length < 0.02 &&
				colours.size > 1 &&
				flown.size === phones.length &&
				gaps.length > 0 &&
				share(gaps, 0.5) < 4,
			`other bands ${round((100 * wrong.filter(Boolean).length) / wrong.length)} % of the time, ${colours.size} colours, ${flown.size} flew in ${gaps.length} pictures, ${round(share(gaps, 0.5))} m apart`
		]
	},
	'who joins late, lands later, rides the same way': game => {
		game.ride(90)
		game.phones[0].leave()
		game.ride(6)
		game.join(HOME)
		game.ride(3)
		const worlds = game.phones.slice(1).map(phone => phone.room.world)
		const front = worlds[0].mine.rider.s
		const seen = worlds.map(({giants, land}) =>
			[-50, 0, 200, 600, 3000].map(more => {
				const giant = giants.next(front + more)
				return [land.height(-9, front + more), land.here(front + more).id, giant.n, giant.s, giant.x, giant.size]
			})
		)
		return [isSame(seen) && seen[0][4][1] !== 'meadow', `${round(front, 0)} m on, in the ${seen[0][1][1]}`]
	},
	'a touch without a line, and none twice': game => {
		const [first, second] = game.phones
		first.roam({...HOME, rtt: 1e7})
		game.ride(7)
		first.room.touch(slide(50))
		game.ride(0.5)
		const isHere = first.room.world.choice.sliders.gravity === 50
		first.line = HOME
		game.ride(4)
		second.room.touch(slide(20))
		game.ride(4)
		first.see(false)
		game.ride(8)
		first.see(true)
		game.ride(3)
		const ends = game.phones.map(phone => phone.room.world.choice.sliders.gravity)
		return [isHere && isSame([20, ...ends]), `at once ${isHere}, ends at ${ends.join(' ')}`]
	},
	'touches while the line dies, and before it is there again': game => {
		const [first, second] = game.phones
		first.room.touch(slide(35))
		game.ride(3)
		first.roam({...HOME, rtt: 1e7})
		game.ride(0.3)
		first.room.touch(slide(45))
		game.ride(5)
		const isHere = first.room.world.choice.sliders.gravity === 45
		first.close()
		first.open()
		first.room.touch(slide(50))
		game.ride(2)
		first.line = HOME
		game.ride(8)
		const ends = [first, second].map(phone => phone.room.world.choice.sliders.gravity)
		return [isHere && isSame([50, ...ends]), `at once ${isHere}, ends at ${ends.join(' ')}`]
	},
	'somebody plays with the menu': game => {
		for (let n = 0; n < 60; n += 1) {
			game.phones[n % 2].room.touch(
				n % 4 < 2 ? pick(n % 8 < 4 ? 'waves' : today.id) : turn('giants', 'walker', n % 8 < 4)
			)
			game.ride(n % 9 === 0 ? 3 : 0.1)
		}
		const worlds = game.phones.map(phone => phone.room.world)
		return [
			isSame(worlds.map(world => [world.choice, world.sections])),
			`${worlds[0].sections.length} kinds of way at once`
		]
	},
	'a slider slides while the line stands still': game => {
		const [phone] = game.phones
		const shown = []
		phone.watchMenu(choice => shown.push(choice.sliders.gravity))
		phone.line = {...HOME, rtt: 1600}
		for (let value = 33; value <= 52; value += 1) {
			phone.room.touch(slide(value))
			game.ride(0.05)
		}
		phone.line = HOME
		game.ride(4)
		const ends = game.phones.map(one => one.room.world.choice.sliders.gravity)
		return [isSame([shown, shown.toSorted((a, b) => a - b)]) && isSame([52, ...ends]), `ends at ${ends.join(' ')}`]
	},
	'two throws in one stall, then very high up': game => {
		const [phone, friend] = game.phones
		friend.heardThrows = []
		phone.rest()
		phone.line = {jitter: 15, rtt: 1200}
		say(phone, 'throw', friend)
		game.ride(0.3)
		say(phone, 'throw', friend)
		phone.rider.nudge(0, 0, 170 - phone.rider.vy)
		phone.line = HOME
		game.ride(3.5)
		const off = apart(friend.room.world.figure(phone.place).rider, phone.rider)
		return [
			friend.heardThrows.length === 2 && phone.rider.y > 300 && off < 5,
			`${friend.heardThrows.length} heard, ${round(phone.rider.y, 0)} m up, ${round(off)} m off`
		]
	},
	'a giant hops for all, and one breaks it': first => {
		const ups = []
		const broken = []
		// Some rides see no hop at all: more of them, until it hopped for a few seconds.
		for (let seed = 15, game = first; ups.length < 400 && seed < 30; seed += 1, game = new Game(seed, four())) {
			const [{room, told}, ...low] = game.phones
			give(game, () => 'none')
			room.touch(line('antlers'))
			game.ride(12)
			told.length = 0
			// Whoever rides below makes it hop, as long as nobody was there before them.
			for (const phone of low) phone.rest()
			game.ride(50, () => {
				for (const {rider, room} of game.phones) {
					const {giants} = room.world
					const giant = giants.next(rider.s - 5)
					if (giant.up > 0.9 && !giants.isBroken(giant))
						for (const other of game.phones)
							// Whoever is long past it does not see it any more.
							if (other.rider.s < giant.s + 20) ups.push(other.room.world.giants.get(giant.n).up > 0.3 ? 1 : 0)
				}
			})
			broken.push(told)
		}
		const all = ups.reduce((sum, up) => sum + up, 0) / ups.length
		return [
			all > 0.9 && broken.every(told => new Set(told).size === told.length && told.length > 1),
			`up on ${round(all * 100, 0)} % of the phones, ${broken.flat().length} broken in ${broken.length} rides`
		]
	},
	'a head or a rib is gone for all, also for who comes later': game => {
		game.phones[0].room.touch(line('totem', 'serpent'))
		game.ride(50)
		game.phones[2].leave()
		game.ride(6)
		game.join({...HOME, rtt: 200})
		game.ride(2)
		const phones = game.phones.filter(phone => !phone.isGone)
		const from = Math.min(...phones.map(phone => phone.rider.s)) - 300
		for (const phone of phones) phone.rest()
		game.ride(1.5)
		// The computer's riders go on, and the last part somebody broke may still be on its way.
		const isOnItsWay = () =>
			!isSame(phones.map(phone => phone.room.world.heard)) || phones.some(phone => phone.room.deeds.length > 0)
		for (let n = 0; n < 200 && isOnItsWay(); n += 1) game.ride(0.02)
		const {giants, mine} = phones[0].room.world
		const last = giants.next(mine.rider.s).n
		// Where they are and just behind them: which parts are gone, by the giants' own memory. What lay further back when the last one came is forgotten.
		const gone = phones.map(({room}) =>
			[-1, 0].map(back => {
				const giant = room.world.giants.get(last + back)
				if (giant.s < from) return 'past'
				return room.world.giants.isBroken(giant) ? 'all' : [...giant.lost].toSorted((a, b) => a - b).join(' ')
			})
		)
		const parts = phones[0].told.filter(broken => broken % PARTS > 0)
		return [
			isSame(gone) && parts.length > 5 && new Set(phones[0].told).size === phones[0].told.length,
			`${parts.length} parts, ${JSON.stringify(gone[0])}`
		]
	},
	"a friend's gift is felt at once, and seen by all": game => {
		const {phones} = game
		const [carrier, friend] = phones
		give(game, phone => (phone === carrier ? 'hit' : 'none'))
		// Gifts leave a new rider alone.
		for (const phone of phones) phone.room.world.rides = 60
		for (const phone of phones) phone.rest()
		const {giants, land} = carrier.room.world
		// Side by side where a valley begins to rise, still in the meadow and so far ahead that they are drawn there at once: again if coming down there threw one of them.
		do {
			game.ride(1)
			let from = giants.get(giants.next(carrier.rider.s).n + 1).s + 30
			while (land.slope(0, from) > -0.2) from += 1
			while (land.slope(0, from) < 0) from += 1
			for (const [n, {rider}] of phones.entries()) {
				const x = n * 5 - 8
				Object.assign(rider, {
					air: false,
					along: 30,
					s: from,
					sure: false,
					thrown: 9,
					vs: 30,
					vx: 0,
					x,
					y: land.height(x, from)
				})
			}
			game.ride(0.3)
		} while (Math.min(carrier.rider.thrown, friend.rider.thrown) < 2)
		// Then the one falls down hard beside the other.
		Object.assign(carrier.rider, {air: true, vy: -60, y: carrier.rider.y + 40})
		const at = {felt: Infinity, landed: Infinity}
		const seen = new Set()
		const began = game.time.now
		game.ride(2, now => {
			const ms = now * 1000 - began
			if (carrier.rider.vy > -40) at.landed = Math.min(at.landed, ms)
			if (friend.rider.thrown < 0.05) at.felt = Math.min(at.felt, ms)
			for (const phone of phones) if (phone.room.world.figure(friend.place).rider.thrown < 0.5) seen.add(phone)
		})
		const late = at.felt - at.landed
		return [late < 200 && seen.size === 4, `${round(late, 0)} ms after the landing, seen on ${seen.size} phones`]
	},
	'thrown at a giant too tall for one': game => {
		const knows = game.phones.map(({room}) => {
			const throws = []
			for (const figure of room.world.figures) {
				figure.thrownAt = (giant, by) => {
					throws.push(`${by} throws ${figure.place} at ${giant}`)
					Object.getPrototypeOf(figure).thrownAt.call(figure, giant, by)
				}
			}
			return throws
		})
		for (const phone of game.phones) phone.line = {jitter: 25, loss: 0.05, rtt: 200}
		game.ride(240)
		// What is still on its way counts for nobody.
		const last = Math.min(...game.phones.map(({rider, room}) => room.world.giants.next(rider.s).n))
		const sure = knows.map(throws => throws.filter(one => Number(one.split(' ').at(-1)) < last).toSorted())
		const broken = game.phones[0].told.filter(
			n => n % PARTS === 0 && game.phones[0].room.world.giants.get(n / PARTS).isTall
		)
		return [
			isSame(sure) && sure[0].length > 1 && broken.length > 0,
			`${sure.map(throws => throws.length).join(' ')} throws known, ${broken.length} broken`
		]
	},
	'who stands on a friend, and leaves there': game => {
		const [low, high] = game.phones
		for (const phone of game.phones) phone.line = {jitter: 20, loss: 0.02, rtt: 200}
		for (const phone of [low, high]) phone.rest()
		high.room.world.press()
		high.rider.stand(Option.some(low.place))
		// They may have been a hundred metres apart, and glide there.
		game.ride(4)
		const seen = () => game.phones.map(phone => phone.room.world.figure(high.place).rider)
		const isUp = seen().every(rider => rider.on.value === low.place)
		const gaps = game.phones.map(({room}) =>
			apart(room.world.figure(high.place).rider, room.world.figure(low.place).rider)
		)
		high.see(false)
		game.ride(9)
		const others = game.phones.filter(phone => phone !== high)
		const isDown = others.every(phone => phone.room.world.figure(high.place).rider.on._tag === 'None')
		return [
			isUp && isDown && spread(gaps) < 1,
			`on all phones ${isUp}, ${round(spread(gaps))} m apart, down again ${isDown}`
		]
	},
	'a thousand hours later': ({phones: [first]}) => {
		const kept = JSON.parse(first.room.keep().value)
		Object.assign(kept, {keys: ['7'], mark: {...kept.mark, s: 2e8}, ride: {...kept.ride, run: '7', seconds: 3.6e6}})
		const game = new Game(19, [])
		game.join(HOME, Option.some(JSON.stringify(kept)))
		game.ride(1)
		for (let n = 0; n < 3; n += 1) game.join(HOME)
		game.ride(5)
		const errors = []
		game.ride(40, () => {
			for (const friend of game.phones)
				errors.push(apart(game.phones[0].room.world.figure(friend.place).rider, friend.rider))
		})
		const size = game.phones[0].room.keep().value.length
		return [
			game.phones[0].rider.s > 2e8 && share(errors, 0.5) < 1 && size < 4000,
			`${round(share(errors, 0.5))} m off, a page keeps ${size} bytes`
		]
	}
}

// Only throws, so that nothing but the line moves a rider away from where the case put them.
function check(name) {
	if (!name.startsWith('who stands on'))
		TOGETHER.splice(
			0,
			TOGETHER.length,
			...TOGETHER.filter(({id: kind}) =>
				['push', 'tall', 'throw', name.startsWith('the rainbow') && 'bow'].includes(kind)
			)
		)
	const game = new Game(14, four())
	game.ride(8)
	const [isRight, saw] = CHECKS[name](game)
	if (!isRight) process.exitCode = 1
	return {right: isRight, saw}
}

// Six cases at a time, each in a process of its own.
if (import.meta.main && process.send) {
	const name = process.argv[2]
	process.send(name in CASES ? measure(CASES[name]) : check(name))
} else if (import.meta.main) {
	const names = [...Object.keys(CASES), ...Object.keys(CHECKS)].filter(name => name.includes(process.argv[2] ?? ''))
	const rows = new Map()
	const rest = names.toSorted((a, b) => (CASES[b]?.seconds ?? 60) - (CASES[a]?.seconds ?? 60))
	const next = async () => {
		for (let name = rest.shift(); name !== undefined; name = rest.shift()) {
			const child = fork(import.meta.filename, [name])
			child.once('message', row => rows.set(name, row))
			const [code] = await once(child, 'exit')
			if (code !== 0) process.exitCode = 1
		}
	}
	await Promise.all(Array.from({length: 6}, next))
	for (const kind of [CASES, CHECKS]) {
		const table = Object.fromEntries(names.filter(name => name in kind).map(name => [name, rows.get(name)]))
		if (Object.keys(table).length > 0) console.table(table)
	}
}
