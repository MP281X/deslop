import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Option, Schema, pipe} from 'effect'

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
	placement?: RowHost,
	preview?: string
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
					item.overline !== undefined &&
						ui
							.Stack<M>()
							.children(
								options.logo !== undefined &&
									ui.sourceImage<M>(options.logo, [{$type: 'frame', height: 14, width: 14}]),
								systemText<M>(ui, item.overline.text, 'caption'),
								ui.Spacer<M>(),
								item.overline.time !== undefined && systemText<M>(ui, item.overline.time, 'caption')
							),
					ui.Stack<M>().children(
						item.problem !== undefined &&
							ui
								.Image<M>()
								.prop('systemName', 'circle.fill')
								.prop('modifiers', [
									{$type: 'font', size: 7},
									{$type: 'foregroundStyle', style: {color: palette[item.problem.status], type: 'color'}}
								]),
						// A long name keeps to two lines; the detail shows it whole.
						ui
							.Text<M>()
							.prop('text', item.title)
							.prop('modifiers', [
								{$type: 'font', textStyle: 'headline'},
								{$type: 'lineLimit', limit: 2}
							])
					),
					(item.problem !== undefined || item.line !== '') &&
						ui
							.Text<M>()
							.prop('text', item.problem?.reason ?? item.line)
							.prop('modifiers', [
								{
									$type: 'font',
									textStyle: 'subheadline',
									...Boolean.match(options.mono === true, {onFalse: () => ({}), onTrue: () => ({design: 'monospaced'})})
								},
								...pipe(
									options.lineTone,
									Option.fromUndefinedOr,
									Option.filter(() => item.problem === undefined),
									Option.map(tone => ({$type: 'foregroundStyle', style: {color: palette[tone], type: 'color'}})),
									Array.fromOption
								)
							]),
					item.summary !== undefined && systemText<M>(ui, item.summary, 'body')
				),
			ui.Spacer<M>(),
			Option.match(Option.fromUndefinedOr(options.trailing), {
				onNone: () => item.trailing !== undefined && systemText<M>(ui, item.trailing, 'subheadline'),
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
	if (placement === 'list' || placement === 'menu') return label
	return systemRow(
		h,
		ui,
		label,
		options,
		false,
		Boolean.match(placement === 'leading', {
			onFalse: Function.constant('trailing'),
			onTrue: Function.constant('leading')
		}),
		hue,
		preview
	)
}
