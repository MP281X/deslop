import type {Native} from '@effect/ui-native'

import {Array, Option, Predicate} from 'effect'

import {
	buttonStyle,
	dynamicTypeSize,
	font,
	foregroundStyle,
	frame,
	lineLimit,
	listRowBackground,
	listRowInsets,
	listStyle,
	monospacedDigit,
	tint
} from '@expo/ui/swift-ui/modifiers'
import type {View} from 'effect/ui'

import {Beside} from './beside.ts'
import type {ExpoUi} from './expo-ui.ts'
import type {Modifier, SwiftUIPropsEncoded} from './host.ts'
import {MirrorChart} from './mirror.ts'
import type {MirrorOptions} from './mirror.ts'
import {rangePicker, signOutOf, withProfile, withoutAccount} from './navigation.ts'
import {searchable} from './search-binding.ts'
import type {SearchOptions} from './search-binding.ts'
import {packageView} from './swift-view.ts'
import {toolbarControl} from './toolbar-control.ts'
import type {SwiftUIViewsEncoded} from './view-props.ts'

import type {Press, ToolbarOptions} from '#src/shared/model.ts'

export type Content<M> = Native.NoTextInput<M>
export type Leaf<M> = Exclude<Content<M>, readonly unknown[]>
export type ButtonElement<M> = Native.ViewElement<
	M,
	never,
	Record<string, unknown>,
	string,
	SwiftUIPropsEncoded<SwiftUIViewsEncoded['Button']>
>

const FILL = frame({maxHeight: Infinity, maxWidth: Infinity})
const SECONDARY = foregroundStyle({style: 'secondary', type: 'hierarchical'})

// How a pane's read stands: waiting for its first answer, failed with nothing to show, or ready.
export type PaneRead = {
	readonly loading: boolean
	readonly problem: Option.Option<string>
	// Whether asking again can help; a refusal cannot.
	readonly retry: boolean
}

export const READY: PaneRead = {loading: false, problem: Option.none(), retry: false}

// A grouped list's section: an optional header over its rows.
export function section<M>(ui: ExpoUi, key: string, title: string, rows: Content<M>) {
	return ui
		.Section<M>()
		.key(key)
		.prop('title', title === '' ? undefined : title)
		.children(ui.Slot<M>().prop('name', 'content').children(rows))
}

// A system row: its mark, its name in the colour of its state, at most one number, and at most one action. It is the system's labelled content, so the number sits trailing in the secondary colour and moves under the name at accessibility text sizes, as in Settings.
export function row<M>(
	ui: ExpoUi,
	options: {
		readonly action?: Leaf<M> | undefined
		readonly color?: string | undefined
		readonly id: string
		readonly mark?: Leaf<M> | undefined
		readonly mono?: boolean | undefined
		readonly name: string
		readonly value?: string | undefined
	}
) {
	return ui
		.Labeled<M>()
		.key(options.id)
		.prop('modifiers', [
			{$type: 'tag', tag: options.id},
			{$type: 'contentShape', shape: 'rectangle'}
		])
		.children(
			ui
				.Slot<M>()
				.prop('name', 'label')
				.children(
					ui
						.Stack<M>()
						.prop('spacing', 12)
						.children(
							options.mark,
							ui
								.Text<M>()
								.prop('text', options.name)
								.prop('modifiers', [
									font({design: options.mono === true ? 'monospaced' : 'default', textStyle: 'body'}),
									...(options.color === undefined ? Array.empty<Modifier>() : [foregroundStyle(options.color)])
								])
						)
				),
			ui
				.Slot<M>()
				.prop('name', 'content')
				.children(
					options.value !== undefined &&
						options.value !== '' &&
						ui.Text<M>().prop('text', options.value).prop('modifiers', [monospacedDigit()]),
					options.action
				)
		)
}

// A row's one action, the system's prominent button in the app's hue, such as Sign In.
export function rowAction<M>(
	ui: ExpoUi,
	options: {readonly disabled: boolean; readonly hue: string; readonly label: string},
	press: (el: ButtonElement<M>) => Leaf<M>
) {
	return press(
		ui
			.Button<M>()
			.prop('label', options.label)
			.prop('modifiers', [
				{$type: 'disabled', disabled: options.disabled},
				buttonStyle('borderedProminent'),
				{$type: 'buttonBorderShape', shape: 'capsule'},
				{$type: 'controlSize', size: 'small'},
				tint(options.hue),
				{$type: 'fixedSize', horizontal: true}
			])
	)
}

