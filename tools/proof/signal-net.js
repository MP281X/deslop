// How the Doorman fight plays on real connections: `node tools/proof/signal-net.js [filter]`.
// Runs 1, 2, 4 and 8 players with real Room clients and Rooms server over simulated bad lines
// (40–200 ms RTT, 3% loss, server restart mid-fight, phone put away and back).
import {
	Clock,
	Context,
	Duration,
	Effect,
	Layer,
	Option,
	Queue,
	Scheduler,
	Stream
} from '../../apps/signal/node_modules/effect/dist/index.js'
import {RpcServer, RpcSerialization} from '../../apps/signal/node_modules/effect/dist/rpc/index.js'
import {Socket, SocketServer} from '../../apps/signal/node_modules/effect/dist/socket/index.js'
import {FULL} from '../../apps/signal/src/bosses/doorman.ts'
import {SignalClient, Room} from '../../apps/signal/src/room/client.ts'
import {Change, SignalRpcs} from '../../apps/signal/src/room/contract.ts'
import {Rooms} from '../../apps/signal/src/room/server.ts'
import {Brain, SKILL} from '../../apps/signal/src/rules/brain.ts'
import {layerSocketProtocol} from '../../packages/runtime/src/client/protocol.ts'
import {CurrentUser, RpcMember} from '../../packages/runtime/src/shared/auth.ts'
import {RpcStream, layerRpcStream} from '../../packages/runtime/src/shared/rpc.ts'

import {Freezes, Way, dice} from './bad-line.js'

const FRAME = 1000 / 60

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
	SignalRpcs.toLayer(
		Effect.map(Rooms, rooms => ({
			'room.feel': payload => rooms.feel(payload.feeling),
			'room.join': (payload, options) => rooms.join(payload, options.client.id),
			'room.move': (payload, options) => rooms.move(payload, options.client.id)
		}))
	),
	Rooms.layer
)

