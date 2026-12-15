import {Array, Function, Option, Predicate, pipe} from 'effect'

import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState} from '@deslop/components/native/mirror'
import {fact, linkRow, list, section} from '@deslop/components/native/pane'
import type {ColumnLayout, ColumnOptions} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {GatewayScreen} from '#app'

import type {KeyRow} from './screen.ts'

import {appMarkOf} from '#connections/screen.ts'
import {REPLACE} from '#entry/screen.ts'
import {spanned, trendRow, usageCell} from '#figure/iphone.ts'
import type {Directory} from '#figure/iphone.ts'
import {DirectoryPane, paneId} from '#gateway/screen.ts'
import {keyOver, spendLabel, spendParts} from '#usage/screen.ts'
import type {KeyUse, Part} from '#usage/screen.ts'

// A key's row on the home: its logo, with a dot once it was refused, its spend over the range and the total, `~` where estimated. Replace waits on its page.
export function keyRow(
	theme: Theme,
	key: KeyRow,
	options: {
		readonly layout: ColumnLayout
		readonly span: string
		readonly trend: Option.Option<readonly number[]>
		readonly use: Option.Option<KeyUse>
	}
) {
	const flag = Option.getOrUndefined(key.flag)
	return trendRow(theme, {
		figure: Option.match(options.use, {onNone: Function.constant('—'), onSome: spendLabel}),
		id: paneId(DirectoryPane.cases.Key.make({provider: key.provider})),
		mark: LogoTile<never>(system, {
			brand: key.provider,
			scheme: theme.scheme,
			...(Predicate.isNotUndefined(flag) && {state: flag.state})
		}),
		name: key.name,
		opens: !options.layout.beside,
		reason: key.problem,
		span: options.span,
		trend: options.trend
	})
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
							...Option.getOrUndefined(appMarkOf(app.name)),
							scheme: theme.scheme,
							symbol: 'app',
							tint: iphonePalettes[theme.scheme].ink2
						}),
						name: app.label,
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
						mark: LogoTile<never>(system, {
							...Option.getOrUndefined(Option.map(model.brand, brand => ({brand}))),
							scheme: theme.scheme,
							symbol: 'bolt'
						}),
						name: model.label,
						value: spendLabel(model.use),
						wrap: true
					})
				)
			)
	]
}

// A key's page, drawn at once from the keys held: the key itself, masked, which a tap replaces and which says why it was refused; its spend over the range, which alone waits on the spend's read; then what each app and each model spent through it.
export function keyColumn(h: PhoneHost, screen: GatewayScreen, theme: Theme, directory: Directory, key: KeyRow) {
	const masked = {
		id: 'key',
		mark: LogoTile<never>(system, {brand: key.provider, scheme: theme.scheme}),
		subtitle: Option.getOrUndefined(key.problem),
		subtitleColor: iphonePalettes[theme.scheme].error,
		value: key.masked
	}
	const credential = screen.writable
		? linkRow<never>(system, theme, {...masked, name: REPLACE, opens: 'inside'}, el =>
				screen.replace(el, 'buttonPress', key.provider)
			)
		: fact<never>(system, theme, {...masked, name: 'Key'})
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
							section<never>(system, 'key', '', credential),
							...usageCell(screen, theme, {
								drawn: Option.map(spent, found => ({
									axis: found.drawing.axis,
									incomplete: keyOver(found.board, found.slots, key.provider).missing > 0,
									unit: 'usd' as const,
									up: found.drawing.bars.keys[key.provider] ?? []
								})),
								failed: 'Couldn’t load spend',
								pick: state.pick,
								read: screen.aiUsage
							}),
							...pipe(
								spent,
								Option.filter(() => screen.directory.usagePeriod === screen.directory.period),
								Option.match({
									onNone: Array.empty,
									onSome: found =>
										spendSections(
											theme,
											spendParts(screen.aiUsage.value, found.board, found.slots, Option.some(key.provider))
										)
								})
							)
						]
					})
				}
			}),
		read: READY,
		title: key.name
	} satisfies ColumnOptions<never>
}
