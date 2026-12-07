import {Array, Function, Match, Option, Predicate, pipe} from 'effect'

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
import type {ProcessHistoryOptions} from '#processes/screen.ts'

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
	processHistory: (host: WebHost, options: ProcessHistoryOptions) => WebLeaf
	site: (host: WebHost, site: SiteRow, open: (url: string) => Press) => WebLeaf
}

// A titled group of rows, omitted when empty.
export const webSection = sectionRows<WebHost, WebLeaf, View.Content<never>>

// A row's logo chip: our own app's icon, else the brand of the program it runs; a white mark gets a dark backing on a light chip.
export function cover(host: WebHost, ui: WebUi, item: InventoryItem, options: {readonly size?: number} = {}) {
	const mark = markOf(workloadName(item), Option.some(item))
	if (mark?.pixel === true) return ui.chip(host, {image: {pixel: true, source: mark.source}, size: options.size})
	const source = Option.getOrUndefined(
		Option.map(Option.fromUndefinedOr(mark), entry =>
			entry.pale
				? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
						`<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><style>:root{color-scheme:light dark}rect{fill:light-dark(${palettes.light.ink},transparent)}</style><rect width="48" height="48" rx="10"/><image href="${entry.source}" width="48" height="48" preserveAspectRatio="xMidYMid meet"/></svg>`
					)}`
				: entry.source
		)
	)

	return ui.chip(host, {
		...Option.match(Option.fromUndefinedOr(source), {
			onNone: () => ({text: '›_'}),
			onSome: image => ({image: {pixel: false, source: image}})
		}),
		size: options.size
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
	layout: {readonly roomy: boolean},
	ui: WebUi
) {
	function row(app: DeployScreen['list'][number]) {
		return ui.row(host, {
			actions: rowActions(screen, app),
			active: Option.contains(active, app.id),
			cover: cover(host, ui, app.item),
			href: screen.href(app.id),
			item: app,
			motionKey: app.id,
			select: screen.selection.select,
			status:
				Option.isNone(app.problem) && app.item.running && !app.job
					? {label: 'Running', presentation: 'led', tone: 'success'}
					: undefined,
			...(app.job
				? {}
				: {
						trailing: ui.metric(host, {
							trend: {duration: screen.duration, now: screen.now, readings: app.readings},
							value: Option.getOrElse(app.trailing, Function.constant('')),
							wide: layout.roomy
						})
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
		...Option.match(screen.machine, {
			onNone: Array.empty<WebLeaf>,
			onSome: machine =>
				webSection(host, ui, 'machine', '', [
					ui.row(host, {
						active: Option.contains(active, MACHINE),
						cover: ui.chip(host, {symbol: 'cpu'}),
						href: screen.href(MACHINE),
						item: {
							id: MACHINE,
							line: machine.memory,
							overline: Option.none(),
							problem: Option.none(),
							summary: Option.none(),
							title: machine.name,
							trailing: Option.some(machine.cpu)
						},
						motionKey: MACHINE,
						select: screen.selection.select,
						trailing: ui.metric(host, {
							trend: {duration: screen.duration, now: screen.now, readings: machine.readings},
							value: machine.cpu,
							wide: layout.roomy
						})
					})
				])
		}),
		...webSection(host, ui, 'problems', '', Array.map(problems, row)),
		...Array.flatMap(SECTIONS, title => webSection(host, ui, title, title, Array.map(sections[title] ?? [], row)))
	]
	if (Array.isReadonlyArrayEmpty(screen.list)) {
		if (Option.isSome(screen.machine)) return rows
		return [...rows, ui.notice(host, screen.searching === true ? 'No matches' : 'No apps', Option.none())]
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
			Match.when('empty', () => ui.notice(host, dialog.text, Option.none())),
			Match.orElse(() => ui.logs(host, dialog.text))
		)
		return {...common, actions: ui.view(host, {}, []), body, height: 0.72}
	}
	return {
		...common,
		actions: ui.view(host, {}, []),
		body: ui.paragraph(host, dialog.text, true),
		height: Option.getOrUndefined(ui.regularSheetHeight)
	}
}
