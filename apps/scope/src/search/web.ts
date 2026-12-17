import {String, Array, Effect, Function, MutableRef, Option, Schema, Stream, pipe} from 'effect'

import {Mount} from 'effect/ui'

import type {Press} from '@deslop/components/model'
import {Search} from '@deslop/components/web/controls'
import type {WebHost} from '@deslop/components/web/page'
import {UserId} from '@deslop/runtime/shared/auth'

import {ScopeRoute, viewSearch} from '#reads'

import {MODES, SearchDraft} from './screen.ts'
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

// The views in the sidebar's foot: the logs and the metrics, each with its own search.
export function viewLinks(route: ScopeRoute, filter: BrowserParts) {
	return Array.map(MODES, mode => ({
		current: filter.mode === mode.id,
		href: ScopeRoute.print(ScopeRoute.Home({search: viewSearch(route.search, mode.id)})),
		id: mode.id,
		label: mode.label,
		press: ((el, event) => filter.changeMode(el, event, mode.id)) satisfies Press,
		symbol: mode.symbol
	}))
}

// The search field in the list's bar, its glass inside it. Escape closes it.
export function searchField(h: WebHost, filter: BrowserParts) {
	return Search(
		h,
		filter
			.closeKeys(filter.input(h.input, 'input'), 'keydown')
			.key('search')
			.attrs({
				'aria-label': filter.label,
				autocapitalize: 'none',
				autocomplete: 'off',
				enterkeyhint: 'search',
				placeholder: filter.label,
				spellcheck: 'false',
				type: 'search'
			})
			.value(filter.value)
	)
}
