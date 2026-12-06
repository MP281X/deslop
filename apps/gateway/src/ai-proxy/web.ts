import {Array, Boolean, Option, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {sectionRows} from '@deslop/components/components'
import type {PaneLeaf, Selection} from '@deslop/components/model'
import {LogoTile} from '@deslop/components/web/tile'

import type {GatewayScreen, GatewayUi} from '#app'

import anthropic from './anthropic.svg'
import type {AiProvider} from './contract.ts'
import openai from './openai.svg'
import opencode from './opencode.svg'
import {providerName} from './screen.ts'
import type {KeyRow} from './screen.ts'

const GRAPHS = {display: 'flex', flexDirection: 'column', gap: 16} as const

export type WebLeaf = PaneLeaf<View.Input<never>>
export type WebUi = GatewayUi<Html.H<never>, WebLeaf, View.Content<never>>

// The provider marks, as the page loads them.
export const logos = {anthropic, openai, opencode}

// A titled group of rows, omitted when empty.
export const webSection = sectionRows<Html.H<never>, WebLeaf, View.Content<never>>

function tile(host: Html.H<never>, ui: WebUi, provider: AiProvider) {
	return LogoTile(host, {source: ui.logos[provider], tint: 'currentColor'})
}

export function keyRow(
	host: Html.H<never>,
	ui: WebUi,
	row: KeyRow,
	options: {readonly active: boolean; readonly href?: string; readonly select?: Selection['select']}
) {
	return ui.row(host, {
		active: options.active,
		cover: tile(host, ui, row.provider),
		item: row.item,
		mono: true,
		...(options.href !== undefined && {href: options.href}),
		...(options.select !== undefined && {select: options.select})
	})
}

// A key's page: its provider, whether the key stands, then the two histories.
export function keyDetail(
	host: Html.H<never>,
	ui: WebUi,
	screen: GatewayScreen,
	pane: {readonly provider: AiProvider}
) {
	const row = Array.findFirst(screen.keys.rows ?? [], item => item.provider === pane.provider)
	const heading = ui.headline(host, {
		...(Option.exists(row, found => found.refused) && {dot: 'error' as const}),
		lead: tile(host, ui, pane.provider),
		line: Option.getOrUndefined(
			Option.map(row, found =>
				Boolean.match(found.refused, {
					onFalse: () => found.masked,
					onTrue: () => found.item.problem?.reason ?? found.masked
				})
			)
		),
		title: providerName(pane.provider)
	})
	if (screen.directory.key.loading) return [heading, ui.message(host, 'Loading key usage…', [])]
	const notices = pipe(
		Option.fromUndefinedOr(screen.directory.key.problem),
		Option.map(text =>
			ui.notice(host, text, Option.getOrUndefined(Option.liftPredicate(screen.retry, () => screen.directory.key.retry)))
		),
		Option.toArray
	)
	if (screen.directory.key.report === undefined) return [heading, ...notices]
	if (Option.isNone(screen.directory.key.report.key)) {
		return [heading, ...notices, ui.paragraph(host, 'No key saved. Paste one below.')]
	}
	if (!screen.directory.key.report.hasCalls) {
		return [heading, ...notices, ui.paragraph(host, 'No calls for this key in this range.')]
	}
	const id = `key:${pane.provider}`
	return [
		heading,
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
