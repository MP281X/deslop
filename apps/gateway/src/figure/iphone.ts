import {Array, Option} from 'effect'

import {fact, rowAction, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {iphonePalettes} from '@deslop/components/tokens'

import type {GatewayScreen} from '#app'

import {problemOf} from '#usage/screen.ts'
import type {Interval, ListRead} from '#usage/screen.ts'

export function intervals(theme: Theme, title: string, rows: readonly Interval[]) {
	return (
		Array.isReadonlyArrayNonEmpty(rows) &&
		section<never>(
			system,
			'intervals',
			title,
			Array.map(rows, row => fact<never>(system, theme, {...row, wrap: true}))
		)
	)
}

export function failures(screen: GatewayScreen, theme: Theme, reads: readonly ListRead<unknown>[]) {
	const rows = Array.getSomes(
		Array.map(reads, read =>
			Option.map(problemOf(read), problem =>
				fact<never>(system, theme, {
					action: problem.retry
						? rowAction<never>(system, {disabled: false, label: 'Retry'}, el => screen.retry(el, 'buttonPress'))
						: undefined,
					color: iphonePalettes[theme.scheme].error,
					id: problem.text,
					name: problem.text,
					wrap: true
				})
			)
		)
	)
	return Array.isReadonlyArrayNonEmpty(rows) && section<never>(system, 'failures', '', rows)
}
