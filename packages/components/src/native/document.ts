import type {Native} from '@effect/ui-native'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}

import {updateBar} from './design.ts'
import {defaultSystem} from './expo-ui.ts'
import {placedToolbar} from './navigation.ts'
import {systemText} from './recycled.ts'

import type {ToolbarOptions} from '#src/shared/model.ts'

export function systemDocument<M>() {
	const ui = defaultSystem(expoUiPackage)
	function text(value: string, style = 'body') {
		return systemText<M>(ui, value, style)
	}
	return {
		link: (label: string, message: M) => ui.Button<M>().key(label).prop('label', label).on('buttonPress', message),
		page: (
			h: Native.H<M>,
			title: string,
			rows: readonly Exclude<Native.NoTextInput<M>, readonly unknown[]>[],
			toolbar?: ToolbarOptions
		) =>
			h.view.style({flex: 1}).children(
				ui
					.Host<M>()
					.style({flex: 1})
					.children(
						ui.Navigation<M>().children(
							placedToolbar<M>(
								ui,
								ui
									.List<M>()
									.prop('modifiers', [{$type: 'navigationTitle', title}])
									.children(rows),
								toolbar
							)
						)
					),
				updateBar(h, ui)
			),
		row: (title: string, ...lines: Exclude<Native.NoTextInput<M>, readonly unknown[]>[]) =>
			ui
				.Column<M>()
				.key(title)
				.prop('alignment', 'leading')
				.prop('spacing', 4)
				.children(text(title, 'headline'), ...lines),
		section: (title: string, rows: readonly Exclude<Native.NoTextInput<M>, readonly unknown[]>[]) =>
			ui.Section<M>().key(title).prop('title', title).children(ui.Slot<M>().prop('name', 'content').children(rows)),
		text
	}
}
