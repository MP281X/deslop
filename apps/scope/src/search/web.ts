import {Array, Effect, Function, MutableRef, Option, Schema, Stream, pipe} from 'effect'

import {Mount} from 'effect/ui'

import {UserId} from '@deslop/runtime/shared/auth'

import {SearchDraft} from './screen.ts'

const KEY = 'scope.search'
type Saved = typeof Saved.Type
const Saved = Schema.fromJsonString(Schema.Struct({...SearchDraft.fields, owner: UserId, path: Schema.String}))

// A reload stays in the same tab. Consume the filter once, without putting log text into a link or retaining any rows.
export function reloadSearch() {
	return pipe(
		Option.liftThrowable(() => {
			const stored = sessionStorage.getItem(KEY)
			sessionStorage.removeItem(KEY)
			return stored
		})(),
		Option.flatMap(Schema.decodeUnknownOption(Saved)),
		Option.filter(
			saved =>
				saved.path === location.href &&
				Array.some(
					performance.getEntriesByType('navigation'),
					entry => entry instanceof PerformanceNavigationTiming && entry.type === 'reload'
				)
		)
	)
}

export const SaveSearch = Mount.makeStream(
	'ScopeSaveSearch',
	{args: {...SearchDraft.fields, owner: Schema.OptionFromUndefinedOr(UserId)}},
	(_node: unknown, initial, changes) =>
		Stream.scoped(
			Stream.unwrap(
				Effect.gen(function* () {
					const latest = MutableRef.make(initial)
					function save() {
						const draft = MutableRef.get(latest)
						Option.liftThrowable(() => {
							if (draft.mode === 'operations' && draft.value === '') return sessionStorage.removeItem(KEY)
							Option.match(draft.owner, {
								onNone: () => sessionStorage.removeItem(KEY),
								onSome: owner =>
									sessionStorage.setItem(
										KEY,
										Schema.encodeSync(Saved)({mode: draft.mode, owner, path: location.href, value: draft.value})
									)
							})
						})()
					}
					yield* Effect.acquireRelease(
						Effect.sync(() => addEventListener('pagehide', save)),
						Function.constant(Effect.sync(() => removeEventListener('pagehide', save)))
					)
					return Stream.drain(Stream.map(changes, next => MutableRef.set(latest, next)))
				})
			)
		)
)
