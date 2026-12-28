// Between the shared world and Dev mode's own: who is asked while one plays, and the way there and back.
import type {MutableRef} from 'effect'
import {Array, Effect, Function, Number, Option, Predicate} from 'effect'

import type {FriendsSession} from './play.ts'

import type {Result} from '#dev/bench.ts'
import type {Practice} from '#dev/practice.ts'
import type {Shapes} from '#dev/shapes.ts'
import type {Edges} from '#hands/glass.ts'
import {hand} from '#menu/settings.ts'
import type {Sheet} from '#menu/sheet.ts'
import type {RenderStateOptions} from '#render/engine.ts'
import {staged} from '#render/hour.ts'

// Milliseconds the friends' server has to seat him again before the page says what is wrong with it.
const PATIENCE = 4000

type Room = {readonly practice: Practice; readonly shapes: Shapes}

export class Door {
	private readonly friends: MutableRef.MutableRef<Option.Option<FriendsSession>>
	private room = Option.none<Room>()
	// Since when he waits for his seat among friends.
	private left = Option.none<number>()

	constructor(friends: MutableRef.MutableRef<Option.Option<FriendsSession>>) {
		this.friends = friends
	}

	get line() {
		return Option.match(this.room, {
			onNone: () => this.friends.current,
			onSome: room => Option.some<FriendsSession>(room.practice)
		})
	}

	enter(options: {
		readonly bytes: ArrayBuffer
		readonly measured: (results: readonly Result[]) => void
		readonly seconds: () => number
		readonly sheet: Sheet
	}) {
		return Effect.gen({self: this}, function* () {
			const [practice, pages, shapes] = yield* Effect.all(
				[
					Effect.promise(() => import('#dev/practice.ts')),
					Effect.promise(() => import('#dev/pages.ts')),
					Effect.promise(() => import('#dev/shapes.ts'))
				],
				{concurrency: 'unbounded'}
			)
			const friends = Option.getOrUndefined(this.friends.current)
			// Whoever turns round on his way back begins anew.
			if (Option.isSome(this.left)) this.shut()
			if (Predicate.isUndefined(friends) || Option.isSome(this.room)) return
			const me = Option.getOrUndefined(Array.findFirst(friends.standing(), one => one.nth === 0))
			const room = {
				practice: new practice.Practice(options.bytes, friends, {colour: me?.colour ?? 0, seconds: options.seconds()}),
				shapes: new shapes.Shapes()
			}
			friends.rest({on: true})
			this.left = Option.none()
			this.room = Option.some(room)
			options.sheet.extend(
				Option.some(
					pages.pagesOf(room.practice, {
						leave: () => {
							this.leave(options.sheet)
						},
						measure: () => {
							options.sheet.fold(Option.none())
							room.practice.measure(results => {
								options.sheet.fold(Option.some('world'))
								options.measured(results)
							})
						}
					})
				)
			)
		})
	}

	leave(sheet: Sheet) {
		if (Option.isSome(this.left)) return
		this.left = Option.some(performance.now())
		Option.map(this.room, room => {
			room.practice.stop()
		})
		sheet.extend(Option.none())
		Option.map(this.friends.current, friends => {
			friends.rest({on: false})
		})
	}

	// He plays on in Dev mode until he has a seat again.
	watch() {
		Option.map(Option.all([this.left, this.friends.current]), pair => {
			if (pair[1].lost() && !pair[1].full() && performance.now() - pair[0] < PATIENCE) return
			this.shut()
		})
	}

	private shut() {
		Option.map(this.room, room => {
			room.shapes.remove()
		})
		this.room = Option.none()
		this.left = Option.none()
		staged.current = Option.none()
	}

	// The picture begins anew, and with it the shared world.
	readonly closed = Effect.sync(() => {
		this.close()
	})
	private close() {
		if (Option.isNone(this.room)) return
		this.shut()
		hand.dev = false
		Option.map(this.friends.current, friends => {
			friends.rest({on: false})
		})
	}

	// Metres of the camera behind him.
	get length() {
		return (
			5.5 *
			2 **
				Option.match(this.room, {
					onNone: Function.constant(0),
					onSome: room => Number.decrement(2 * room.practice.levels.distance)
				})
		)
	}

	// Where the camera looks while the benchmark holds it.
	get gaze() {
		return Option.flatMap(this.room, room => room.practice.gaze)
	}

	// Which play this is, for whoever compares what plays cost.
	get mode() {
		return Option.match(this.room, {
			onNone: Function.constant('friends'),
			onSome: room => (room.practice.measuring ? 'benchmark' : 'dev')
		})
	}

	// What the picture just drawn has cost, in milliseconds.
	spent(cost: {readonly graphics: number; readonly work: number}) {
		Option.map(this.room, room => {
			room.practice.spent(cost)
		})
	}

	get look() {
		return (
			Option.exists(this.room, room => room.practice.shows.ink) ? {flip: true, red: 1, style: 0} : {}
		) satisfies RenderStateOptions
	}

	shapes(edges: Edges, view: Float32Array<ArrayBuffer>) {
		Option.map(this.room, room => {
			room.shapes.draw(room.practice, edges, view)
		})
	}
}
