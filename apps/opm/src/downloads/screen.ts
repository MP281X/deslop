import {Duration, Effect, Function, HashMap, Number, Option, Predicate, Schema, Stream, pipe} from 'effect'

import {Command, Component} from 'effect/ui'

import type {Model} from '#chapters/screen.ts'
import {PageDevice} from '#chapters/shared.ts'

export const PageLocation = {index: Schema.Natural, renderer: Schema.Natural, src: Schema.String}

// A page that did not come is asked for again after this long, twice as long each time up to the longest.
const FIRST_RETRY = Duration.seconds(1)
const LONGEST_RETRY = Duration.minutes(1)

// The wait before a retry: the first is a second, each next twice as long up to a minute.
function retryDelay(attempt: number) {
	return FIRST_RETRY.pipe(Duration.times(2 ** Number.decrement(attempt)), Duration.min(LONGEST_RETRY))
}

export const WaitToRetry = Command.make('Opm/WaitToRetry', {args: {attempt: Schema.Finite}}, request =>
	Effect.sleep(retryDelay(request.attempt))
)

export const pageRetries = Stream.iterate(1, Number.increment).pipe(
	Stream.map(retryDelay),
	Stream.mapEffect(Effect.sleep)
)

// A page's file on the iPhone, asked for again after each wait until it is there or gone, the first at once unless the last did not decode.
export function downloadPage(page: {attempt: number; index: number; renderer: number; src: string}) {
	return Stream.unwrap(
		Effect.map(
			Effect.serviceOption(PageDevice),
			Option.match({
				onNone: () => Stream.empty,
				onSome: device =>
					Stream.iterate(page.attempt, Number.increment).pipe(
						Stream.mapEffect(attempt =>
							device.open(page.src).pipe(
								Effect.timeout('90 seconds'),
								Effect.match({
									onFailure: error => ({
										refused: Predicate.isTagged(error, 'PageDeviceError') && error.refused,
										uri: Option.none<string>()
									}),
									onSuccess: uri => ({refused: false, uri: Option.some(uri)})
								}),
								Effect.delay(attempt === 0 ? 0 : retryDelay(attempt)),
								Effect.map(found => ({...found, index: page.index, renderer: page.renderer, src: page.src}))
							)
						),
						Stream.takeUntil(found => found.refused || Option.isSome(found.uri))
					)
			})
		)
	)
}

// A file that did not decode is no page.
export const DropPage = Command.make('Opm/DropPage', {args: {uri: Schema.String}}, request =>
	Effect.serviceOption(PageDevice).pipe(
		Effect.flatMap(Option.match({onNone: () => Effect.void, onSome: device => device.drop(request.uri)})),
		Effect.as(Component.noop)
	)
)

export function nativeFile(model: Pick<Model, 'nativeFiles'>, index: number, src: string) {
	return pipe(
		model.nativeFiles,
		HashMap.get(index),
		Option.filter(file => file.src === src)
	)
}

export function pageAspect(width: number, height: number) {
	if (height <= 0) return 0
	return width / height
}

// A response that starts but never finishes won't give the reader a load or error event.
export function pageImage(aspects: Stream.Stream<number>) {
	return aspects.pipe(
		Stream.runHead,
		Effect.timeoutOrElse({duration: '90 seconds', orElse: Function.constant(Effect.succeedNone)}),
		Effect.map(Option.getOrElse(Function.constant(0)))
	)
}
