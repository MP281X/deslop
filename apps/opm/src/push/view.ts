import {Mount} from '@effect/ui'

import {Effect, Option, Queue, Schema, Stream, pipe} from 'effect'

import {AtomRegistry} from 'effect/reactivity'
import type {NativeModule} from 'expo'
import {requireNativeModule} from 'expo'
import AppState from 'react-native/Libraries/AppState/AppState'

import {observeVisibleActivityTargets} from '@deslop/runtime/client/push'

import {OpmReads} from '#reads'

import {ChapterIdentity} from '#chapters/contract.ts'
import {ChapterBundle, PushError} from '#push/contract.ts'
import {schemeOf} from '#push/shared.ts'

declare class ChapterActivities extends NativeModule<{
	chapterStartToken: (event: {readonly value: unknown} | null) => void
}> {
	readonly bundle: string
	opened(url: string): PromiseLike<void>
}

const activity = requireNativeModule<ChapterActivities>('ChapterActivities')
const bundle = Schema.decodeUnknownSync(ChapterBundle)(activity.bundle)
export const linkScheme = schemeOf(bundle)

export const tokens = Stream.callback<{readonly bundle: ChapterBundle; readonly value: unknown}>(queue =>
	Effect.acquireRelease(
		Effect.sync(() =>
			activity.addListener('chapterStartToken', token => {
				Queue.offerUnsafe(queue, {bundle, value: token?.value})
			})
		),
		listener => Effect.sync(() => listener.remove())
	)
)

const foreground = Stream.callback<boolean>(queue =>
	Effect.acquireRelease(
		Effect.sync(() => {
			const listener = AppState.addEventListener('change', state => {
				Queue.offerUnsafe(queue, state === 'active')
			})
			Queue.offerUnsafe(queue, AppState.currentState === 'active')
			return listener
		}),
		listener => Effect.sync(() => listener.remove())
	)
)

// Only the mounted reader can dismiss an activity, after its visible image loaded.
export const ReaderReady = Mount.makeStream(
	'Opm/ReaderReady',
	{args: {chapter: Schema.UndefinedOr(ChapterIdentity), generation: Schema.Natural}},
	(_node, _initial, changes) =>
		pipe(
			observeVisibleActivityTargets(
				Stream.map(changes, read => {
					if (read.chapter === undefined) return Option.none()
					return Option.some({chapter: read.chapter, generation: read.generation})
				}),
				foreground
			),
			Stream.mapEffect(
				Effect.fnUntraced(function* (read: {chapter: ChapterIdentity; generation: number}) {
					const reads = yield* OpmReads
					const registry = yield* AtomRegistry.AtomRegistry
					if (AppState.currentState !== 'active' || !reads.isSignedIn(registry, read.generation)) return
					const url = `${linkScheme}://chapter/${read.chapter.series}/${read.chapter.number}`
					yield* Effect.ignore(
						Effect.tryPromise({
							catch: cause => PushError.make({cause, message: 'The chapter Live Activity could not be dismissed.'}),
							try: () => activity.opened(url)
						}),
						{log: 'Warn'}
					)
				})
			),
			Stream.drain
		)
)
