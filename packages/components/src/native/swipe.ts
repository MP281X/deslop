import type {Native} from '@effect/ui-native'

import {Array, Option, Schema, pipe} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}

import {defaultSystem, hosted, systemRow} from './expo-ui.ts'
import {systemText} from './recycled.ts'

import {ROW_DEPTH_STEP} from '#src/shared/model.ts'
import type {RowOptions} from '#src/shared/model.ts'
import {palettes} from '#src/shared/styles.ts'
import type {Scheme} from '#src/shared/styles.ts'

export type RowHost = typeof RowHost.Type
const RowHost = Schema.Literals(['list', 'menu', 'leading'])

export function Row<M, R>(
	h: Native.H<M>,
	options: RowOptions<Native.NoTextInput<M, R>>,
	hue: string,
	scheme: Scheme,
	placement: Option.Option<RowHost>,
	preview: Option.Option<string>
) {
	const ui = defaultSystem(expoUiPackage)
	const item = options.item
	const palette = palettes[scheme]
	const label = ui
		.Stack<M>()
		.prop('alignment', 'center')
		.prop('spacing', 10)
		.prop('modifiers', [{$type: 'padding', bottom: 5, leading: (options.depth ?? 0) * ROW_DEPTH_STEP, top: 5}])
		.children(
			options.cover !== undefined && hosted(h, ui, options.cover),
			ui
				.Column<M>()
				.prop('alignment', 'leading')
				.prop('spacing', 3)
				.children(
					Option.getOrUndefined(
						Option.map(item.overline, overline =>
							ui
								.Stack<M>()
								.children(
									options.logo !== undefined &&
										ui.sourceImage<M>(options.logo, [{$type: 'frame', height: 14, width: 14}]),
									systemText<M>(ui, overline.text, 'caption'),
									ui.Spacer<M>(),
									Option.getOrUndefined(Option.map(overline.time, time => systemText<M>(ui, time, 'caption')))
								)
						)
					),
					ui.Stack<M>().children(
						Option.getOrUndefined(
							Option.map(item.problem, problem =>
								ui
									.Image<M>()
									.prop('systemName', 'circle.fill')
									.prop('modifiers', [
										{$type: 'font', size: 7},
										{$type: 'foregroundStyle', style: {color: palette[problem.status], type: 'color'}}
									])
							)
						),
						// A row's name and its line each keep to one line, cut at the end; the detail shows them whole.
						ui
							.Text<M>()
							.prop('text', item.title)
							.prop('modifiers', [
								{$type: 'font', textStyle: 'headline'},
								{$type: 'lineLimit', limit: 1}
							])
					),
					(Option.isSome(item.problem) || item.line !== '') &&
						ui
							.Text<M>()
							.prop('text', Option.match(item.problem, {onNone: () => item.line, onSome: problem => problem.reason}))
							.prop('modifiers', [
								{$type: 'font', textStyle: 'subheadline', ...(options.mono === true ? {design: 'monospaced'} : {})},
								{$type: 'lineLimit', limit: 1},
								...pipe(
									options.lineTone,
									Option.fromUndefinedOr,
									Option.filter(() => Option.isNone(item.problem)),
									Option.map(tone => ({$type: 'foregroundStyle', style: {color: palette[tone], type: 'color'}})),
									Array.fromOption
								)
							]),
					Option.getOrUndefined(Option.map(item.summary, summary => systemText<M>(ui, summary, 'body')))
				),
			ui.Spacer<M>(),
			Option.match(Option.fromUndefinedOr(options.trailing), {
				onNone: () =>
					Option.getOrUndefined(Option.map(item.trailing, trailing => systemText<M>(ui, trailing, 'subheadline'))),
				onSome: child => hosted(h, ui, child)
			}),
			(options.chevron === 'right' || options.chevron === 'down') &&
				ui
					.Image<M>()
					.prop('systemName', `chevron.${options.chevron}`)
					.prop('modifiers', [
						{$type: 'font', textStyle: 'footnote', weight: 'semibold'},
						{$type: 'foregroundStyle', style: {color: palette.quiet, type: 'color'}}
					])
		)
	if (Option.exists(placement, host => host === 'list' || host === 'menu')) return label
	return systemRow(h, ui, label, options, {
		accent: hue,
		edge: Option.contains(placement, 'leading') ? 'leading' : 'trailing',
		inList: false,
		preview: Option.getOrUndefined(preview)
	})
}
