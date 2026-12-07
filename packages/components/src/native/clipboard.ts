import {Effect, Filter, Function, MutableRef, Option, Queue, Schema, Semaphore, Stream} from 'effect'

import {Alert, AppState} from 'react-native'

import {ClipboardCheckError, ClipboardMetadata, inspectClipboard} from '#src/shared/clipboard.ts'
import type {ClipboardOffer, ClipboardRevision} from '#src/shared/clipboard.ts'

export function clipboardRevision(
	call: (classify: boolean, ...answered: [] | [string]) => PromiseLike<unknown>
): ClipboardRevision {
	return (classify, answered) =>
		Effect.flatMap(
			Effect.tryPromise({
				catch: cause => ClipboardCheckError.make({cause: Option.some(cause), message: 'The clipboard could not be checked.'}),
				try: () =>
					Option.match(answered, {onNone: () => call(classify), onSome: id => call(classify, id)})
			}),
			reply =>
				Effect.mapError(Schema.decodeUnknownEffect(ClipboardMetadata)(reply), cause =>
					ClipboardCheckError.make({cause: Option.some(cause), message: 'iOS did not return clipboard metadata.'})
				)
		)
}

export type ClipboardOffers<A, E> = (
	generation: number,
	active: () => boolean
) => Stream.Stream<Effect.Effect<Option.Option<A>, E>>

const foreground = Stream.callback<void>(queue =>
	Effect.acquireRelease(
		Effect.sync(() => {
			const listener = AppState.addEventListener('change', state => {
				if (state === 'active') Queue.offerUnsafe(queue, undefined)
			})
			if (AppState.currentState === 'active') Queue.offerUnsafe(queue, undefined)
			return listener
		}),
		listener => Effect.sync(() => listener.remove())
	)
)

export function clipboardOffers<A, E>(
	options: Omit<ClipboardOffer<A, E>, 'ask'> & {
		readonly confirm: string
		readonly modal?: Semaphore.Semaphore
		readonly question: (kind: Parameters<ClipboardOffer<A, E>['ask']>[0]) => string
	}
): ClipboardOffers<A, E> {
	const modal = options.modal ?? Semaphore.makeUnsafe(1)
	const previous = MutableRef.make(0)
	const offer: ClipboardOffer<A, E> = {
		...options,
		ask: kind => {
			const title = options.question(kind)

			return Effect.uninterruptible(
				Effect.callback<boolean>(resume => {
					Alert.alert(title, undefined, [
						{
							onPress: () => {
								resume(Effect.succeed(false))
							},
							style: 'cancel',
							text: 'Not Now'
						},
						{
							onPress: () => {
								resume(Effect.succeed(true))
							},
							text: options.confirm
						}
					])
				})
			)
		}
	}
	return (generation, active) =>
		foreground.pipe(
			Stream.mapEffect(() =>
				Effect.catch(
					modal.withPermit(
						Effect.gen(function* () {
							if (AppState.currentState !== 'active' || !active()) return Option.none()
							const checked = yield* inspectClipboard(offer, active, {
								accountChanged: MutableRef.get(previous) !== generation
							})
							if (active()) MutableRef.set(previous, generation)
							// Check once more on this wake if the user replaced the offered copy.
							if (checked.changed) {
								return Option.fromUndefinedOr((yield* inspectClipboard(offer, active, {accountChanged: false})).result)
							}
							return Option.fromUndefinedOr(checked.result)
						})
					),
					error => Effect.as(Effect.logWarning(error.message), Option.none())
				)
			),
			Stream.filterMap(Filter.fromPredicateOption(Function.identity))
		)
}
