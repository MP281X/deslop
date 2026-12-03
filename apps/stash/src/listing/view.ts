import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Option, Predicate, pipe} from 'effect'

import {command, neutralTint, systemRow} from '@deslop/components/native/expo-ui'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {recycled} from '@deslop/components/native/recycled'

import type {StashScreen} from '#app'

import {directoryItem, sourceItem, sourcePicks} from './screen.ts'

const SELECTED_TRAIT = {$type: 'accessibilityAddTraits', traits: ['isSelected']}

export function openDirectoryFilters(ui: ExpoUi, stash: StashScreen) {
	return ui
		.Stack<never>()
		.prop('spacing', 6)
		.prop('modifiers', [
			{$type: 'padding', horizontal: 8, vertical: 4},
			{$type: 'controlSize', size: 'small'}
		])
		.children(
			ui
				.Scroll<never>()
				.prop('axes', 'horizontal')
				.prop('modifiers', [{$type: 'scrollIndicators', visibility: 'hidden'}])
				.children(
					ui
						.Stack<never>()
						.prop('spacing', 4)
						.children(
							Array.map(sourcePicks(stash), item =>
								stash.choose(
									ui
										.Button<never>()
										.key(item.id)
										.prop(
											'label',
											Boolean.match(item.id === 'source-all', {
												onFalse: () => item.label,
												onTrue: Function.constant('All')
											})
										)
										.prop(
											'systemImage',
											Boolean.match(item.checked === true, {
												onFalse: Function.constUndefined,
												onTrue: Function.constant('checkmark')
											})
										)
										.prop('modifiers', [
											{$type: 'buttonStyle', style: 'glass'},
											{$type: 'fixedSize', horizontal: true},
											neutralTint,
											...Boolean.match(item.checked === true, {onFalse: Array.empty, onTrue: () => [SELECTED_TRAIT]})
										]),
									'buttonPress',
									() => item.id
								)
							)
						)
				),
			ui
				.Menu<never>()
				.prop('label', 'Tags')
				.prop(
					'systemImage',
					Boolean.match(stash.tag === undefined, {
						onFalse: Function.constant('checkmark'),
						onTrue: Function.constant('line.3.horizontal.decrease')
					})
				)
				.prop('modifiers', [
					{$type: 'buttonStyle', style: 'glass'},
					{$type: 'fixedSize', horizontal: true},
					neutralTint,
					...Boolean.match(stash.tag === undefined, {
						onFalse: () => [SELECTED_TRAIT, {$type: 'accessibilityLabel', label: `Tags: ${stash.tag}`}],
						onTrue: Array.empty
					})
				])
				.children(
					Array.map([undefined, ...stash.tags], tag =>
						stash.filter(
							ui
								.Button<never>()
								.key(tag?.tag ?? 'all')
								.prop('label', tag?.tag ?? 'All tags')
								.prop(
									'systemImage',
									Boolean.match(stash.tag === tag?.tag, {
										onFalse: Function.constUndefined,
										onTrue: Function.constant('checkmark')
									})
								)
								.prop(
									'modifiers',
									Boolean.match(stash.tag === tag?.tag, {onFalse: Array.empty, onTrue: () => [SELECTED_TRAIT]})
								),
							'buttonPress',
							tag?.tag
						)
					)
				)
		)
}

