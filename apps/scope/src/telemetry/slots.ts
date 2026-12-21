import {
	Array,
	DateTime,
	Duration,
	Effect,
	Function,
	MutableHashMap,
	MutableHashSet,
	MutableRef,
	Number,
	Option,
	Predicate,
	Schema,
	Struct,
	pipe
} from 'effect'

import type {SqlClient} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

// The journal names what a write touched by the minute.
const MINUTE = 60_000

export type Journal = typeof Journal.Type
export const Journal = Schema.Literals(['metrics', 'traces'])

// One slot to read: its number from the epoch, its start, and its end; the newest has none, so it also holds what a fast clock dates past now.
export type SlotBounds = {readonly at: number; readonly from: DateTime.Utc; readonly until: Option.Option<DateTime.Utc>}

type Held<A> = {readonly open: boolean; readonly value: Option.Option<A>}

type Listeners = MutableHashSet.MutableHashSet<(minutes: readonly number[]) => void>

// The slots of one range as it moves on: read when first needed, read again once written to, and let go when they leave it.
const keptSlots = Effect.fnUntraced(function* <A, E, R, E2>(
	journal: {readonly drained: Effect.Effect<void, E2>; readonly listeners: Listeners},
	slot: number,
	load: (bounds: SlotBounds) => Effect.Effect<A, E, R>
) {
	const held = MutableHashMap.empty<number, Held<A>>()
	const newest = MutableRef.make(Infinity)
	function forget(minutes: readonly number[]) {
		for (const minute of minutes) {
			const start = minute * MINUTE
			// Slots shorter than a minute share it.
			for (const at of Array.range(Math.floor(start / slot), Math.floor((start + Number.decrement(MINUTE)) / slot))) {
				// The newest slot also holds what a fast clock dates past its end.
				MutableHashMap.remove(held, Number.min(at, MutableRef.get(newest)))
			}
		}
	}
	yield* Effect.acquireRelease(
		Effect.sync(() => MutableHashSet.add(journal.listeners, forget)),
		Function.constant(Effect.sync(() => MutableHashSet.remove(journal.listeners, forget)))
	)
	const readSlot = Effect.fnUntraced(function* (at: number, options: {readonly open: boolean}) {
		const found = Option.getOrUndefined(MutableHashMap.get(held, at))
		if (Predicate.isNotUndefined(found) && found.open === options.open && Option.isSome(found.value)) {
			return found.value.value
		}
		// A write that lands while the slot is read takes this claim away, so what was read before it is never kept.
		const claim: Held<A> = {open: options.open, value: Option.none()}
		MutableHashMap.set(held, at, claim)
		const value = yield* load({
			at,
			from: DateTime.makeUnsafe(at * slot),
			until: options.open ? Option.none() : Option.some(DateTime.makeUnsafe(Number.increment(at) * slot))
		})
		if (Option.getOrUndefined(MutableHashMap.get(held, at)) === claim) {
			MutableHashMap.set(held, at, {open: options.open, value: Option.some(value)})
		}
		// A statement holds the event loop, so other requests get their turn between slots.
		yield* Effect.yieldNow
		return value
	})
	return Effect.fnUntraced(function* (first: number, last: number) {
		yield* journal.drained
		MutableRef.set(newest, last)
		for (const at of Array.fromIterable(MutableHashMap.keys(held))) {
			if (!Number.between(at, {maximum: last, minimum: first})) MutableHashMap.remove(held, at)
		}
		// A run that moved to another slot meanwhile would count in both or in neither: slots written to while the range was read are read again, a few times at most under a steady stream of writes.
		return yield* pipe(
			Array.range(first, last),
			Effect.forEach(at => readSlot(at, {open: at === last}), {concurrency: 1}),
			Effect.tap(() => journal.drained),
			Effect.repeat({times: 3, until: () => MutableHashMap.size(held) > last - first})
		)
	})
})

