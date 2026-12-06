import {Array, Boolean, Function, Match, Option, Predicate, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {sectionRows} from '@deslop/components/components'
import type {Components} from '@deslop/components/components'
import type {PaneLeaf, Press, Selection, SheetOptions} from '@deslop/components/model'
import {palettes} from '@deslop/components/styles'

import type {DeployScreen} from '#app'

import type {InventoryItem} from './contract.ts'
import {SECTIONS, markOf} from './screen.ts'
import {workloadName} from './shared.ts'

import {menuItems} from '#app-detail/screen.ts'
import {MACHINE} from '#machine/screen.ts'
import type {WebProcessHistoryOptions} from '#process-history/web.ts'

export type WebHost = Html.H<never>
export type WebLeaf = PaneLeaf<View.Input<never>>
export type SiteRow = NonNullable<DeployScreen['detail']>['exposures'][number]
export type SheetCommon = {
	readonly dismiss: DeployScreen['dismiss']
	readonly label: string
	readonly open: boolean
	readonly pending: boolean
	readonly toolbar: SheetOptions<WebLeaf>['toolbar']
}

// What the web draws with: the shared drawings and the ones only it has.
export type WebUi = Components<WebHost, WebLeaf, View.Content<never>> & {
	processHistory: (host: WebHost, options: WebProcessHistoryOptions) => WebLeaf
	site: (host: WebHost, site: SiteRow, open: (url: string) => Press) => WebLeaf
}

// A titled group of rows, omitted when empty.
export const webSection = sectionRows<WebHost, WebLeaf, View.Content<never>>

// A row's logo chip: our own app's icon, else the brand of the program it runs; a white mark gets a dark backing on a light chip.
export function cover(host: WebHost, ui: WebUi, item: InventoryItem, size?: number) {
	const mark = markOf(workloadName(item), item)
	if (mark?.pixel === true) return ui.chip(host, {image: {pixel: true, source: mark.source}, size})
	const source = Option.getOrUndefined(
		Option.map(Option.fromUndefinedOr(mark), entry =>
			Boolean.match(entry.pale, {
				onFalse: () => entry.source,
				onTrue: () =>
					`data:image/svg+xml;charset=utf-8,${encodeURIComponent(
						`<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><style>:root{color-scheme:light dark}rect{fill:light-dark(${palettes.light.ink},transparent)}</style><rect width="48" height="48" rx="10"/><image href="${entry.source}" width="48" height="48" preserveAspectRatio="xMidYMid meet"/></svg>`
					)}`
			})
		)
	)

	return ui.chip(host, {
		...Option.match(Option.fromUndefinedOr(source), {
			onNone: () => ({text: '›_'}),
			onSome: image => ({image: {pixel: false, source: image}})
		}),
		size
	})
}

export function rowActions(screen: DeployScreen, app: DeployScreen['list'][number]) {
	return Option.getOrUndefined(Option.map(app.menu, menu => ({choose: screen.choose, items: menuItems(menu)})))
}

// The inventory's rows: the machine, the services with problems and the rest by section.
export function listRows(
	host: WebHost,
	screen: DeployScreen & {readonly searching?: boolean},
	active: Selection['id'],
	roomy: boolean,
	ui: WebUi
) {
	function row(app: DeployScreen['list'][number]) {
		return ui.row(host, {
			actions: rowActions(screen, app),
			active: app.id === active,
			cover: cover(host, ui, app.item),
			href: screen.href(app.id),
			item: app,
			motionKey: app.id,
			select: screen.selection.select,
			status: Boolean.match(app.problem === undefined && app.item.running && !app.job, {
				onFalse: Function.constUndefined,
				onTrue: () => ({label: 'Running', presentation: 'led', tone: 'success'})
			}),
			...Boolean.match(app.job, {
				onFalse: () => ({
					trailing: ui.metric(host, {
						trend: {duration: screen.duration, now: screen.now, readings: app.readings},
						value: app.trailing,
						wide: roomy
					})
				}),
				onTrue: () => ({})
			})
		})
	}
	const problems = Array.filter(screen.list, app => app.item.health !== 'quiet')
	const sections = pipe(
		screen.list,
		Array.filter(app => app.item.health === 'quiet'),
		Array.groupBy(app => app.section)
	)
	const rows = [
		...Option.match(Option.fromUndefinedOr(screen.machine), {
			onNone: Array.empty<WebLeaf>,
			onSome: machine =>
				webSection(host, ui, 'machine', '', [
					ui.row(host, {
						active: active === MACHINE,
						cover: ui.chip(host, {symbol: 'cpu'}),
						href: screen.href(MACHINE),
						item: {id: MACHINE, line: machine.memory, title: machine.name, trailing: machine.cpu},
						motionKey: MACHINE,
						select: screen.selection.select,
						trailing: ui.metric(host, {
							trend: {duration: screen.duration, now: screen.now, readings: machine.readings},
							value: machine.cpu,
							wide: roomy
						})
					})
				])
		}),
		...webSection(host, ui, 'problems', '', Array.map(problems, row)),
		...Array.flatMap(SECTIONS, title => webSection(host, ui, title, title, Array.map(sections[title] ?? [], row)))
	]
	if (Array.isReadonlyArrayEmpty(screen.list)) {
		if (screen.machine !== undefined) return rows
		return [
			...rows,
			ui.notice(
				host,
				Boolean.match(screen.searching === true, {
					onFalse: Function.constant('No apps'),
					onTrue: Function.constant('No matches')
				})
			)
		]
	}
	return rows
}

// The sheet that shows an app's logs or why an action failed.
export function actionSheet(
	host: WebHost,
	ui: WebUi,
	dialog: Exclude<NonNullable<DeployScreen['dialog']>, {readonly _tag: 'Expose'}>,
	common: SheetCommon
) {
	if (Predicate.isTagged(dialog, 'Logs')) {
		// A progress while it loads, notes for none and for a failed read, else the log itself.
		const body = pipe(
			Match.value(dialog.state),
			Match.when('loading', () => host.progress.attr('aria-label', dialog.text)),
			Match.when('failed', () => host.p.attr('role', 'alert').children(dialog.text)),
			Match.when('empty', () => ui.notice(host, dialog.text)),
			Match.orElse(() => ui.logs(host, dialog.text))
		)
		return {...common, actions: ui.view(host, {}, []), body, height: 0.72}
	}
	return {
		...common,
		actions: ui.view(host, {}, []),
		body: ui.paragraph(host, dialog.text, true),
		height: ui.regularSheetHeight
	}
}
