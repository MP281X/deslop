import {
	Array,
	Cache,
	DateTime,
	Duration,
	Effect,
	HashSet,
	Option,
	Predicate,
	Queue,
	Ref,
	Schema,
	Stream,
	Struct,
	Tuple
} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {Apns} from '@deslop/runtime/server/apns'
import {everySoOften} from '@deslop/runtime/server/rounds'
import {ApnsAnswer} from '@deslop/runtime/shared/apns'

import {ChannelId, Retirement} from './contract.ts'
import {contentState} from './running.ts'

import {PushError} from '#push/contract.ts'
import {asPushError, asPushReadError, asPushSaveError} from '#push/server.ts'

// A channel written down before its start is sent was never retired, so it carries the epoch where a retired one carries the time it was; that tells it from a started channel whose end Apple took, whose activity may be gone.
export const UNSTARTED = DateTime.makeUnsafe(0)

export type RetryKey = typeof RetryKey.Type
export const RetryKey = Schema.Tuple([Schema.Literals(['refresh', 'retire']), ChannelId])

// `signedIn` lets go of the phones that signed out, which leaves their channels nothing to say.
export const retirements = Effect.fn('Retirements.retirements')(function* (
	signedIn: Effect.Effect<unknown, PushError>
) {
	const apns = yield* Apns
	const sql = yield* SqlClient.SqlClient
	// Push rounds can wake repeatedly for the same flight. A failed target waits from the answer, not the round's start.
	const retries = yield* Cache.make<RetryKey, void>({capacity: 1024, lookup: () => Effect.void, timeToLive: '1 minute'})
	const listRetirements = SqlSchema.findAll({
		Request: Schema.Void,
		Result: Retirement,
		execute: () => sql`SELECT * FROM ${sql(Retirement.table)} ORDER BY retiredAt`
	})
	const findRetirement = SqlSchema.findOneOption({
		Request: ChannelId,
		Result: Retirement,
		execute: channel => sql`SELECT * FROM ${sql(Retirement.table)} WHERE channel = ${channel}`
	})
	// A channel that never started has no content to end; one that started and was ended is retired, with or without its activity.
	const findUnstarted = SqlSchema.findOneOption({
		Request: Schema.String,
		Result: Retirement,
		execute: bundle => sql`
				SELECT * FROM ${sql(Retirement.table)}
				WHERE bundle = ${bundle} AND props IS NULL AND retiredAt = ${DateTime.toEpochMillis(UNSTARTED)}
				LIMIT 1
			`
	})
	const endSent = SqlSchema.void({
		Request: ChannelId,
		execute: channel => sql`UPDATE ${sql(Retirement.table)} SET props = NULL WHERE channel = ${channel}`
	})
	const forgetRetirement = SqlSchema.void({
		Request: ChannelId,
		execute: channel => sql`DELETE FROM ${sql(Retirement.table)} WHERE channel = ${channel}`
	})
	const recordRetirement = SqlSchema.void({
		Request: Retirement.insert,
		execute: row => sql`INSERT INTO ${sql(Retirement.table)} ${sql.insert(row)} ON CONFLICT (channel) DO NOTHING`
	})
	// Signals that a retirement was written; signals sent while the worker is busy make one more pass, not one each.
	const retiring = yield* Queue.sliding<void>(1)
	const wake = Queue.offer(retiring, undefined)
	// Channels whose start is in flight, which the worker leaves to it; known in memory only, so after a crash the worker deletes them.
	const starting = yield* Ref.make(HashSet.empty<ChannelId>())
	// The end goes first; the retirement is forgotten only after Apple deleted the channel or answered that it never will, so a throttled answer or a restart leaves it for the next pass, and an end Apple accepted is sent again when Trips stops before it saved that it was sent.
	const retire = Effect.fnUntraced(
		function* (retirement: Retirement, now: DateTime.Utc) {
			if (yield* Cache.has(retries, Tuple.make('retire', retirement.channel))) return false
			if (Option.isSome(retirement.props)) yield* signedIn
			const props = Option.getOrUndefined(
				Option.flatMap(yield* asPushReadError(findRetirement(retirement.channel)), Struct.get('props'))
			)
			if (Predicate.isNotUndefined(props)) {
				const answer = yield* apns.broadcast(
					retirement.bundle,
					retirement.channel,
					{
						'content-state': yield* contentState(retirement.channel, props),
						'dismissal-date': DateTime.toEpochSeconds(DateTime.subtractDuration(now, Duration.seconds(1))),
						event: 'end',
						timestamp: DateTime.toEpochSeconds(now)
					},
					10,
					now
				)
				if (ApnsAnswer.isAnyOf(['Refused', 'Retry'])(answer)) {
					return yield* PushError.make({
						cause: Option.some(answer),
						message: 'Apple did not accept the Live Activity end.'
					})
				}
				if (ApnsAnswer.isAnyOf(['Accepted'])(answer)) yield* asPushSaveError(endSent(retirement.channel))
				// A dead channel or permanently invalid end has no end still to send; try its delete.
			}
			const deleted = yield* asPushError('Apple was not asked to delete the Live Activity channel.')(
				apns.deleteChannel(retirement.bundle, retirement.channel)
			)
			if (ApnsAnswer.isAnyOf(['Refused', 'Retry'])(deleted)) {
				return yield* PushError.make({
					cause: Option.some(deleted),
					message: 'Apple did not delete the Live Activity channel.'
				})
			}
			yield* asPushSaveError(forgetRetirement(retirement.channel))
			return true
		},
		(effect, retirement) =>
			Effect.tapError(effect, () => Cache.set(retries, Tuple.make('retire', retirement.channel), undefined))
	)

	// A channel whose start is in flight is that start's until it saves the activity or fails.
	const retireUnlessStarting = Effect.fnUntraced(
		function* (listed: Retirement, now: DateTime.Utc) {
			if (HashSet.has(yield* Ref.get(starting), listed.channel)) return false
			// Read again, since the start may have saved the channel as an activity after the list was read.
			const current = yield* asPushReadError(findRetirement(listed.channel))
			return Option.isSome(current) && (yield* retire(current.value, now))
		},
		Effect.catch(error => Effect.as(Effect.logWarning('A Live Activity channel was not retired', error), false))
	)

	// Claims every pending retirement at start, after each signal, and each minute for the answers Apple asked to retry.
	yield* everySoOften(
		'Activities.retire',
		{every: '1 minute', failed: 'The Live Activity retirements could not be read', when: Stream.fromQueue(retiring)},
		Effect.gen(function* () {
			if (!apns.enabled) return false
			const now = yield* DateTime.now
			return Array.contains(
				yield* Effect.forEach(
					yield* asPushReadError(listRetirements()),
					retirement => retireUnlessStarting(retirement, now),
					{concurrency: 1}
				),
				true
			)
		})
	)

	return {findUnstarted, forgetRetirement, recordRetirement, retries, starting, wake}
})