// A row that opens something outside the list, such as a note's post: the whole row is the system's button, its name in the label colour.
export function linkRow<M>(ui: ExpoUi, options: Parameters<typeof row<M>>[1], open: (el: ButtonElement<M>) => Leaf<M>) {
	return open(
		ui
			.Button<M>()
			.key(options.id)
			.prop('modifiers', [foregroundStyle({style: 'primary', type: 'hierarchical'})])
			// The row opens, never selects: it carries no selection tag.
			.children(row(ui, options).prop('modifiers', [{$type: 'contentShape', shape: 'rectangle'}]))
	)
}

// The range as the system's segmented control, a row of its own above the chart.
export function rangeRow<M>(ui: ExpoUi, options: Parameters<typeof rangePicker<M>>[1]) {
	return section<M>(
		ui,
		'range',
		'',
		ui
			.Group<M>()
			.prop('modifiers', [listRowBackground('#00000000'), listRowInsets({bottom: 0, leading: 0, top: 0, trailing: 0})])
			.children(rangePicker<M>(ui, options))
	)
}

// The one chart over the range, under its total when it has one, such as `7.1M tokens`.
export function chartCell<M>(
	ui: ExpoUi,
	options: {
		readonly chart: MirrorOptions
		readonly height?: number
		readonly pick: View.Part<string, [event: string]>
		readonly total: Option.Option<{readonly unit: string; readonly value: string}>
	}
) {
	return section<M>(
		ui,
		'chart',
		'',
		ui
			.Column<M>()
			.key('chart')
			.prop('alignment', 'leading')
			.prop('spacing', 8)
			.children(
				...Option.toArray(
					Option.map(options.total, total =>
						ui
							.Stack<M>()
							.prop('spacing', 4)
							.children(
								ui
									.Text<M>()
									.prop('text', total.value)
									.prop('modifiers', [font({textStyle: 'headline'}), monospacedDigit()]),
								ui
									.Text<M>()
									.prop('text', total.unit)
									.prop('modifiers', [font({textStyle: 'body'}), SECONDARY])
							)
					)
				),
				ui
					.Column<M>()
					// The axis labels stop growing where they would overlap.
					.prop('modifiers', [frame({height: options.height ?? 150}), dynamicTypeSize({max: 'xxxLarge'})])
					.children(MirrorChart<M>({...options.chart, whole: true}, options.pick))
			)
	)
}

// One column of the split: its title, its toolbar, and its read state or content.
export type ColumnOptions<M> = {
	readonly content: () => Leaf<M>
	readonly read: PaneRead
	// A line under an inline title, such as a key's masked value.
	readonly subtitle?: string | undefined
	readonly title: string
	readonly toolbar?: ToolbarOptions | undefined
}

