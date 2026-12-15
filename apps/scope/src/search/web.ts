import {String, Array, Effect, Function, MutableRef, Option, Schema, Stream, pipe} from 'effect'

import {Mount} from 'effect/ui'

import type {Press, SymbolName} from '@deslop/components/model'
import {ICON_SIZE, Icon} from '@deslop/components/web'
import type {WebHost} from '@deslop/components/web/page'
import {searchField as sharedSearchField} from '@deslop/components/web/split'
import type {NavPage} from '@deslop/components/web/split'
import {UserId} from '@deslop/runtime/shared/auth'

import {ScopeRoute, viewSearch} from '#reads'

import {SearchDraft} from './screen.ts'
import type {BrowserParts} from './screen.ts'

const MODES = [
	{id: 'operations', label: 'Operations', symbol: 'square.grid.2x2'},
	{id: 'logs', label: 'Logs', symbol: 'doc.text'},
	{id: 'metrics', label: 'Metrics', symbol: 'waveform.path.ecg'}
] as const satisfies readonly {id: string; label: string; symbol: SymbolName}[]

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

// The header's search, in place of permanent modes: `/` opens it over the list, and it takes focus back when the search closes.
export function searchButton(h: WebHost, filter: BrowserParts) {
	return filter
		.open(
			h.button
				.key('search')
				.class('design-control design-icon-control')
				.attrs({'aria-keyshortcuts': '/', 'aria-label': 'Search (/)', title: 'Search (/)', type: 'button'}),
			'click'
		)
		.children(Icon(h, 'magnifyingglass', ICON_SIZE))
}

// The app's pages in the sidebar: each view of the list, the open one current, opened in place.
export function viewPages(route: ScopeRoute, filter: BrowserParts) {
	return Array.map(
		MODES,
		mode =>
			({
				count: Option.none(),
				current: filter.mode === mode.id,
				href: ScopeRoute.print(ScopeRoute.Home({search: viewSearch(route.search, mode.id)})),
				label: mode.label,
				mark: Option.none(),
				press: Option.some(((el, event) => filter.changeMode(el, event, mode.id)) satisfies Press),
				share: Option.none(),
				symbol: Option.some(mode.symbol),
				tint: Option.none()
			}) satisfies NavPage
	)
}

// The search field in the header, the shared one with its mark inside it. Escape closes it.
export function searchField(h: WebHost, filter: BrowserParts) {
	return sharedSearchField(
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

// The one control that clears the search and returns to the operations, where the search button stood.
export function closeButton(h: WebHost, filter: BrowserParts) {
	return filter
		.close(
			h.button
				.key('search-close')
				.class('design-control design-icon-control')
				.attrs({'aria-label': 'Close search', title: 'Close search', type: 'button'}),
			'click'
		)
		.children(Icon(h, 'xmark', ICON_SIZE))
}
