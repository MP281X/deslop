import {Option, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import type {PaneLeaf, Selection} from '@deslop/components/model'

import type {GatewayScreen, GatewayUi} from '#app'

import anthropic from './anthropic.svg'
import type {AiProvider} from './contract.ts'
import openai from './openai.svg'
import opencode from './opencode.svg'
import type {KeyRow} from './screen.ts'

const GRAPHS = {display: 'flex', flexDirection: 'column', gap: 16} as const

export type WebLeaf = PaneLeaf<View.Input<never>>
export type WebUi = GatewayUi<Html.H<never>, WebLeaf, View.Content<never>>

// The provider marks, as the page loads them.
export const logos = {anthropic, openai, opencode}

export function keyRow(host: Html.H<never>, ui: WebUi, row: KeyRow, active = false, select?: Selection['select']) {
	return ui.row(host, {
		active,
		cover: ui.image(host, {pixel: false, size: 18, source: ui.logos[row.provider]}),
		item: row.item,
		mono: true,
		...(select !== undefined && {select})
	})
}

export function keyDetail(
	host: Html.H<never>,
	ui: WebUi,
	screen: GatewayScreen,
	pane: {readonly provider: AiProvider}
) {
	if (screen.directory.key.loading) return [ui.notice(host, 'Loading key usage…')]
	const notices = pipe(
		Option.fromUndefinedOr(screen.directory.key.problem),
		Option.map(text =>
			ui.notice(host, text, Option.getOrUndefined(Option.liftPredicate(screen.retry, () => screen.directory.key.retry)))
		),
		Option.toArray
	)
	if (screen.directory.key.report === undefined) return notices
	if (Option.isNone(screen.directory.key.report.key)) {
		return [...notices, ui.empty(host, {line: 'No key saved', mark: ''})]
	}
	if (!screen.directory.key.report.hasCalls) {
		return [...notices, ui.empty(host, {line: 'No calls for this key in this range', mark: ''})]
	}
	const id = `key:${pane.provider}`
	return [
		ui.view(host, {key: id, style: GRAPHS}, [
			...notices,
			ui.history(host, {
				...screen.directory.key.report.tokens,
				pointKey: `${id}:${screen.directory.key.report.tokens.pointKey}`
			}),
			ui.history(host, {
				...screen.directory.key.report.cost,
				pointKey: `${id}:${screen.directory.key.report.cost.pointKey}`
			})
		])
	]
}