function column<M>(
	ui: ExpoUi,
	pane: ColumnOptions<M>,
	place: {readonly large: boolean; readonly profile: Option.Option<Leaf<M>>; readonly retry: Press}
) {
	// The pane's one state: a centred spinner, Apple's empty-state view with one Retry, or the content.
	const content = Option.match(pane.read.problem, {
		onNone: () => (pane.read.loading ? ui.Progress<M>().prop('modifiers', [FILL]) : pane.content()),
		onSome: problem =>
			ui
				.Unavailable<M>()
				.prop('title', problem)
				.prop('systemImage', 'exclamationmark.triangle')
				.prop('modifiers', [FILL])
				.children(
					pane.read.retry &&
						ui
							.Slot<M>()
							.prop('name', 'actions')
							.children(
								place.retry(
									ui
										.Button<M>()
										.prop('label', 'Retry')
										.prop('modifiers', [buttonStyle('bordered')]),
									'buttonPress'
								)
							)
				)
	})
	const toolbar = withoutAccount(Option.fromUndefinedOr(pane.toolbar))
	const actions = Option.match(toolbar, {onNone: Array.empty, onSome: found => found.actions})
	const subtitle = Option.fromUndefinedOr(pane.subtitle)
	const titledContent = ui
		.Group<M>()
		.prop('modifiers', [
			{$type: 'navigationTitle', title: pane.title},
			{$type: 'navigationBarTitleDisplayMode', displayMode: place.large ? 'large' : 'inline'}
		])
		.children(content)
	if (Option.isNone(place.profile) && Array.isReadonlyArrayEmpty(actions) && Option.isNone(subtitle)) {
		return titledContent
	}
	return ui.Toolbar<M>().children(
		titledContent,
		ui
			.Slot<M>()
			.prop('name', 'content')
			.children(
				...Option.toArray(
					Option.map(subtitle, line =>
						ui
							.Slot<M>()
							.key('principal')
							.prop('name', 'item')
							.prop('extraProps', {placement: 'principal'})
							.children(
								ui
									.Column<M>()
									.prop('spacing', 0)
									.children(
										ui
											.Text<M>()
											.prop('text', pane.title)
											.prop('modifiers', [font({textStyle: 'headline'}), lineLimit(1)]),
										ui
											.Text<M>()
											.prop('text', line)
											.prop('modifiers', [font({textStyle: 'caption'}), SECONDARY, lineLimit(1)])
									)
							)
					)
				),
				...Option.toArray(
					Option.map(place.profile, avatar =>
						ui
							.Slot<M>()
							.key('profile')
							.prop('name', 'item')
							.prop('extraProps', {placement: 'topBarTrailing'})
							.children(avatar)
					)
				),
				...Option.match(toolbar, {
					onNone: Array.empty,
					onSome: found =>
						Array.map(found.actions, action =>
							ui
								.Slot<M>()
								.key(action.id)
								.prop('name', 'item')
								.prop('extraProps', {placement: 'topBarTrailing'})
								.children(toolbarControl<M>(ui, action, found.choose, {neutral: true}))
						)
				})
			)
	)
}

// The grouped list a column scrolls, in the inset style of Settings; `selection` names the row whose detail is shown.
export function list<M>(
	ui: ExpoUi,
	options: {
		readonly key: string
		readonly rows: Content<M>
		readonly search?: SearchOptions<M> | undefined
		readonly selection?: {readonly id: Option.Option<string>; readonly select: Press} | undefined
	}
) {
	const base = ui
		.List<M>()
		.key(options.key)
		.prop('modifiers', [listStyle('insetGrouped')])
	const selected = Option.match(Option.fromUndefinedOr(options.selection), {
		onNone: () => base,
		onSome: selection => selection.select(base.prop('selection', Option.toArray(selection.id)), 'selectionChange')
	})
	return Option.match(Option.fromUndefinedOr(options.search), {
		onNone: () => selected.children(options.rows),
		onSome: search => searchable(selected, search, options.rows)
	})
}

// The system's split in Swift, its first child the list and its second the detail.
const split = packageView('PaneSplitView', {
	topBeside: (node, payload: unknown, host) => host.fire(node, 'beside', payload)
})

// One SwiftUI tree for the whole screen: the system's split view, the list beside its detail when there is room and the detail pushed over the list when there is not. The split owns its columns, scroll, search, rotation and the fold; the screen gives only what each column shows.
export function splitPane<M>(
	h: Native.H<M>,
	ui: ExpoUi,
	options: {readonly detail: ColumnOptions<M>; readonly list: ColumnOptions<M>; readonly retry: Press}
) {
	const signOut = signOutOf(Option.fromUndefinedOr(options.list.toolbar))
	return withProfile<M>(h, ui, signOut, avatar => {
		const profile = Option.liftPredicate(
			avatar,
			(found): found is Leaf<M> => Predicate.isNotNullish(found) && found !== false
		)
		return Beside(h, {
			key: 'beside',
			view: beside =>
				ui
					.Host<M>()
					.key('pane')
					.style({flex: 1})
					.children(
						beside.arranged(split<M>()).children(
							ui
								.Group<M>()
								.key('list')
								.prop('modifiers', [{$type: 'navigationSplitViewColumnWidth', ideal: 320, max: 400, min: 280}])
								.children(column(ui, options.list, {large: true, profile, retry: options.retry})),
							ui
								.Group<M>()
								.key('detail')
								.children(column(ui, options.detail, {large: false, profile: Option.none(), retry: options.retry}))
						)
					)
		})
	})
}
