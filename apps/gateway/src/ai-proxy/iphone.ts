import {Array, Option} from 'effect'

import {countFormat} from '@deslop/components/format'
import {fact, linkRow, list, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {GatewayScreen} from '#app'

import {appName} from './screen.ts'

import {markOf} from '#connections/screen.ts'
import {failures, intervals} from '#figure/iphone.ts'
import type {DirectoryData} from '#gateway/screen.ts'
import {spendLabel, tokensLabel} from '#usage/screen.ts'
import type {Part} from '#usage/screen.ts'

// What was spent by app and by model, each row ending in its spend: the home's over every key, a key's page over its own.
export function spendSections(theme: Theme, parts: {readonly apps: readonly Part[]; readonly models: readonly Part[]}) {
	return [
		Array.isReadonlyArrayNonEmpty(parts.apps) &&
			section<never>(
				system,
				'apps',
				'Apps',
				// Each app by its icon and name, as its own server is.
				Array.map(parts.apps, app =>
					fact<never>(system, theme, {
						id: `app:${app.name}`,
						mark: LogoTile<never>(system, {
							...Option.getOrUndefined(markOf(Option.some({host: `${app.name}.mp281x.xyz`}))),
							scheme: theme.scheme,
							symbol: 'app',
							tint: iphonePalettes[theme.scheme].ink2
						}),
						name: appName(app.name),
						value: spendLabel(app.use)
					})
				)
			),
		Array.isReadonlyArrayNonEmpty(parts.models) &&
			section<never>(
				system,
				'models',
				'Models',
				Array.map(parts.models, model =>
					fact<never>(system, theme, {
						id: `model:${model.name}`,
						name: model.name,
						value: spendLabel(model.use),
						// A model id's dated suffix is what tells two apart.
						wrap: true
					})
				)
			)
	]
}

export function keyColumn(screen: GatewayScreen, theme: Theme, key: DirectoryData['keys'][number]) {
	return {
		content: () =>
			list<never>(system, {
				key: `key:${key.provider}`,
				rows: [
					section<never>(
						system,
						'key',
						'',
						linkRow<never>(
							system,
							theme,
							{
								id: 'key',
								name: 'Replace Key',
								opens: 'inside',
								subtitle: Option.getOrUndefined(key.problem),
								subtitleColor: iphonePalettes[theme.scheme].error,
								value: key.masked
							},
							el => screen.replace(el, 'buttonPress', key.provider)
						)
					),
					failures(screen, theme, [screen.keys, screen.aiUsage]),
					...Option.match(key.spend, {
						onNone: Array.empty,
						onSome: spent => [
							section<never>(system, 'usage', '', [
								fact<never>(system, theme, {
									id: 'spend',
									name: spent.total.costUncertain ? 'Estimated Spend' : 'Spend',
									value: spendLabel(spent.total)
								}),
								fact<never>(system, theme, {id: 'tokens', name: 'Tokens', value: tokensLabel(spent.total)}),
								spent.total.missing > 0 &&
									fact<never>(system, theme, {
										id: 'missing',
										name: 'Incomplete',
										value: countFormat.format(spent.total.missing)
									})
							]),
							intervals(theme, 'Spend by Interval', spent.intervals),
							...spendSections(theme, spent)
						]
					})
				]
			}),
		read: READY,
		title: key.name
	} satisfies ColumnOptions<never>
}
