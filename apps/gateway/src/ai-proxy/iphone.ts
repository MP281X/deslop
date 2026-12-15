import {Array, Function, Option} from 'effect'

import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState} from '@deslop/components/native/mirror'
import {fact, linkRow, list, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import type {Scheme} from '@deslop/components/tokens'
import {iphonePalettes} from '@deslop/components/tokens'

import type {GatewayScreen} from '#app'

import type {AiProvider} from './contract.ts'
import {appName} from './screen.ts'
import type {KeyRow} from './screen.ts'

import {markOf} from '#connections/screen.ts'
import {RESERVED_SPEND, spanned, spendFigure, usageCell} from '#figure/iphone.ts'
import type {Directory} from '#figure/iphone.ts'
import {keyOver, spendLabel, spendParts} from '#usage/screen.ts'
import type {Part} from '#usage/screen.ts'

export function keyTile(scheme: Scheme, provider: AiProvider) {
	return LogoTile<never>(system, {brand: provider, scheme, tint: iphonePalettes[scheme].ink2})
}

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

// A key's page, drawn at once from the keys held: the key itself, masked, which a tap replaces and which says why it was refused; its spend over the range, which alone waits on the spend's read; then what each app and each model spent through it.
export function keyColumn(h: PhoneHost, screen: GatewayScreen, theme: Theme, directory: Directory, key: KeyRow) {
	return {
		content: () =>
			BoardState(h, {
				key: `detail:key:${key.provider}`,
				props: {
					first: Option.match(directory.board, {onNone: Function.constant(0), onSome: found => found.first}),
					span: screen.directory.usagePeriod
				},
				view: state => {
					const spent = Option.filter(spanned(directory, state.slot), () => Option.isSome(screen.aiUsage.value))
					return list<never>(system, {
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
										name: 'Key',
										opens: 'inside',
										subtitle: Option.getOrUndefined(key.problem),
										subtitleColor: iphonePalettes[theme.scheme].error,
										value: key.masked
									},
									el => screen.replace(el, 'buttonPress', key.provider)
								)
							),
							...usageCell(screen, theme, {
								drawn: Option.map(spent, found => ({
									axis: found.drawing.axis,
									figure: spendFigure(keyOver(found.board, found.slots, key.provider)),
									up: found.drawing.bars.keys[key.provider] ?? []
								})),
								failed: 'Couldn’t Load Spend',
								pick: state.pick,

								read: screen.aiUsage,
								reserved: RESERVED_SPEND
							}),
							...Option.match(spent, {
								onNone: Array.empty,
								onSome: found =>
									spendSections(
										theme,
										spendParts(screen.aiUsage.value, found.board, found.slots, Option.some(key.provider))
									)
							})
						]
					})
				}
			}),
		read: READY,
		title: key.name
	} satisfies ColumnOptions<never>
}
