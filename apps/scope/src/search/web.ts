import {String, Array, Effect, Function, MutableRef, Option, Schema, Stream, pipe} from 'effect'

import {Mount} from 'effect/ui'

import {SearchInput} from '@deslop/components/web/controls'
import type {WebHost} from '@deslop/components/web/page'
import {SEARCH_OR_JUMP} from '@deslop/components/web/shell'
import {UserId} from '@deslop/runtime/shared/auth'

import {SearchDraft} from './screen.ts'
import type {BrowserParts} from './screen.ts'

const KEY = 'scope.search'
export type Saved = typeof Saved.Type
export const Saved = Schema.fromJsonString(Schema.Struct({...SearchDraft.fields, owner: UserId, path: Schema.String}))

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

const storeSearch = Option.liftThrowable((encoded: Option.Option<string>) =>
	Option.match(encoded, {
		onNone: () => sessionStorage.removeItem(KEY),
		onSome: value => sessionStorage.setItem(KEY, value)
	})
)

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
						pipe(
							draft.owner,
							Option.filter(() => !String.isEmpty(draft.value)),
							Option.flatMap(owner => Schema.encodeOption(Saved)({owner, path: location.href, value: draft.value})),
							storeSearch
						)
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

// The bar's search, for the section shown. Escape clears it.
export function searchInput(h: WebHost, filter: BrowserParts) {
	return filter
		.closeKeys(filter.input(SearchInput(h, {label: filter.label, placeholder: SEARCH_OR_JUMP}), 'input'), 'keydown')
		.attr('name', 'search')
		.value(filter.value)
}
