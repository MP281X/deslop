import {Array, Function, Option, Predicate, Struct, pipe} from 'effect'

import {swipeRow} from '@deslop/components/native/commands'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState, boardAxis} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {chartCell, list, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'

import {SECTIONS, markOf, shown, symbolOf} from '#inventory/screen.ts'
import {historyCells, momentAt} from '#machine/iphone.ts'
import type {Directory} from '#machine/iphone.ts'
import {MACHINE, cpuBarsOf, cpuLabel, metersOf, readingTime, usageOf} from '#machine/screen.ts'
import type {Moment} from '#machine/screen.ts'

const COLUMNS = {cpu: 52, ram: 78} as const

function figureText(text: string, width: number, options: {readonly accessible: boolean}) {
	return system
		.Text<never>()
		.prop('text', text)
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
			Modifier.cases.monospacedDigit.make({}),
			...(options.accessible
				? [SECONDARY]
				: [
						Modifier.cases.fixedSize.make({horizontal: true}),
						Modifier.cases.frame.make({alignment: Option.some('trailing'), minWidth: Option.some(width)})
					])
		])
}

// A row the list selects by its tag; its divider starts at its name, as in Settings.
function rowModifiers(id: string) {
	return [Modifier.cases.tag.make({tag: id}), Modifier.cases.contentShape.make({shape: 'rectangle'})]
}

// One service: its name and badge, then its CPU and RAM in their columns, or when a job runs next; at accessibility sizes the numbers go under the name.
function serviceRow(app: DeployScreen['list'][number], moment: Option.Option<Moment>, theme: Theme) {
	const usage = usageOf(moment, app.item)
	const mark = markOf(app.title, Option.some(app.item))
	const icon = LogoTile<never>(system, {
		...(Predicate.isNotUndefined(mark) && {pale: mark.pale, source: mark.source}),
		scheme: theme.scheme,
		symbol: symbolOf(app.title),
		tint: iphonePalettes[theme.scheme].ink2
	})
	const name = system
		.Text<never>()
		.prop('text', app.title)
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some('body'), weight: Option.some('medium')}),
			...(theme.large ? Array.empty<Modifier>() : [Modifier.cases.lineLimit.make({limit: 2})])
		])
	const palette = iphonePalettes[theme.scheme]
	// The badge: an SF Symbol and a word or two in the colour of its state, read whole by VoiceOver.
	const badge = Option.getOrUndefined(
		Option.map(app.badge, found => {
			const color = {error: palette.error, quiet: palette.ink2, warning: palette.warning}[found.tone]
			return system
				.Stack<never>()
				.key('badge')
				.prop('spacing', 4)
				.prop('modifiers', [
					Modifier.cases.foregroundStyle.make({style: color}),
					Modifier.cases.accessibilityLabel.make({label: found.label})
				])
				.children(
					system
						.Image<never>()
						.prop('systemName', found.symbol)
						.prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
							Modifier.cases.foregroundStyle.make({style: color})
						]),
					system
						.Text<never>()
						.prop('text', found.text)
						.prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some('subheadline'), weight: Option.some('semibold')}),
							Modifier.cases.lineLimit.make({limit: 1})
						])
				)
		})
	)
	const used = theme.large
		? [figureText(`CPU ${usage.cpu} · RAM ${usage.memory}`, 0, {accessible: true})]
		: [
				figureText(usage.cpu, COLUMNS.cpu, {accessible: false}),
				figureText(usage.memory, COLUMNS.ram, {accessible: false})
			]
	const figures = app.job ? [figureText(app.next, COLUMNS.ram, {accessible: theme.large})] : used
	if (theme.large) {
		return system
			.Column<never>()
			.key(app.id)
			.prop('alignment', 'leading')
			.prop('spacing', 6)
			.prop('modifiers', rowModifiers(app.id))
			.children(system.Stack<never>().prop('spacing', 8).children(icon, name), badge, ...figures)
	}
	return system
		.Stack<never>()
		.key(app.id)
		.prop('spacing', 8)
		.prop('modifiers', rowModifiers(app.id))
		.children(
			icon,
			system.Column<never>().prop('alignment', 'leading').prop('spacing', 3).children(name, badge),
			system.Spacer<never>().prop('minLength', 0),
			...figures
		)
}

