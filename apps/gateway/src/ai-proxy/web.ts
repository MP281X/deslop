import {Array, Option, pipe} from 'effect'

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
import {PROVIDERS} from './screen.ts'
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
	const row = pipe(
		screen.keys.rows,
		Option.getOrElse(Array.empty<KeyRow>),
		Array.findFirst(item => item.provider === pane.provider)
	)
	const heading = ui.headline(host, {
		...(Option.exists(row, found => found.refused) && {dot: 'error' as const}),
		lead: tile(host, ui, pane.provider),
		line: Option.getOrUndefined(
			Option.map(row, found =>
				found.refused
					? Option.match(found.item.problem, {onNone: () => found.masked, onSome: problem => problem.reason})
					: found.masked
			)
		),
		title: PROVIDERS[pane.provider].name
	})
	if (screen.directory.key.loading) return [heading, ui.message(host, 'Loading key usage…', [])]
	const notices = pipe(
		screen.directory.key.problem,
		Option.map(text =>
			ui.notice(
				host,
				text,
				Option.liftPredicate(screen.retry, () => screen.directory.key.retry)
			)
		),
		Option.toArray
	)
	return Option.match(screen.directory.key.report, {
		onNone: () => [heading, ...notices],
		onSome: report => {
			if (Option.isNone(report.key)) {
				return [heading, ...notices, ui.paragraph(host, 'No key saved. Paste one below.', false)]
			}
			if (!report.hasCalls) {
				return [heading, ...notices, ui.paragraph(host, 'No calls for this key in this range.', false)]
			}
			const id = `key:${pane.provider}`
			return [
				heading,
				ui.view(host, {key: id, style: GRAPHS}, [
					...notices,
					ui.history(host, {...report.tokens, pointKey: `${id}:${report.tokens.pointKey}`}),
					ui.history(host, {...report.cost, pointKey: `${id}:${report.cost.pointKey}`})
				])
			]
		}
	})
}
