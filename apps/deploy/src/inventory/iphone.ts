import {Array, Function, Match, Option, Predicate, String, pipe} from 'effect'

import type {Selection, SheetOptions} from '@deslop/components/model'
import {systemRow} from '@deslop/components/native/expo-ui'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {systemText} from '@deslop/components/native/recycled'
import {Row} from '@deslop/components/native/swipe'
import {LogoTile} from '@deslop/components/native/tile'
import type {Scheme} from '@deslop/components/styles'
import {palettes} from '@deslop/components/styles'

import type {DeployScreen} from '#app'

import type {InventoryItem} from './contract.ts'
import {SECTIONS, markOf, symbolOf} from './screen.ts'
import {workloadName} from './shared.ts'

import {menuItems} from '#app-detail/screen.ts'
import {MACHINE} from '#machine/screen.ts'
import {phoneSection} from '#metrics/iphone.ts'
import type {PhoneHost, PhoneLeaf, PhoneUi, SheetCommon} from '#metrics/iphone.ts'

// A row's logo on the neutral tile: our own app's icon, else the brand of the program it runs, else a symbol.
export function cover(system: ExpoUi, scheme: Scheme, item: InventoryItem) {
	const name = workloadName(item)
	const mark = markOf(name, Option.some(item))
	return LogoTile<never>(system, {
		...(mark !== undefined && {pale: mark.pale, source: mark.source}),
		scheme,
		symbol: symbolOf(name),
		tint: palettes[scheme].secondary
	})
}

export function rowActions(screen: DeployScreen, app: DeployScreen['list'][number]) {
	return Option.getOrUndefined(Option.map(app.menu, menu => ({choose: screen.choose, items: menuItems(menu)})))
}

// The iPhone's inventory: the machine, the services with problems and the rest by section; each on a logo tile with its memory and CPU on one line.
export function inventoryRows(
	host: PhoneHost,
	screen: DeployScreen & {readonly searching?: boolean},
	base: PhoneUi,
	layout: {readonly active: Selection['id']; readonly scheme: Scheme; readonly system: ExpoUi}
) {
	const active = layout.active
	const scheme = layout.scheme
	const system = layout.system
	const ui: PhoneUi = {
		...base,
		metric: (_nativeHost, value) =>
			system
				.Text<never>()
				.prop('text', String.replace(value.value, '\n', ' · '))
				.prop('modifiers', [
					{$type: 'font', textStyle: 'subheadline'},
					{$type: 'lineLimit', limit: 1, reservesSpace: false},
					{$type: 'minimumScaleFactor', factor: 0.6}
				]),
		notice: (_nativeHost, text) => system.Unavailable<never>().prop('title', text).prop('systemImage', 'tray'),
		row: (nativeHost, entry) =>
			systemRow(
				nativeHost,
				system,
				Row(nativeHost, entry, palettes[scheme].accent.deploy, scheme, Option.some('list'), Option.none()),
				entry,
				{inList: true}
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
			active: Option.contains(active, app.id),
			cover: cover(system, scheme, app.item),
			item: app,
			motionKey: app.id,
			select: screen.selection.select,
			status:
				Option.isNone(app.problem) && app.item.running && !app.job
					? {label: 'Running', presentation: 'led', tone: 'success'}
					: undefined,
			...(app.job ? {} : {trailing: ui.metric(host, {value: Option.getOrElse(app.trailing, Function.constant(''))})})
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
			onNone: Array.empty<PhoneLeaf>,
			onSome: machine =>
				phoneSection(host, ui, 'machine', '', [
					ui.row(host, {
						active: Option.contains(active, MACHINE),
						cover: LogoTile<never>(system, {scheme, symbol: 'cpu', tint: palettes[scheme].secondary}),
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
						trailing: ui.metric(host, {value: machine.cpu})
					})
				])
		}),
		...phoneSection(host, ui, 'problems', '', Array.map(problems, row)),
		...Array.flatMap(SECTIONS, title => phoneSection(host, ui, title, title, Array.map(sections[title] ?? [], row)))
	]
	if (Array.isReadonlyArrayEmpty(screen.list)) {
		if (Option.isSome(screen.machine)) return rows
		return [...rows, ui.notice(host, screen.searching === true ? 'No matches' : 'No apps', Option.none())]
	}
	return rows
}

// The sheet that shows an app's logs or why an action failed.
export function actionSheet(
	host: PhoneHost,
	ui: PhoneUi,
	system: ExpoUi,
	dialog: Exclude<NonNullable<DeployScreen['dialog']>, {readonly _tag: 'Expose'}>,
	common: SheetCommon
): SheetOptions<PhoneLeaf> {
	if (Predicate.isTagged(dialog, 'Logs')) {
		return {
			...common,
			actions: ui.view(host, {}, []),
			body: pipe(
				Match.value(dialog.state),
				Match.when('loading', () =>
					system
						.Column<never>()
						.key('loading')
						.prop('spacing', 12)
						.children(system.Progress<never>(), systemText<never>(system, dialog.text, 'subheadline'))
				),
				Match.when('failed', () =>
					system
						.Unavailable<never>()
						.prop('title', 'Couldn’t load logs')
						.prop('description', dialog.text)
						.prop('systemImage', 'exclamationmark.triangle')
				),
				Match.when('empty', () =>
					system.Unavailable<never>().prop('title', dialog.text).prop('systemImage', 'doc.text')
				),
				Match.orElse(() => ui.logs(host, dialog.text))
			),
			height: 0.72
		}
	}
	return {
		...common,
		actions: ui.view(host, {}, []),
		body: ui.paragraph(host, dialog.text, true),
		height: Option.getOrUndefined(ui.regularSheetHeight)
	}
}