// The machine's RAM and disks as two meters, which open the machine's page.
function metersRow(
	machine: NonNullable<Option.Option.Value<DeployScreen['machine']>>,
	moment: Option.Option<Moment>,
	directory: Directory
) {
	const palette = iphonePalettes[directory.theme.scheme]
	const readings = metersOf(machine, moment)
	const meters = Array.map(readings, meter =>
		system
			.Column<never>()
			.key(meter.label)
			.prop('alignment', 'leading')
			.prop('spacing', 6)
			.children(
				system
					.Stack<never>()
					.prop('spacing', 6)
					.children(
						system
							.Text<never>()
							.prop('text', meter.label)
							.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('footnote')}), SECONDARY]),
						system.Spacer<never>().prop('minLength', 0),
						meter.warning &&
							system
								.Image<never>()
								.prop('systemName', 'internaldrive')
								.prop('modifiers', [
									Modifier.cases.font.make({textStyle: Option.some('footnote')}),
									Modifier.cases.foregroundStyle.make({style: palette.warning})
								]),
						system
							.Text<never>()
							.prop('text', meter.value)
							.prop('modifiers', [
								Modifier.cases.font.make({
									textStyle: Option.some('footnote'),
									weight: Option.some(meter.warning ? 'semibold' : 'regular')
								}),
								Modifier.cases.monospacedDigit.make({}),
								...(meter.warning
									? [Modifier.cases.foregroundStyle.make({style: palette.warning})]
									: Array.empty<Modifier>())
							])
					),
				system
					.Progress<never>()
					.prop('value', meter.fraction)
					.prop('modifiers', [Modifier.cases.tint.make({tint: meter.warning ? palette.warning : directory.ink})])
			)
	)
	const label = `${machine.name}: ${pipe(
		readings,
		Array.map(meter => `${meter.label} ${meter.value}`),
		Array.join(', ')
	)}`
	const modifiers = [...rowModifiers(MACHINE), Modifier.cases.accessibilityLabel.make({label})]
	return directory.theme.large
		? system
				.Column<never>()
				.key(MACHINE)
				.prop('alignment', 'leading')
				.prop('spacing', 12)
				.prop('modifiers', modifiers)
				.children(meters)
		: system
				.Stack<never>()
				.key(MACHINE)
				.prop('alignment', 'top')
				.prop('spacing', 22)
				.prop('modifiers', modifiers)
				.children(meters)
}

// The home: the range and the machine's CPU over it, its RAM and disks, then every service with its CPU and RAM in the moment under a finger.
export function home(h: PhoneHost, screen: DeployScreen, directory: Directory, layout: {readonly beside: boolean}) {
	const drawing = Option.map(directory.board, board => ({
		...boardAxis(board, directory.range),
		down: [],
		up: cpuBarsOf(board, directory.ink)
	}))
	const sections = Array.groupBy(screen.list, Struct.get('section'))
	const name = Option.match(screen.machine, {
		onNone: Function.constant('CPU'),
		onSome: machine => `CPU · ${machine.name}`
	})
	return BoardState(h, {
		key: 'board',
		props: {
			first: Option.match(directory.board, {onNone: Function.constant(0), onSome: found => found.first}),
			span: directory.range
		},
		view: state => {
			const moment = Option.flatMap(directory.board, board => momentAt(board, state.slot))
			return list<never>(system, {
				key: 'home',
				rows: [
					...historyCells(screen, directory, {inlineNotice: false}, () =>
						chartCell<never>(system, directory.theme, {
							chart: Option.getOrUndefined(drawing),
							pick: state.pick,
							range: {choose: screen.choose, ranges: TimeFrame.literals, selected: screen.range},
							total: Option.some({
								unit: Option.isSome(state.slot) ? `${name} · ${readingTime(moment)}` : name,
								value: shown(Option.flatMap(moment, Struct.get('cpu')), cpuLabel)
							})
						})
					),
					...Option.toArray(
						Option.map(screen.machine, machine =>
							section<never>(system, 'machine', '', metersRow(machine, moment, directory))
						)
					),
					...Array.map(SECTIONS, title => {
						const apps = sections[title] ?? []
						return (
							Array.isReadonlyArrayNonEmpty(apps) &&
							section<never>(
								system,
								title,
								title === 'Jobs' ? 'Jobs · Next run' : `${title} · CPU / RAM`,
								// Logs and Expose sit under a swipe on the row, so neither needs the detail first.
								Array.map(apps, app =>
									swipeRow<never>(system, {
										actions: app.swipe,
										choose: screen.choose,
										content: serviceRow(app, moment, directory.theme),
										id: app.id,
										tint: iphonePalettes[directory.theme.scheme].ink
									})
								)
							)
						)
					})
				],
				// Beside the open detail, the service it shows is selected before any tap.
				selection: {
					id: shownItem<string>({beside: layout.beside, chosen: screen.selection.id, opensOn: screen.id}),
					select: screen.chosen
				}
			})
		}
	})
}
