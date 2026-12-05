import type {Native} from '@effect/ui-native'
import {Pressable} from '@effect/ui-native/kit'

import {Array, Boolean, Option, pipe} from 'effect'

import {nativeStyle} from '@deslop/components/native/theme'
import {colors, styles} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {ScopeScreen} from '#app'

import {MARKS} from '#activity/screen.ts'
import type {PhoneUi, Surface} from '#list/iphone.ts'
import type {LogScope, logRows} from '#telemetry/screen.ts'
import {timelineView} from '#traces/iphone.ts'

const ROW = {
	alignItems: 'flex-start',
	display: 'flex',
	flexDirection: 'row',
	gap: 12,
	paddingBlock: 10,
	paddingInline: 16
} as const

const CODE = {fontFamily: 'ui-monospace'} as const

function logs(
	host: Native.H<never>,
	screen: ScopeScreen,
	ui: PhoneUi,
	scope: LogScope,
	title: string,
	page: ReturnType<typeof logRows>
) {
	if (!Array.isReadonlyArrayNonEmpty(page.entries) && !page.previous) return []
	const content = ui.view(host, {key: title}, [
		...Array.map(page.entries, log =>
			ui.view(host, {key: log.id, style: ROW}, [
				ui.text(host, {...CODE, ...styles.line}, log.time),
				ui.view(host, {style: {flex: 1, minWidth: 0}}, [
					ui.text(
						host,
						{
							...CODE,
							...styles.line,
							color: Boolean.match(log.failed, {onFalse: () => colors.ink, onTrue: () => colors.error})
						},
						log.text
					)
				])
			])
		),
		...Boolean.match(page.previous, {
			onFalse: Array.empty,
			onTrue: () => [
				ui.button(host, {label: 'Previous logs', press: (el, event) => screen.logPage(el, event, scope, 'previous')})
			]
		}),
		...Boolean.match(page.next, {
			onFalse: Array.empty,
			onTrue: () => [
				ui.button(host, {label: 'Next logs', press: (el, event) => screen.logPage(el, event, scope, 'next')})
			]
		})
	])
	return [ui.section(host, title, content)]
}

// The chosen trace's waterfall; its headline is the pane's heading.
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
			ui.message(
				host,
				'Couldn’t load',
				Boolean.match(screen.outOfDate === undefined, {
					onFalse: Array.empty,
					onTrue: () => [ui.button(host, {label: 'Retry', press: screen.retry})]
				})
			)
		]
	}
	return [
		...Option.toArray(Option.map(Option.fromUndefinedOr(screen.copyFeedback), text => ui.notice(host, text))),
		...Boolean.match(
			screen.diagnosticFailure && screen.outOfDate === undefined && screen.traceOutOfDate === undefined,
			{onFalse: Array.empty, onTrue: () => [ui.notice(host, 'Couldn’t load the diagnostic', screen.retry)]}
		),
		...Option.toArray(
			Option.map(Option.fromUndefinedOr(screen.traceOutOfDate), text => ui.notice(host, text, screen.retry))
		),
		Option.getOrElse(
			pipe(
				detail.chart,
				Option.liftPredicate(chart => Array.isReadonlyArrayNonEmpty(chart.spans)),
				Option.map(chart => {
					const timeline = timelineView(surface.system, screen, surface.scheme, surface.timeline, chart, surface.flat)
					if (surface.flat) return timeline
					return ui.section(host, '', timeline)
				})
			),
			() => ui.notice(host, 'No spans')
		)
	]
}

export function fieldsView(host: Native.H<never>, screen: ScopeScreen, ui: PhoneUi, scheme: Scheme) {
	if (screen.detail.state !== 'ready') return undefined
	return [
		...Option.match(screen.detail.span, {
			onNone: Array.empty,
			onSome: found => [
				...Option.match(found.failure, {
					onNone: Array.empty,
					onSome: error => [
						ui.section(
							host,
							'',
							ui.view(host, {key: 'failure', style: ROW}, [
								ui.chip(host, {problem: true, symbol: 'exclamationmark.circle'}),
								ui.view(host, {style: {display: 'flex', flex: 1, flexDirection: 'column', gap: 3, minWidth: 0}}, [
									ui.text(host, {...styles.title, fontWeight: '600'}, error.title),
									ui.text(host, {...CODE, ...styles.line, color: colors.error}, error.message)
								])
							])
						)
					]
				}),
				...Boolean.match(Array.isReadonlyArrayNonEmpty(found.fields), {
					onFalse: Array.empty,
					onTrue: () => [
						ui.section(
							host,
							'Attributes',
							ui.view(
								host,
								{key: 'attributes'},
								Array.map(found.fields, (field, index) => {
									const value = {...CODE, ...styles.line, color: colors.secondary, textAlign: 'right'} as const
									return ui.view(host, {key: field.id}, [
										...Boolean.match(index === 0, {
											onFalse: () => [
												ui.view(
													host,
													{decorative: true, style: {backgroundColor: colors.rule, height: 0.5, marginInline: 16}},
													[]
												)
											],
											onTrue: Array.empty
										}),
										ui.view(host, {style: {...ROW, flexWrap: 'wrap', rowGap: 4}}, [
											ui.view(host, {style: {flexBasis: 200, flexGrow: 1, flexShrink: 1, minWidth: 0}}, [
												ui.text(host, {...CODE, ...styles.line, color: colors.ink}, field.label)
											]),
											ui.view(host, {style: {flexBasis: 270, flexGrow: 1.35, flexShrink: 1, minWidth: 0}}, [
												Option.match(Option.fromUndefinedOr(field.url), {
													onNone: () => ui.text(host, value, field.value),
													onSome: url =>
														Pressable(host, {
															element: screen.openLink(
																screen.openLink(host.view, 'accessibilityTap', url),
																'press',
																url
															),
															props: {pressedStyle: {opacity: 0.68}}
														})
															.prop('accessible', true)
															.prop('accessibilityRole', 'link')
															.children(
																host.text
																	.style({...nativeStyle(scheme, value), textDecorationLine: 'underline'})
																	.children(field.value)
															)
												})
											])
										])
									])
								})
							)
						)
					]
				})
			]
		}),
		...Boolean.match(screen.detail.spanMissing, {
			onFalse: Array.empty,
			onTrue: () => [ui.notice(host, 'No kept span has this locator')]
		}),
		...logs(host, screen, ui, 'span', 'Logs', screen.detail.spanLogs),
		...logs(host, screen, ui, 'trace', 'Trace logs', screen.detail.logs)
	]
}
