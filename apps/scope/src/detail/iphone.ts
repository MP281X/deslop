import type {Native} from '@effect/ui-native'

import {Array, Option, pipe} from 'effect'

import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {neutralTint} from '@deslop/components/native/expo-ui'
import {unavailable} from '@deslop/components/native/navigation'
import {systemText} from '@deslop/components/native/recycled'
import {palettes} from '@deslop/components/styles'

import type {ScopeScreen} from '#app'

import {MARKS} from '#activity/screen.ts'
import type {PhoneUi, Surface} from '#list/iphone.ts'
import type {LogScope, logRows} from '#telemetry/screen.ts'
import {timelineView} from '#traces/iphone.ts'

const SECONDARY = {$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}}

// A section of log entries, newest page first, which pages beneath it.
function logs(screen: ScopeScreen, surface: Surface, scope: LogScope, title: string, page: ReturnType<typeof logRows>) {
	if (!Array.isReadonlyArrayNonEmpty(page.entries) && !page.previous && !page.loading) return []
	const system: ExpoUi = surface.system
	return [
		system
			.Column<never>()
			.key(`logs:${scope}`)
			.prop('alignment', 'leading')
			.prop('spacing', 10)
			.prop('modifiers', [{$type: 'frame', alignment: 'leading', maxWidth: 10_000}])
			.children(
				systemText<never>(system, title, 'headline'),
				Array.map(page.entries, log =>
					system
						.Column<never>()
						.key(log.id)
						.prop('alignment', 'leading')
						.prop('spacing', 2)
						.children(
							system
								.Text<never>()
								.prop('text', log.time)
								.prop('modifiers', [{$type: 'font', textStyle: 'caption'}, {$type: 'monospacedDigit'}, SECONDARY]),
							system
								.Text<never>()
								.prop('text', log.text)
								.prop('modifiers', [
									{$type: 'font', textStyle: 'footnote'},
									...(log.failed
										? [{$type: 'foregroundStyle', style: {color: palettes[surface.scheme].error, type: 'color'}}]
										: Array.empty())
								])
						)
				),
				page.loading &&
					system
						.Progress<never>()
						.key('loading')
						.prop('modifiers', [{$type: 'accessibilityLabel', label: `Loading ${title}`}]),
				page.previous &&
					screen.logPage(
						system
							.Button<never>()
							.key('previous')
							.prop('label', 'Previous logs')
							.prop('modifiers', [{$type: 'buttonStyle', style: 'glass'}, neutralTint]),
						'buttonPress',
						scope,
						'previous'
					),
				page.next &&
					screen.logPage(
						system
							.Button<never>()
							.key('next')
							.prop('label', 'Next logs')
							.prop('modifiers', [{$type: 'buttonStyle', style: 'glass'}, neutralTint]),
						'buttonPress',
						scope,
						'next'
					)
			)
	]
}

// The chosen trace's waterfall with its logs beneath; its headline is the pane's heading.
export function waterfallView(host: Native.H<never>, screen: ScopeScreen, ui: PhoneUi, surface: Surface) {
	const detail: ScopeScreen['detail'] = screen.detail
	if (detail.state === 'empty') return [ui.empty(host, {line: detail.text, mark: MARKS.scope})]
	if (detail.state === 'loading') {
		if (surface.hideColdTrace) return []
		return [ui.skeleton(host)]
	}
	// While the operations are out of date their notice holds the one Retry, which reads the trace again too.
	if (detail.state === 'problem') {
		return [
			screen.outOfDate === undefined
				? unavailable(
						surface.system,
						'Couldn’t load',
						Option.some({label: 'Retry', press: screen.retry}),
						'exclamationmark.triangle'
					)
				: unavailable(surface.system, 'Couldn’t load', Option.none(), 'exclamationmark.triangle')
		]
	}
	return [
		...Option.toArray(Option.map(screen.copyFeedback, text => ui.notice(host, text, Option.none()))),
		...(screen.diagnosticFailure && screen.outOfDate === undefined && screen.traceOutOfDate === undefined
			? [ui.notice(host, 'Couldn’t load the diagnostic', Option.some(screen.retry))]
			: Array.empty()),
		...Option.toArray(
			Option.map(Option.fromUndefinedOr(screen.traceOutOfDate), text =>
				ui.notice(host, text, Option.some(screen.retry))
			)
		),
		Option.getOrElse(
			pipe(
				detail.chart,
				Option.liftPredicate(chart => Array.isReadonlyArrayNonEmpty(chart.spans)),
				Option.map(chart => {
					const timeline = timelineView(screen, surface, chart)
					if (surface.flat) return timeline
					return ui.section(host, '', timeline)
				})
			),
			() => ui.notice(host, 'No spans', Option.none())
		),
		...logs(screen, surface, 'trace', 'Trace logs', detail.logs)
	]
}

