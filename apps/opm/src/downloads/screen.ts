import {Array, Duration, Effect, Function, Number, Option, Predicate, Record, Schema, Stream, Struct} from 'effect'

import {Command, Component} from 'effect/ui'

import {ChapterKey} from '#chapters/contract.ts'
import type {Model} from '#chapters/screen.ts'
import {PageDevice} from '#chapters/shared.ts'

export const PageLocation = {index: Schema.Natural, renderer: Schema.Natural, src: Schema.String}

// A page or cover that did not come: `waits` before it is asked for again, `asked` since, `missing` once it was asked for often enough, or `gone` as its host says it does not have it.
export class Lost extends Schema.Class<Lost, {readonly brand: unique symbol}>('opm/Lost')({
	chapter: ChapterKey,
	state: Schema.Literals(['asked', 'gone', 'missing', 'waits']),
	// How often it failed since somebody last asked.
	times: Schema.Natural,
	// Whether the server was told, so it looks for another.
	told: Schema.Boolean
}) {}

// How long each failure is left alone before the picture is asked for again. After the last it is missing.
const WAITS = Array.map([1, 5, 25], Duration.seconds)

export const WaitToRetry = Command.make('Opm/WaitToRetry', {args: {times: Schema.Natural}}, request =>
	Effect.sleep(WAITS[Number.decrement(request.times)] ?? Duration.zero)
)

// A cover is also its chapter's first page, so what fails for one while the other waits counts once.
export function pictureLost(model: Model, picture: {chapter: ChapterKey; gone: boolean; src: string}): Model {
	const before = Record.get(model.lost, picture.src)
	if (Option.exists(before, lost => lost.state === 'gone' || (lost.state === 'waits' && !picture.gone))) return model
	const times = Number.increment(Option.match(before, {onNone: Function.constant(0), onSome: Struct.get('times')}))
	const next = times > WAITS.length ? ('missing' as const) : ('waits' as const)
	const lost = Lost.make({
		chapter: picture.chapter,
		state: picture.gone ? 'gone' : next,
		times,
		told: Option.exists(before, Struct.get('told'))
	})
	return {...model, lost: Record.set(model.lost, picture.src, lost)}
}

// A wait is over, unless somebody asked for the picture meanwhile.
export function retried(model: Model, wait: {src: string; times: number}): Model {
	const lost = model.lost[wait.src]
	if (lost?.state !== 'waits' || lost.times !== wait.times) return model
	return {...model, lost: {...model.lost, [wait.src]: Lost.make(Struct.assign(lost, {state: 'asked' as const}))}}
}

// Asks afresh for the pictures somebody wants again, but never for one that is gone.
export function askAgain(model: Model, wanted: (lost: Lost) => boolean): Model {
	return {
		...model,
		lost: Record.map(model.lost, lost =>
			lost.state !== 'gone' && wanted(lost) ? Lost.make(Struct.assign(lost, {state: 'asked' as const, times: 0})) : lost
		)
	}
}

// A page's file on the iPhone, or why there is none.
export function downloadPage(page: {index: number; renderer: number; src: string}) {
	return Effect.serviceOption(PageDevice).pipe(
		Effect.flatMap(Effect.fromOption),
		Effect.flatMap(device => device.open(page.src)),
		Effect.timeout('90 seconds'),
		Effect.match({
			onFailure: error => ({
				gone: Predicate.isTagged(error, 'PageDeviceError') && error.refused,
				uri: Option.none<string>()
			}),
			onSuccess: uri => ({gone: false, uri: Option.some(uri)})
		}),
		Effect.map(found => ({...page, ...found})),
		Stream.fromEffect
	)
}

// A file that did not decode is no page.
export const DropPage = Command.make('Opm/DropPage', {args: {uri: Schema.String}}, request =>
	Effect.serviceOption(PageDevice).pipe(
		Effect.flatMap(Option.match({onNone: () => Effect.void, onSome: device => device.drop(request.uri)})),
		Effect.as(Component.noop)
	)
)

export function pageAspect(width: number, height: number) {
	return height <= 0 ? 0 : width / height
}

// A response that starts but never finishes won't give the reader a load or error event.
export function pageImage(aspects: Stream.Stream<number>) {
	return aspects.pipe(
		Stream.runHead,
		Effect.timeoutOrElse({duration: '90 seconds', orElse: Function.constant(Effect.succeedNone)}),
		Effect.map(Option.getOrElse(Function.constant(0)))
	)
}
