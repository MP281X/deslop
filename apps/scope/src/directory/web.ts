import {Array, Boolean, Effect, Function, Option, Schema, Stream, String} from 'effect'

import {Mount} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import type {Selection} from '@deslop/components/model'

import type {ScopeScreen} from '#app'

import {sourceFilters} from './screen.ts'

import {sourceMark} from '#activity/screen.ts'
import type {WebUi} from '#list/web.ts'
import {problemDot} from '#operations/screen.ts'

// The app filter scrolls sideways: bring the chosen chip into view, including a deep link's once the apps arrive.
function revealActiveApp(node: HTMLElement) {
	node.querySelector('[aria-pressed="true"]')?.scrollIntoView({block: 'nearest', inline: 'nearest'})
}

const RevealActiveApp = Mount.makeStream(
	'RevealScopeApp',
	{args: {count: Schema.Int, id: Schema.optional(Schema.String)}},
	(node: HTMLElement, _initial, changes) =>
		Stream.drain(
			Stream.concat(
				Stream.fromEffect(Effect.sync(() => revealActiveApp(node))),
				Stream.map(changes, () => revealActiveApp(node))
			)
		)
)

// The apps below the list, each a chip with its mark.
export function appFilter(host: Html.H<never>, screen: ScopeScreen) {
	const filters = sourceFilters(screen)
	return host.div
		.attrs({'aria-label': 'Apps', role: 'group'})
		.class('design-app-filter')
		.onMount(RevealActiveApp({count: filters.length, id: screen.directorySource}))
		.children(
			Array.map(filters, app => {
				const mark = sourceMark(app.name)
				return app
					.press(host.button, 'click')
					.key(app.id)
					.class('design-control')
					.attrs({
						'aria-label': app.name,
						'aria-pressed': Boolean.match(app.active, {
							onFalse: Function.constant('false' as const),
							onTrue: Function.constant('true' as const)
						}),
						title: app.name,
						type: 'button'
					})
					.children(
						Boolean.match(mark === undefined, {
							onFalse: () => host.img.attrs({alt: '', height: '18', src: mark, width: '18'}),
							onTrue: () => app.name
						})
					)
			})
		)
}

// One row per operation, a hover naming its failure.
export function operationList(
	host: Html.H<never>,
	ui: WebUi,
	screen: ScopeScreen,
	operations: ScopeScreen['operations'],
	activeId: Selection['id']
) {
	return ui.view(
		host,
		{key: 'operations'},
		Array.map(operations, row =>
			host.div
				.key(row.item.id)
				.attr('title', Boolean.match(row.failed, {onFalse: () => row.item.title, onTrue: () => row.hint}))
				.children(
					ui.row(host, {
						active: row.item.id === activeId,
						item: {...row.item, line: '', ...problemDot(row.failed, '')},
						...Option.match(Option.fromUndefinedOr(sourceMark(row.key.app)), {
							onNone: () => ({cover: ui.chip(host, {text: String.toUpperCase(String.slice(row.key.app, 0, 1))})}),
							onSome: source => ({logo: source})
						}),
						select: screen.selection.select
					})
				)
		)
	)
}