// The chosen span's failure, attributes and logs, in the labelled rows of the system.
export function fieldsView(screen: ScopeScreen, surface: Surface) {
	if (screen.detail.state !== 'ready') return undefined
	const system: ExpoUi = surface.system
	const palette = palettes[surface.scheme]
	const detail = screen.detail
	return [
		...Option.match(detail.span, {
			onNone: () =>
				detail.spanMissing || screen.diagnosticFailure
					? Array.empty()
					: [
							system
								.Progress<never>()
								.key('span')
								.prop('modifiers', [{$type: 'accessibilityLabel', label: 'Loading span'}])
						],
			onSome: found => [
				...Option.match(found.failure, {
					onNone: Array.empty,
					onSome: error => [
						system
							.Column<never>()
							.key('failure')
							.prop('alignment', 'leading')
							.prop('spacing', 4)
							.prop('modifiers', [{$type: 'frame', alignment: 'leading', maxWidth: 10_000}])
							.children(
								system
									.Stack<never>()
									.prop('spacing', 6)
									.children(
										system
											.Image<never>()
											.prop('color', palette.error)
											.prop('size', 15)
											.prop('systemName', 'exclamationmark.circle'),
										system
											.Text<never>()
											.prop('text', error.title)
											.prop('modifiers', [
												{$type: 'font', textStyle: 'headline'},
												{$type: 'foregroundStyle', style: {color: palette.error, type: 'color'}}
											])
									),
								systemText<never>(system, error.message, 'body')
							)
					]
				}),
				...(Array.isReadonlyArrayNonEmpty(found.fields)
					? [
							system
								.Column<never>()
								.key('attributes')
								.prop('alignment', 'leading')
								.prop('spacing', 8)
								.prop('modifiers', [{$type: 'frame', alignment: 'leading', maxWidth: 10_000}])
								.children(
									systemText<never>(system, 'Attributes', 'headline'),
									Array.map(found.fields, field =>
										system
											.Labeled<never>()
											.key(field.id)
											.prop('label', field.label)
											.children(
												system
													.Slot<never>()
													.prop('name', 'content')
													.children(
														Option.match(Option.fromUndefinedOr(field.url), {
															onNone: () =>
																system
																	.Text<never>()
																	.prop('text', field.value)
																	.prop('modifiers', [{$type: 'font', textStyle: 'body'}, SECONDARY]),
															onSome: url =>
																screen.openLink(
																	system
																		.Button<never>()
																		.prop('label', field.value)
																		.prop('systemImage', 'arrow.up.right')
																		.prop('modifiers', [{$type: 'buttonStyle', style: 'plain'}, neutralTint]),
																	'buttonPress',
																	url
																)
														})
													)
											)
									)
								)
						]
					: Array.empty())
			]
		}),
		...(detail.spanMissing ? [systemText<never>(system, 'No kept span has this locator', 'body')] : Array.empty()),
		...logs(screen, surface, 'span', 'Logs', detail.spanLogs)
	]
}
