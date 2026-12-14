import {Array, Function, Option, Predicate, String, pipe} from 'effect'

import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState} from '@deslop/components/native/mirror'
import {fact, linkRow, list, opensMark, readingBar, row, rowAction, section} from '@deslop/components/native/pane'
import type {ColumnLayout, ColumnOptions} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import type {Scheme} from '@deslop/components/tokens'
import {brandInks, iphonePalettes} from '@deslop/components/tokens'

import type {GatewayScreen} from '#app'

import type {AiProvider} from './contract.ts'
import {appName} from './screen.ts'
import type {KeyRow} from './screen.ts'

import {markOf} from '#connections/screen.ts'
import {RESERVED_SPEND, spanned, spendFigure, usageCell} from '#figure/iphone.ts'
import type {Directory} from '#figure/iphone.ts'
import {DirectoryPane, paneId} from '#gateway/screen.ts'
import {keyOver, spendLabel, spendParts} from '#usage/screen.ts'
import type {KeyUse, Part} from '#usage/screen.ts'

function keyTile(scheme: Scheme, provider: AiProvider) {
	return LogoTile<never>(system, {brand: provider, scheme})
}

// Spend shares one scale across keys. A missing read or a wholly unknown cost has no bar.
export function keyRow(
	screen: GatewayScreen,
	theme: Theme,
	key: KeyRow,
	use: Option.Option<KeyUse>,
	peak: number,
	layout: ColumnLayout
) {
	const rejected = Option.isSome(key.problem)
	const spend = Option.getOrUndefined(use)
	const label = Option.match(use, {onNone: Function.constant('—'), onSome: spendLabel})
	const bar = !rejected && Predicate.isNotUndefined(spend) && (spend.cost > 0 || spend.missing === 0)
	const reading =
		bar &&
		readingBar<never>(system, theme.scheme, {
			fraction: peak > 0 ? spend.cost / peak : 0,
			tint: brandInks[key.provider][theme.scheme],
			value: label,
			width: theme.large ? 144 : 64
		})
	return row<never>(system, theme, {
		action: rejected
			? rowAction<never>(system, {disabled: screen.busy || !screen.writable, label: 'Replace'}, el =>
					screen.replace(el, 'buttonPress', key.provider)
				)
			: system
					.Stack<never>()
					.prop('spacing', 8)
					.children(reading, !layout.beside && opensMark<never>(system, 'inside')),
		id: paneId(DirectoryPane.cases.Key.make({provider: key.provider})),
		mark: keyTile(theme.scheme, key.provider),
		name: key.name,
		subtitle: Option.match(key.problem, {onNone: () => key.tail, onSome: problem => `${key.tail} · ${problem}`}),
		subtitleColor: rejected ? iphonePalettes[theme.scheme].error : undefined,
		value: rejected || bar ? undefined : label
	})
}

function modelTile(scheme: Scheme, name: string) {
	const id = String.toLowerCase(name)
	if (String.startsWith(id, 'claude-')) return LogoTile<never>(system, {brand: 'claude', scheme})
	if (String.startsWith(id, 'gpt-')) return LogoTile<never>(system, {brand: 'openai', scheme})
	return LogoTile<never>(system, {scheme, symbol: 'cpu'})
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
						mark: modelTile(theme.scheme, model.name),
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
	const masked = {
		id: 'key',
		mark: keyTile(theme.scheme, key.provider),
		subtitle: Option.getOrUndefined(key.problem),
		subtitleColor: iphonePalettes[theme.scheme].error,
		value: key.masked
	}
	const credential = screen.writable
		? linkRow<never>(system, theme, {...masked, name: 'Replace Key', opens: 'inside'}, el =>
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
									figure: spendFigure(keyOver(found.board, found.slots, key.provider)),
									up: found.drawing.bars.keys[key.provider] ?? []
								})),
								failed: 'Couldn’t Load Spend',
								pick: state.pick,
								read: screen.aiUsage,
								reserved: RESERVED_SPEND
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
