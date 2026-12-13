import {Array, Effect, Function, MutableRef, Option, Schema, Stream, pipe} from 'effect'

import {Component, Mount} from 'effect/ui'

import {ICON_SIZE, Icon} from '@deslop/components/web'
import type {WebHost} from '@deslop/components/web/page'
import {headerActions} from '@deslop/components/web/split'
import {UserId} from '@deslop/runtime/shared/auth'

import {SearchDraft} from './screen.ts'
import type {BrowserParts} from './screen.ts'

const MODES = [
	{id: 'operations', label: 'Operations'},
	{id: 'metrics', label: 'Metrics'},
	{id: 'logs', label: 'Logs'}
] as const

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
							Option.filter(() => draft.value !== ''),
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

const FocusOnOpen = Mount.make('ScopeFocusOnOpen', {}, (node: HTMLElement) =>
	Effect.as(
		Effect.sync(() => {
			// The field takes focus when it opens from the header, never from a reload that restored a search.
			if (node.hasAttribute('data-opened')) node.focus()
		}),
		Component.noop
	)
)

function editing(event: KeyboardEvent) {
	return (
		event.target instanceof HTMLElement &&
		(event.target.isContentEditable || event.target.matches('input, textarea, select'))
	)
}

// `/` opens the search from anywhere outside a field, and the button takes focus back when the search closes.
const SearchShortcut = Mount.make('ScopeSearchShortcut', {}, (button: HTMLElement) => {
	function press(event: KeyboardEvent) {
		if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || editing(event)) return
		event.preventDefault()
		button.click()
	}
	return Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => {
				document.addEventListener('keydown', press)
				return () => document.removeEventListener('keydown', press)
			}),
			() => Effect.never,
			cleanup => Effect.sync(cleanup)
		),
		Component.noop
	)
})

function restore() {
	requestAnimationFrame(() => {
		if (document.activeElement === document.body) document.querySelector<HTMLElement>('.scope-find')?.focus()
	})
}

// Escape in the search closes it, as its close button does.
const EscapeCloses = Mount.make('ScopeEscapeCloses', {}, (form: HTMLElement) =>
	Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => {
				const close = form.querySelector<HTMLElement>('[data-close]')
				close?.addEventListener('click', restore)
				function press(event: KeyboardEvent) {
					if (event.key !== 'Escape') return
					event.preventDefault()
					close?.click()
				}
				form.addEventListener('keydown', press)
				return () => {
					form.removeEventListener('keydown', press)
					close?.removeEventListener('click', restore)
				}
			}),
			() => Effect.never,
			cleanup => Effect.sync(cleanup)
		),
		Component.noop
	)
)

// The header's search, in place of permanent modes: `/` opens it over the list.
export function searchButton(h: WebHost, filter: BrowserParts) {
	return filter
		.open(
			h.button
				.key('search')
				.class('design-control design-icon-control scope-find')
				.attrs({'aria-keyshortcuts': '/', 'aria-label': 'Search (/)', title: 'Search (/)', type: 'button'})
				.onMount(SearchShortcut({})),
			'click'
		)
		.children(Icon(h, 'magnifyingglass', ICON_SIZE))
}

// The compact menu that reaches the metrics and the logs, the one shown checked.
export function viewMenu(h: WebHost, filter: BrowserParts) {
	return headerActions(h, {
		actions: [
			{
				id: 'view',
				label: 'View',
				menu: Array.map(MODES, mode => ({checked: filter.mode === mode.id, id: mode.id, label: mode.label})),
				symbol: 'ellipsis'
			}
		],
		choose: filter.chooseView
	})
}

// The search field, opened from the header, and its close button, which clears it and returns to the operations.
export function searchField(h: WebHost, filter: BrowserParts) {
	return h.form
		.key('search')
		.class('split-add scope-search')
		.attr('role', 'search')
		.on('submit', Function.constUndefined, {preventDefault: 'always'})
		.onMount(EscapeCloses({}))
		.children(
			Icon(h, 'magnifyingglass', ICON_SIZE),
			filter
				.input(h.input, 'input')
				.attrs({
					'aria-label': filter.label,
					autocapitalize: 'none',
					autocomplete: 'off',
					'data-opened': filter.focusOnOpen ? '' : undefined,
					enterkeyhint: 'search',
					placeholder: filter.label,
					spellcheck: 'false',
					type: 'search'
				})
				.onMount(FocusOnOpen({}))
				.value(filter.value),
			filter
				.close(
					h.button
						.class('design-control design-icon-control')
						.attrs({'aria-label': 'Close search', 'data-close': '', title: 'Close search', type: 'button'}),
					'click'
				)
				.children(Icon(h, 'xmark', ICON_SIZE))
		)
}