function startServer(time, network) {
	const fail = error => {
		console.error(error)
		process.exitCode = 1
	}
	const fibers = []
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
	const layer = RpcServer.layer(SignalRpcs.middleware(RpcStream), {disableTracing: true}).pipe(
		Layer.provide([layerApp, layerRpcStream, layerMember]),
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

class Phone {
	frames = 0
	isGone = false
	isSeen = true
	hits = []
	downSince = Infinity
	lay = []
	nudges = 0
	opens = 0
	ownJumps = 0
	parries = 0
	undone = 0
	script = 0
	sockets = []
	#brain
	#fiber
	#game
	#lastPos
	#seen
	#wake

	constructor(game, line, kept = Option.none()) {
		this.#game = game
		this.kept = kept
		this.line = line
		this.name = game.phones.length
		this.freezes = new Freezes(line.freeze, dice(game.seed * 31 + this.name))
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

	#run(effect) {
		const fiber = Effect.runForkWith(this.context)(effect)
		this.#game.time.settle()
		return fiber
	}

	#make(effect) {
		return this.#run(effect).pollUnsafe().value
	}

	open() {
		this.isSeen = true
		this.room = this.#make(Room.make(1 + Math.floor(this.#game.roll() * 1e6), this.kept))
		this.#seen = this.#make(Queue.unbounded())
		const socket = Layer.effect(Socket.Socket, Socket.fromWebSocket(Effect.sync(() => this.#game.network.open(this))))
		const client = Layer.provide(
			SignalClient.layerWithoutProtocol,
			layerSocketProtocol(socket, wake => {
				this.#wake = wake
				return () => {}
			})
		)
		this.#fiber = this.#run(
			this.room.play(client, Stream.concat(Stream.succeed(true), Stream.fromQueue(this.#seen)), Effect.void)
		)
		this.#brain = new Brain(this.room.world.sim, this.room.world.mine, SKILL[this.line.plays ?? 'reader'])
	}

	frame() {
		const {world} = this.room
		const me = world.mine
		if (this.#brain.me !== me) this.#brain = new Brain(world.sim, me, SKILL[this.line.plays ?? 'reader'])
		const input = this.#brain.think(this.pause / 1000)
		const began = performance.now()
		this.room.step(this.pause / 1000, input)
		this.script += performance.now() - began
		this.frames += 1
		const drawnX = me.x + world.errX
		const drawnY = me.y + world.errY
		const drawnZ = me.z + world.errZ
		if (!Number.isFinite(drawnX + drawnY + drawnZ + world.sim.boss.x)) {
			throw new Error(`NaN position on phone ${this.name}`)
		}
		if (this.#lastPos !== undefined && me.s !== 'down' && me.s !== 'rise' && me.y < 10) {
			const moved = Math.hypot(drawnX - this.#lastPos.x, drawnZ - this.#lastPos.z)
			if (moved > 2.2) this.ownJumps += 1
		}
		this.#lastPos = {x: drawnX, y: drawnY, z: drawnZ}
		this.#watch(world)
		world.events.length = 0
	}

	// A piece lost here has to stay lost once the server has answered, and nobody may lie down and jump up again.
	#watch(world) {
		const {mine} = world
		for (const event of world.events) {
			if (event.t === 'nudge' && event.who === mine) this.nudges += 1
			if (event.t === 'open' && event.v === 'parry') this.opens += 1
			if (event.who !== mine) continue
			if (event.t === 'parry') this.parries += 1
			if (event.t === 'hurt' || event.t === 'down') {
				this.hits.push({at: this.#game.time.now, falls: mine.falls, left: mine.pieces, t: event.t})
			}
		}
		const now = this.#game.time.now
		if (mine.s === 'down') this.downSince = Math.min(this.downSince, now)
		else if (this.downSince < Infinity) {
			this.lay.push(now - this.downSince)
			this.downSince = Infinity
		}
		for (const hit of this.hits) {
			if (hit.isSeen || now - hit.at < 700) continue
			hit.isSeen = true
			if (this.room.isIn && mine.falls === hit.falls && mine.pieces > hit.left && mine.s !== 'rise') this.undone += 1
		}
	}

	get place() {
		return this.room.world.place
	}

	get sim() {
		return this.room.world.sim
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

	freeze() {
		for (const socket of this.sockets) socket.line.isGone = true
		this.see(false)
	}

	cut() {
		for (const socket of this.sockets) if (socket.readyState !== 3) socket.cut()
	}

	close() {
		this.kept = this.room.keep()
		this.isSeen = false
		this.#fiber.interruptUnsafe()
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

	fight(seconds, each = () => {}) {
		const until = this.time.now + seconds * 1000
		while (this.time.now < until - 0.01) {
			this.time.until(Math.min(until, this.time.now + FRAME))
			each(this.time.now / 1000)
		}
	}

	restart() {
		this.stop()
		for (const phone of this.phones) phone.cut()
		this.time.at(this.time.now + 1200, () => {
			this.stop = startServer(this.time, this.network)
		})
	}
}

const round = (v, d = 1) => Number(v.toFixed(d))
const share = (values, p) => values.toSorted((a, b) => a - b)[Math.floor(values.length * p)] ?? 0
const players = (n, line) => Array.from({length: n}, () => ({...line}))

const CASES = {
	'1 player, 40 ms': {lines: players(1, {jitter: 8, loss: 0, rtt: 40}), seconds: 28},
	'2 players, 80 ms, 3% loss': {lines: players(2, {jitter: 15, loss: 0.03, rtt: 80}), seconds: 28},
	'4 players, 120 ms, 3% loss': {lines: players(4, {jitter: 20, loss: 0.03, rtt: 120}), seconds: 28},
	'8 players, 150 ms, 3% loss': {lines: players(8, {jitter: 22, loss: 0.03, rtt: 150}), seconds: 28},
	'4 players, 200 ms, 3% loss': {lines: players(4, {jitter: 25, loss: 0.03, rtt: 200}), seconds: 28},
	'mashers fall and return, 150 ms': {
		lines: players(4, {jitter: 20, loss: 0.03, plays: 'masher', rtt: 150}),
		seconds: 60
	},
	'server restart mid-fight': {
		acts: {12: game => game.restart()},
		lines: players(4, {jitter: 15, loss: 0.03, rtt: 80}),
		seconds: 30
	},
	'phone put away and back': {
		acts: {8: game => game.phones[1].freeze(), 13: game => game.phones[1].see(true)},
		lines: players(4, {jitter: 15, loss: 0.03, rtt: 80}),
		seconds: 30
	},
	'late joiner sees broken floor': {
		acts: {14: game => game.join({jitter: 15, loss: 0.03, rtt: 100})},
		lines: players(3, {jitter: 15, loss: 0.03, rtt: 80}),
		seconds: 28
	},
	'menu change synced to all': {
		acts: {6: game => game.phones[0].room.touch(Change.cases.Slid.make({slider: 'camera', value: 1.2}))},
		lines: players(4, {jitter: 15, loss: 0.03, rtt: 100}),
		seconds: 18
	}
}

function disagreement(live) {
	const dmgs = live.map(p => p.sim.boss.dmg)
	const floors = live.map(p => p.sim.ground.list.map(t => t.state))
	return {
		dmgSpread: Math.max(...dmgs) - Math.min(...dmgs),
		maxDmg: Math.max(...dmgs),
		tileDiffs: (floors[0] ?? []).filter((state, i) => floors.some(floor => floor[i] !== state)).length
	}
}

function runCase(name, spec, seed = 11) {
	const game = new Game(seed, spec.lines)
	const waiting = Object.entries(spec.acts ?? {}).toSorted(([a], [b]) => Number(a) - Number(b))
	const peerErrors = []
	const bossErrors = []
	// News is always on its way to somebody: what counts is that they all agree at some moment of the last second.
	let calm = {dmgSpread: Infinity, maxDmg: 0, tileDiffs: Infinity}
	game.fight(spec.seconds, now => {
		while (waiting.length > 0 && Number(waiting[0][0]) <= now) waiting.shift()[1](game)
		if (now < 3) return
		const live = game.phones.filter(p => p.isSeen && !p.isGone && p.room.isIn)
		for (const eye of live) {
			for (const other of live) {
				if (eye === other || !eye.isWith(other)) continue
				const remote = eye.sim.people[other.place]
				if (remote !== undefined) {
					peerErrors.push(Math.hypot(remote.x - other.sim.me.x, remote.z - other.sim.me.z))
				}
				bossErrors.push(Math.hypot(eye.sim.boss.x - other.sim.boss.x, eye.sim.boss.z - other.sim.boss.z))
			}
		}
		if (now < spec.seconds - 1) return
		const seen = disagreement(live)
		if (seen.dmgSpread + seen.tileDiffs * FULL <= calm.dmgSpread + calm.tileDiffs * FULL) calm = seen
	})
	const live = game.phones.filter(p => p.isSeen && !p.isGone)
	const sameRoom = live.every(p => p.isWith(live[0]))
	const seats = new Set(live.map(p => p.place)).size
	const {dmgSpread, maxDmg, tileDiffs} = calm
	const floorMatch = tileDiffs === 0
	const ownJumps = live.reduce((s, p) => s + p.ownJumps, 0)
	const sum = read => live.reduce((all, p) => all + read(p), 0)
	const hits = sum(p => p.hits.length)
	const undone = sum(p => p.undone)
	const parries = sum(p => p.parries)
	const opens = Math.max(0, ...live.map(p => p.opens))
	// Blows count: pieces stay lost, and one parry opens him once.
	const blowsCount = undone <= Math.ceil(hits * 0.1) && opens <= parries + 1
	// Down for real, not for the blink a message takes, and not for ever.
	const lay = live.flatMap(p => p.lay)
	const isMashing = name.startsWith('mashers')
	const returnsOk = !isMashing || (lay.length > 0 && lay.every(ms => ms > 1000 && ms < 25_000))
	const menuOk = name !== 'menu change synced to all' || live.every(p => p.room.world.choice.sliders.camera === 1.2)
	game.stop()
	const each = spec.seconds * game.phones.length
	const ok =
		sameRoom &&
		seats === live.length &&
		dmgSpread <= FULL * 0.04 &&
		floorMatch &&
		blowsCount &&
		returnsOk &&
		menuOk &&
		// Cuts out of rhythm are dull: hammering alone may never reach him.
		(isMashing || maxDmg > 0)
	return {
		ok,
		row: {
			'boss dmg': `${Math.round(maxDmg)} (±${Math.round(dmgSpread)})`,
			'boss err m': `${round(share(bossErrors, 0.5), 2)} / ${round(share(bossErrors, 0.95), 2)}`,
			'blows: nudged, hit, undone, parried, opened': `${sum(p => p.nudges)}, ${hits}, ${undone}, ${parries}, ${opens}`,
			'down s': lay.map(ms => round(ms / 1000)).join(' '),
			floor: floorMatch ? 'synced' : 'MISMATCH',
			'msg, KB/s': `${round(game.network.count / each, 0)}, ${round(game.network.bytes / 1024 / each, 1)}`,
			ok: ok ? 'pass' : 'FAIL',
			'own jumps': ownJumps,
			'peer err m': `${round(share(peerErrors, 0.5), 2)} / ${round(share(peerErrors, 0.95), 2)}`,
			seats: `${seats}/${live.length}`,
			'script ms/s': round(
				live.reduce((s, p) => s + p.script, 0) /
					Math.max(
						0.1,
						live.reduce((s, p) => s + p.frames / 60, 0)
					),
				1
			)
		}
	}
}

const filter = process.argv[2]?.toLowerCase()
const rows = {}
let failures = 0
for (const [name, spec] of Object.entries(CASES)) {
	if (filter && !name.toLowerCase().includes(filter)) continue
	const result = runCase(name, spec, Number(process.argv[3] ?? 11))
	rows[name] = result.row
	if (!result.ok) failures += 1
}
console.table(rows)
if (failures > 0) process.exitCode = 1
