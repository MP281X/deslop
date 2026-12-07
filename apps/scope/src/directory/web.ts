import {Array, Effect, Option, Schema, Stream, String, pipe} from 'effect'

import {Mount} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import type {Selection} from '@deslop/components/model'
import {LogoTile} from '@deslop/components/web/tile'
import {inZone} from '@deslop/runtime/shared/format'

import type {ScopeScreen} from '#app'

import {sourceFilters} from './screen.ts'

import {appTextColor, sourceMark} from '#activity/screen.ts'
import type {WebUi} from '#list/web.ts'
import {problemDot} from '#operations/screen.ts'
import type {BrowserParts} from '#search/screen.ts'

// The app filter scrolls sideways: bring the chosen chip into view, including a deep link's once the apps arrive.
function revealActiveApp(node: HTMLElement) {
	node.querySelector('[aria-pressed="true"]')?.scrollIntoView({block: 'nearest', inline: 'nearest'})
}

const RevealActiveApp = Mount.makeStream(
	'RevealScopeApp',
	{args: {count: Schema.Int, id: Schema.OptionFromOptional(Schema.String)}},
	(node: HTMLElement, _initial, changes) =>
		Stream.drain(
			Stream.concat(
				Stream.fromEffect(Effect.sync(() => revealActiveApp(node))),
				Stream.map(changes, () => revealActiveApp(node))
			)
		)
)

// An app's colour in both schemes, for its tile.
function appTint(screen: ScopeScreen, name: string) {
	const apps = Array.map(screen.apps, app => app.name)
	return `light-dark(${appTextColor('light', name, apps)}, ${appTextColor('dark', name, apps)})`
}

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
						'aria-pressed': app.active ? ('true' as const) : ('false' as const),
						title: app.name,
						type: 'button'
					})
					.children(
						app.id === 'all-apps'
							? app.name
							: LogoTile(host, {
									...Option.match(Option.fromUndefinedOr(mark), {onNone: () => ({}), onSome: source => ({source})}),
									symbol: 'terminal',
									tint: appTint(screen, app.name)
								})
					)
			})
		)
}

// The log results, or the operations that match.
function matchingRows(
	host: Html.H<never>,
	ui: WebUi,
	screen: ScopeScreen,
	list: {
		readonly empty: ReturnType<WebUi['empty']>
		readonly filter: BrowserParts
		readonly operations: ScopeScreen['operations']
		readonly query: string
	},
	activeId: Selection['id']
) {
	if (list.filter.logs) {
		if (list.query === '') return ui.notice(host, 'Search log text', Option.none())
		if (list.filter.failed) return ui.notice(host, 'Couldn’t search logs', Option.some(screen.retry))
		if (list.filter.loading) return ui.skeleton(host)
		if (Array.isReadonlyArrayEmpty(list.filter.rows)) return ui.notice(host, 'No matching logs', Option.none())
		return Array.map(list.filter.rows, row =>
			ui.row(host, {
				active: false,
				href: Option.getOrUndefined(Option.map(row.trace, trace => screen.links.log(trace, row.span))),
				item: {
					id: `log:${row.id}`,
					line: pipe(
						[
							inZone(row.time, 'millisecond'),
							row.level,
							Option.match(row.spanName, {onNone: () => row.operation, onSome: name => `${name} · ${row.operation}`})
						],
						Array.filter(String.isNonEmpty),
						Array.join(' · ')
					),
					overline: Option.none(),
					problem: Option.none(),
					summary: Option.none(),
					title: row.message,
					trailing: Option.none()
				},
				select: (el, event) =>
					Option.match(row.trace, {
						onNone: () => list.filter.inspect(el, event, Option.some(row)),
						onSome: trace => screen.logTarget(el, event, trace, row.span)
					})
			})
		)
	}
	if (Array.isReadonlyArrayEmpty(list.operations)) return list.empty
	// One row per operation, a link, the failure it names in its line.
	return ui.view(
		host,
		{key: 'operations'},
		Array.map(list.operations, row =>
			ui.row(host, {
				active: Option.contains(activeId, row.item.id),
				cover: LogoTile(host, {
					...Option.match(Option.fromUndefinedOr(sourceMark(row.key.app)), {
						onNone: () => ({}),
						onSome: source => ({source})
					}),
					symbol: 'terminal',
					tint: appTint(screen, row.key.app)
				}),
				href: screen.links.operation(row.key),
				item: {...row.item, problem: problemDot(row.hint, {failed: row.failed})},
				select: screen.selection.select
			})
		)
	)
}

// The rows of the list: the opened operation's runs, each a link to its trace, the log results, or the operations that match.
export function listRows(
	host: Html.H<never>,
	ui: WebUi,
	screen: ScopeScreen,
	list: {
		readonly empty: ReturnType<WebUi['empty']>
		readonly filter: BrowserParts
		readonly operations: ScopeScreen['operations']
		readonly query: string
	}
) {
	return (activeId: Selection['id']) =>
		pipe(
			screen.operationHeading,
			Option.filter(() => screen.depth > 0),
			Option.map(heading => [
				ui.headline(host, {
					line: `${heading.app} · ${heading.side} · ${heading.runsLabel} · ${heading.failuresLabel}`,
					title: heading.name
				}),
				ui.view(
					host,
					{key: 'runs'},
					Array.map(screen.runs, item =>
						ui.row(host, {
							active: item.id === screen.activeTrace,
							href: screen.links.run(item.id),
							item,
							select: screen.selection.select
						})
					)
				)
			]),
			Option.getOrElse(() => matchingRows(host, ui, screen, list, activeId))
		)
}
