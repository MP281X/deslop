import {Array, Cause, Effect, Function, Option, Predicate, Schema, Stream, flow, pipe} from 'effect'

import {Subscription} from 'effect/ui'

import {countOf} from '@deslop/components/format'
import {DeleteFailure, UNDO_SHOWN} from '@deslop/components/undo'
import type {DeletedRow, Deletion, Deletions} from '@deslop/components/undo'

import {WriteError} from './protocol.ts'

// Why a delete or its Undo failed, in words and for what the screen does next.
export class DeleteProblem extends Schema.Class<DeleteProblem, {readonly brand: unique symbol}>(
	'runtime/DeleteProblem'
)({kind: DeleteFailure, text: Schema.String}) {}

// Runs a delete, or its Undo, and answers with what went wrong, if anything. It waits well within the time the server keeps what was deleted, so an Undo that waited for its delete still finds it; `unsure` says what to do about one that never answered.
export function deleteOutcome(unsure: string) {
	return flow(
		Function.identity<Effect.Effect<boolean, unknown>>,
		Effect.timeoutOrElse({
			duration: '15 seconds',
			orElse: () => WriteError.make({cause: 'timeout', message: unsure, outcome: 'uncertain'})
		}),
		Effect.matchCause({
			onFailure: cause => {
				const error = Cause.squash(cause)
				const lost = Option.liftPredicate(error, Schema.is(WriteError))
				const unanswered = Option.exists(lost, found => found.outcome === 'uncertain')
				return Option.some(
					DeleteProblem.make({
						kind: Option.match(lost, {
							onNone: Function.constant('refused' as const),
							onSome: () => (unanswered ? 'unsure' : 'unsent')
						}),
						text: !unanswered && Predicate.isError(error) ? error.message : unsure
					})
				)
			},
			onSuccess: Option.none<DeleteProblem>
		})
	)
}

// Tells the screen when the Undo on offer runs out, counted anew from each delete that joins it.
export function undoEnding<M>(state: Deletions<DeletedRow>, expired: (attempt: number) => M) {
	return Option.toArray(
		Option.map(Array.last(state.offered), attempt =>
			Subscription.make('undo', attempt, offered =>
				Stream.fromEffect(Effect.as(Effect.sleep(UNDO_SHOWN), expired(offered)))
			)
		)
	)
}

// What an offered Undo says: what went, by its name or, of several, by how many, or, offered again after it failed, why.
export function undoText<Row extends DeletedRow>(
	items: Array.NonEmptyReadonlyArray<Deletion<Row>>,
	options: {
		readonly problem: Option.Option<string>
		readonly title: (row: Row) => string
		// What they are called, one and several, such as note and notes.
		readonly words: readonly [one: string, several: string]
	}
) {
	return pipe(
		options.problem,
		Option.filter(() => Array.every(items, item => item.stage === 'unsure')),
		Option.getOrElse(() =>
			items.length === 1
				? `Deleted “${options.title(Array.headNonEmpty(items).row)}”`
				: `Deleted ${countOf(items.length, ...options.words)}`
		)
	)
}