// A range is read slot by slot and each slot is kept, so an update reads the slots a write touched instead of the whole range again. The connection's own temporary triggers name those slots: they see every write, a rollback takes their marks back, and nothing of them is stored.
export const slotJournal = Effect.fn('Slots.slotJournal')(function* (sql: SqlClient.SqlClient, journal: Journal) {
	yield* sql`CREATE TEMP TABLE IF NOT EXISTS slot_writes (
		journal TEXT NOT NULL, minute INTEGER NOT NULL, PRIMARY KEY (journal, minute)
	) WITHOUT ROWID`
	// Written as ON CONFLICT: an upsert that fires a trigger overrules its OR IGNORE.
	if (journal === 'traces') {
		yield* sql`CREATE TEMP TRIGGER IF NOT EXISTS trace_added AFTER INSERT ON main.traces BEGIN
			INSERT INTO slot_writes VALUES ('traces', CAST(new.start / 60000 AS INTEGER)) ON CONFLICT DO NOTHING;
		END`
		yield* sql`CREATE TEMP TRIGGER IF NOT EXISTS trace_removed AFTER DELETE ON main.traces BEGIN
			INSERT INTO slot_writes VALUES ('traces', CAST(old.start / 60000 AS INTEGER)) ON CONFLICT DO NOTHING;
		END`
		yield* sql`CREATE TEMP TRIGGER IF NOT EXISTS trace_changed
			AFTER UPDATE OF start, duration, name, resource, broken, waits, rooted ON main.traces BEGIN
			INSERT INTO slot_writes
			VALUES ('traces', CAST(old.start / 60000 AS INTEGER)), ('traces', CAST(new.start / 60000 AS INTEGER))
			ON CONFLICT DO NOTHING;
		END`
	} else {
		// A late point is also what the next one counts from, and so is one let go.
		yield* sql`CREATE TEMP TRIGGER IF NOT EXISTS point_added AFTER INSERT ON main.metric_points BEGIN
			INSERT INTO slot_writes VALUES ('metrics', CAST(new.time / 60000 AS INTEGER)) ON CONFLICT DO NOTHING;
			INSERT INTO slot_writes
			SELECT 'metrics', CAST(time / 60000 AS INTEGER) FROM metric_points
			WHERE metric = new.metric AND time > new.time ORDER BY time LIMIT 1 ON CONFLICT DO NOTHING;
		END`
		yield* sql`CREATE TEMP TRIGGER IF NOT EXISTS point_removed AFTER DELETE ON main.metric_points BEGIN
			INSERT INTO slot_writes VALUES ('metrics', CAST(old.time / 60000 AS INTEGER)) ON CONFLICT DO NOTHING;
			INSERT INTO slot_writes
			SELECT 'metrics', CAST(time / 60000 AS INTEGER) FROM metric_points
			WHERE metric = old.metric AND time > old.time ORDER BY time LIMIT 1 ON CONFLICT DO NOTHING;
		END`
		yield* sql`CREATE TEMP TRIGGER IF NOT EXISTS point_changed AFTER UPDATE ON main.metric_points BEGIN
			INSERT INTO slot_writes
			SELECT 'metrics', CAST(time / 60000 AS INTEGER) FROM metric_points
			WHERE metric = new.metric AND time >= new.time ORDER BY time LIMIT 2 ON CONFLICT DO NOTHING;
		END`
		// A corrected definition reaches every slot of its series.
		yield* sql`CREATE TEMP TRIGGER IF NOT EXISTS metric_changed AFTER UPDATE ON main.metrics BEGIN
			INSERT INTO slot_writes
			SELECT 'metrics', CAST(time / 60000 AS INTEGER) FROM metric_points WHERE metric = new.id ON CONFLICT DO NOTHING;
		END`
	}
	const drain = SqlSchema.findAll({
		Request: Schema.Void,
		Result: Schema.Struct({minute: Schema.Int}),
		execute: () => sql`DELETE FROM slot_writes WHERE journal = ${journal} RETURNING minute`
	})
	// Draining empties the journal for every range kept, so each hears what any of them drained.
	const listeners: Listeners = MutableHashSet.empty()

	const drained = Effect.uninterruptible(
		Effect.map(drain(), rows => {
			const minutes = Array.map(rows, Struct.get('minute'))
			for (const listener of listeners) listener(minutes)
		})
	)

	// Nobody watching, the journal still empties now and then, so its marks do not pile up.
	yield* drained.pipe(Effect.delay(Duration.hours(1)), Effect.forever, Effect.forkScoped)

	return <A, E, R>(slot: number, load: (bounds: SlotBounds) => Effect.Effect<A, E, R>) =>
		keptSlots({drained, listeners}, slot, load)
})