export function directoryFilters(ui: ExpoUi, stash: StashScreen) {
	const sources = pipe(
		stash.queueActions,
		Array.flatMap(action => action.menu ?? []),
		Array.filter(sourceItem)
	)

	return ui
		.Scroll<never>()
		.prop('axes', 'horizontal')
		.prop('modifiers', [{$type: 'scrollIndicators', visibility: 'hidden'}])
		.children(
			ui
				.Stack<never>()
				.prop('spacing', 6)
				.prop('modifiers', [
					{$type: 'padding', horizontal: 8, vertical: 4},
					{$type: 'controlSize', size: 'small'},
					neutralTint
				])
				.children(
					ui
						.Menu<never>()
						.prop(
							'label',
							pipe(
								sources,
								Array.findFirst(item => item.checked === true),
								Option.match({onNone: Function.constant('All sources'), onSome: item => item.label})
							)
						)
						.prop('systemImage', 'chevron.down')
						.prop('modifiers', [
							{$type: 'buttonStyle', style: 'bordered'},
							{$type: 'fixedSize', horizontal: true}
						])
						.children(Array.map(sources, item => command<never>(ui, item, stash.choose))),
					Array.map([undefined, ...stash.tags], tag =>
						stash.filter(
							ui
								.Button<never>()
								.key(tag?.tag ?? 'all')
								.prop('label', tag?.tag ?? 'All')
								.prop('modifiers', [
									{
										$type: 'buttonStyle',
										style: Boolean.match(stash.tag === tag?.tag, {
											onFalse: Function.constant('bordered'),
											onTrue: Function.constant('borderedProminent')
										})
									},
									{$type: 'fixedSize', horizontal: true}
								]),
							'buttonPress',
							tag?.tag
						)
					)
				)
		)
}

export function directoryRows(
	h: Native.H<never>,
	ui: ExpoUi,
	stash: StashScreen,
	openDirectory: boolean,
	thumbnail?: (host: Native.H<never>, path: string) => Native.NoTextInput<never>
) {
	return recycled(
		h,
		ui,
		Array.flatMap(stash.list.dates, day => [
			...Boolean.match(openDirectory, {onFalse: () => [{heading: day.title, id: day.key}], onTrue: Array.empty}),
			...Array.map(day.rows, entry => ({...entry, id: entry.item.id}))
		]),
		row => row.id,
		row => {
			if (Predicate.hasProperty(row, 'heading')) {
				return ui
					.Text<never>()
					.prop('text', row.heading)
					.prop('modifiers', [
						{$type: 'accessibilityAddTraits', traits: ['isHeader']},
						{$type: 'font', textStyle: 'caption', weight: 'semibold'},
						{$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}},
						{$type: 'listRowSeparator', visibility: 'hidden'}
					])
			}
			const title = ui
				.Text<never>()
				.prop('text', row.item.title)
				.prop('modifiers', [
					{$type: 'font', textStyle: 'subheadline'},
					{
						$type: 'lineLimit',
						limit: Boolean.match(openDirectory, {onFalse: Function.constant(3), onTrue: Function.constant(2)})
					},
					{$type: 'frame', alignment: 'leading', maxWidth: 10_000}
				])
			return systemRow(
				h,
				ui,
				Boolean.match(openDirectory, {
					onFalse: () => title,
					onTrue: () =>
						ui
							.Stack<never>()
							.prop('alignment', 'top')
							.prop('spacing', 7)
							.children(
								Option.match(Option.fromUndefinedOr(row.picture), {
									onNone: () =>
										ui
											.Image<never>()
											.prop('systemName', 'doc.text')
											.prop('modifiers', [
												{$type: 'frame', height: 32, width: 32},
												{$type: 'accessibilityHidden', hidden: true}
											]),
									onSome: path => thumbnail?.(h, path)
								}),
								ui
									.Column<never>()
									.prop('alignment', 'leading')
									.prop('spacing', 2)
									.children(
										title,
										ui
											.Text<never>()
											.prop('text', row.item.overline.text)
											.prop('modifiers', [
												{$type: 'font', textStyle: 'caption'},
												{$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}},
												{$type: 'lineLimit', limit: 1}
											])
									),
								ui
									.Text<never>()
									.prop('text', row.date)
									.prop('modifiers', [
										{$type: 'font', textStyle: 'caption2'},
										{$type: 'fixedSize', horizontal: true}
									])
							)
				}),
				directoryItem(stash, row, stash.selection.id ?? stash.detail?.id),
				true,
				undefined,
				undefined,
				row.item.title
			)
		},
		window => window.prop('estimatedItemSize', 44)
	)
}
