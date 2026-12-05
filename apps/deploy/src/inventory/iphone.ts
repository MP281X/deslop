import {Array, Boolean, Function, Option, Predicate, String, pipe} from 'effect'

import type {SparklineOptions} from '@deslop/components/components'
import {destructiveConfirmation} from '@deslop/components/components'
import type {Selection} from '@deslop/components/model'
import {Sparkline} from '@deslop/components/native/chart'
import {hosted, systemRow} from '@deslop/components/native/expo-ui'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {Row} from '@deslop/components/native/swipe'
import type {Scheme} from '@deslop/components/styles'
import {palettes} from '@deslop/components/styles'

import type {DeployScreen} from '#app'

import type {InventoryItem} from './contract.ts'
import {SECTIONS, markOf} from './screen.ts'
import {workloadName} from './shared.ts'

import {menuItems} from '#app-detail/screen.ts'
import {MACHINE} from '#machine/screen.ts'
import {phoneSection} from '#metrics/iphone.ts'
import type {PhoneHost, PhoneLeaf, PhoneUi, SheetCommon} from '#metrics/iphone.ts'

// A figure keeps one line, shrinking before it wraps in a narrow list column.
function figure(system: ExpoUi, text: string, textStyle: string) {
	return system
		.Text<never>()
		.prop('text', text)
		.prop('modifiers', [
			{$type: 'font', textStyle},
			{$type: 'lineLimit', limit: 1, reservesSpace: false},
			{$type: 'minimumScaleFactor', factor: 0.6}
		])
}

// A row's logo chip: our own app's icon, else the brand of the program it runs; a white mark gets a dark backing on a light chip.
export function cover(host: PhoneHost, ui: PhoneUi, item: InventoryItem, size?: number) {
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
	return Option.getOrUndefined(
		Option.map(app.menu, menu => ({
			choose: screen.choose,
			items: menuItems(menu),
			swipe: Option.getOrUndefined(menu.swipe)
		}))
	)
}

function trend(
	host: PhoneHost,
	system: ExpoUi,
	options: SparklineOptions,
	scheme: Scheme,
	width: number,
	height: number
) {
	return hosted(
		host,
		system,
		Sparkline(host, {...options, hue: 'deploy'}, scheme).style({height, overflow: 'hidden', width}),
		width
	)
}

// The iPhone's inventory: the machine, the services with problems and the rest by section; a service's CPU is a pill beside its memory, the worker's its CPU and trend.
export function inventoryRows(
	host: PhoneHost,
	screen: DeployScreen & {readonly searching?: boolean},
	base: PhoneUi,
	layout: {readonly active: Selection['id']; readonly roomy: boolean; readonly scheme: Scheme; readonly system: ExpoUi}
) {
	const active = layout.active
	const roomy = layout.roomy
	const scheme = layout.scheme
	const system = layout.system
	const ui: PhoneUi = {
		...base,
		metric: (nativeHost, value) => {
			const [memory, cpu] = String.split(value.value, '\n')
			if (cpu === undefined) return base.metric(nativeHost, value)
			return system.Stack<never>().children(
				value.wide === true && value.trend !== undefined && trend(nativeHost, system, value.trend, scheme, 54, 28),
				system
					.Column<never>()
					.prop('alignment', 'trailing')
					.children(
						figure(system, memory, 'subheadline'),
						system
							.Text<never>()
							.prop('text', cpu)
							.prop('modifiers', [
								{$type: 'font', textStyle: 'caption', weight: 'semibold'},
								{$type: 'lineLimit', limit: 1, reservesSpace: false},
								{$type: 'padding', horizontal: 6, vertical: 2},
								{
									$type: 'background',
									shape: 'capsule',
									style: {color: `${palettes[scheme].accent.deploy}22`, type: 'color'}
								}
							])
					)
			)
		},
		notice: (_nativeHost, text) => system.Unavailable<never>().prop('title', text).prop('systemImage', 'tray'),
		row: (nativeHost, entry) =>
			systemRow(
				nativeHost,
				system,
				Boolean.match(entry.item.id === MACHINE && screen.machine !== undefined, {
					onFalse: () => Row(nativeHost, entry, palettes[scheme].accent.deploy, scheme, 'list'),
					onTrue: () =>
						system.Stack<never>().children(
							system
								.Column<never>()
								.prop('alignment', 'leading')
								.children(
									figure(system, entry.item.title, 'subheadline'),
									system
										.Stack<never>()
										.prop('alignment', 'firstTextBaseline')
										.prop('spacing', 4)
										.children(
											figure(system, entry.item.trailing ?? '—', 'largeTitle'),
											figure(system, 'CPU', 'caption')
										),
									figure(system, entry.item.line, 'caption')
								),
							system.Spacer<never>(),
							screen.machine !== undefined &&
								trend(
									nativeHost,
									system,
									{duration: screen.duration, hue: 'deploy', now: screen.now, readings: screen.machine.readings},
									scheme,
									Boolean.match(roomy, {onFalse: Function.constant(72), onTrue: Function.constant(138)}),
									48
								)
						)
				}),
				entry,
				true
			).key(entry.item.id),
		section: (_host, title, content) => system.Section<never>().prop('title', title).children(content),
		view: (_host, section, children) =>
			system
				.Slot<never>()
				.key(section.key ?? 'section')
				.prop('name', 'content')
				.children(...children)
	}
	function row(app: DeployScreen['list'][number]) {
		return ui.row(host, {
			actions: rowActions(screen, app),
			active: app.id === active,
			cover: cover(host, ui, app.item),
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
			onNone: Array.empty<PhoneLeaf>,
			onSome: machine =>
				phoneSection(host, ui, 'machine', '', [
					ui.row(host, {
						active: active === MACHINE,
						cover: ui.chip(host, {symbol: 'cpu'}),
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
		...phoneSection(host, ui, 'problems', '', Array.map(problems, row)),
		...Array.flatMap(SECTIONS, title => phoneSection(host, ui, title, title, Array.map(sections[title] ?? [], row)))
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
	host: PhoneHost,
	screen: DeployScreen,
	ui: PhoneUi,
	dialog: Exclude<NonNullable<DeployScreen['dialog']>, {readonly _tag: 'Expose'}>,
	common: SheetCommon
) {
	if (Predicate.isTagged(dialog, 'Stop')) {
		return {
			...common,
			...destructiveConfirmation(host, ui, {
				action: 'Stop',
				confirm: screen.confirm,
				dismiss: common.dismiss,
				label: common.label,
				message: dialog.text,
				pending: dialog.pending,
				pendingLabel: 'Stopping…'
			}),
			height: ui.regularSheetHeight
		}
	}
	return {
		...common,
		actions: ui.view(host, {}, []),
		body: pipe(
			dialog,
			Predicate.isTagged('Logs'),
			Boolean.match({onFalse: () => ui.paragraph(host, dialog.text, true), onTrue: () => ui.logs(host, dialog.text)})
		),
		height: pipe(
			dialog,
			Predicate.isTagged('Logs'),
			Boolean.match({onFalse: Function.constant(ui.regularSheetHeight), onTrue: Function.constant(0.72)})
		)
	}
}
