import {Array, Function, Option} from 'effect'

import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState} from '@deslop/components/native/mirror'
import {Modifier} from '@deslop/components/native/modifiers'
import {linkRow, list, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {GatewayScreen} from '#app'

import type {AiProvider} from './contract.ts'
import {appName} from './screen.ts'
import type {KeyRow} from './screen.ts'

import {markOf} from '#connections/screen.ts'
import {PAGE_CHART, RESERVED_SPEND, spanned, spendFigure, usageCell} from '#figure/iphone.ts'
import type {Directory} from '#figure/iphone.ts'
import {barsOf, keyOver, spendLabel, spendParts} from '#usage/screen.ts'
import type {Part} from '#usage/screen.ts'

// The provider marks rasterized for Fabric’s image host.
const DARK_MARKS = {
	anthropic:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAMAAABg3Am1AAAABlBMVEUAAAD///+l2Z/dAAAAAXRSTlMAQObYZgAAAIdJREFUSMft1EEOwCAIRFH+/S/dTZNWHQdc2HZRdiAvkWCM+OODwRkqc/1nD5mARTGA7FLbAQzCDoEAVmDFGwCkmA5xHRTFrVy71L28BaCAGcJeW4mulI/tX5ADxW2DFcMQsChSEE+D/lTUmlS0+81oYJan+82bXQSQASYgpqARlX+nSeOPQhyJgAN2i4FPjAAAAABJRU5ErkJggg==',
	openai:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAMAAABg3Am1AAAABlBMVEUAAAD///+l2Z/dAAAAAXRSTlMAQObYZgAAALlJREFUSMftlEsOhEAIROH+l3YShanqBpp2YVzIZqJTj7+IfPZa059tyjcQk7Yp12gvEukb5djfoCsJyH92khfsCvvRXH4B/2cEo3pPwDNhD1F/HMBxrAEaQDYLc+jeNWhxCgz97AIYpAayRodFY8bKjsIQ0gdmQpcAIZR+CuCwFEcpIUBBsIZyN4Azbb7fnFnQ6LBNQptR3YHxw9TpZU5ovXgjQTdDZEFQlZ3bB8Tmhb1xwzfknz1sB7lgAXbWDSmJAAAAAElFTkSuQmCC',
	opencode:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAMAAABg3Am1AAAAzFBMVEUTEBASDw8RDg4WExMrKSkvLCwtKioXFRXJyMjk4+Pi4uLj4+PT0tI3NDQQDQ3////t7e08OTn9/f3w8PDt7Ozv7+/8/PxeXFw6Nzc6ODhTUVHn5+cNCgoOCwvi4eE7OTkPDAwuLCxDQUEYFhYbGBgZFhY2NDTx8fFvbm5PTU1RT09QTU1mZGTq6eny8vJ3dXVYVlZaWFhZV1dubGzr6up2dXVtbGx1dHRWVFRXVVVsamr08/OHhYV/fX3u7u7q6urc3Nw5NjY8OjoaFxdQhDe6AAAAx0lEQVRIx+3V2Q7BQBSAYS1t6WZKUfu+b0UVRSnv/05uDpGYSY6kgqTf5cz5L89MLBb5MI5n4Bjz8YRAJUr0gk8kUzKFomo6PRDkNBUx/i3IZE0CzFweEWQLlgGKpTIiMK2KDqpiDRE8Xb+ehBPUGxzQm6ig1e6Abk9BBP3BcATGkykimM3tBViuHEywfgS2GwXfCzZbG+w8TLA/eC7wjgSzov7JuSOYFf3BZ+aNQFR9QuGfA3rASdrFoLgEV9YHoTMw5iPhuQFhXEtWW3wiVgAAAABJRU5ErkJggg=='
}

const LIGHT_MARKS = {
	...DARK_MARKS,
	anthropic:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAMAAABg3Am1AAAABlBMVEUAAAAXFxsz6EFAAAAAAXRSTlMAQObYZgAAAIdJREFUSMft1EEOwCAIRFH+/S/dTZNWHQdc2HZRdiAvkWCM+OODwRkqc/1nD5mARTGA7FLbAQzCDoEAVmDFGwCkmA5xHRTFrVy71L28BaCAGcJeW4mulI/tX5ADxW2DFcMQsChSEE+D/lTUmlS0+81oYJan+82bXQSQASYgpqARlX+nSeOPQhyJgAN2i4FPjAAAAABJRU5ErkJggg==',
	openai:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAMAAABg3Am1AAAABlBMVEUAAAAXFxsz6EFAAAAAAXRSTlMAQObYZgAAALlJREFUSMftlEsOhEAIROH+l3YShanqBpp2YVzIZqJTj7+IfPZa059tyjcQk7Yp12gvEukb5djfoCsJyH92khfsCvvRXH4B/2cEo3pPwDNhD1F/HMBxrAEaQDYLc+jeNWhxCgz97AIYpAayRodFY8bKjsIQ0gdmQpcAIZR+CuCwFEcpIUBBsIZyN4Azbb7fnFnQ6LBNQptR3YHxw9TpZU5ovXgjQTdDZEFQlZ3bB8Tmhb1xwzfknz1sB7lgAXbWDSmJAAAAAElFTkSuQmCC'
}

// A provider's logo on the neutral tile.
export function keyTile(scheme: Scheme, provider: AiProvider) {
	return LogoTile<never>(system, {
		scheme,
		source: scheme === 'light' ? LIGHT_MARKS[provider] : DARK_MARKS[provider],
		tint: palettes[scheme].secondary
	})
}

// A row that says something and opens nothing: it carries no selection tag, so a tap in a list that selects leaves it alone.
function fact(options: Parameters<typeof row<never>>[1]) {
	return row<never>(system, options).prop('modifiers', [
		Modifier.cases.alignmentGuide.make({guide: 'listRowSeparatorLeading', value: 0})
	])
}

// What was spent by app and by model, each row ending in its spend: the home's over every key, a key's page over its own.
export function spendSections(
	scheme: Scheme,
	parts: {readonly apps: readonly Part[]; readonly models: readonly Part[]}
) {
	return [
		Array.isReadonlyArrayNonEmpty(parts.apps) &&
			section<never>(
				system,
				'apps',
				'Apps',
				// Each app by its icon and name, as its own server is.
				Array.map(parts.apps, app =>
					fact({
						id: `app:${app.name}`,
						mark: LogoTile<never>(system, {
							...Option.getOrUndefined(markOf(Option.some({host: `${app.name}.mp281x.xyz`}))),
							scheme,
							symbol: 'app',
							tint: palettes[scheme].secondary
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
					fact({id: `model:${model.name}`, mono: true, name: model.name, value: spendLabel(model.use)})
				)
			)
	]
}

// A key's page, drawn at once from the keys held: the key itself, masked, which a tap replaces and which says why it was refused; its spend over the range, which alone waits on the spend's read; then what each app and each model spent through it.
export function keyColumn(h: PhoneHost, screen: GatewayScreen, scheme: Scheme, directory: Directory, key: KeyRow) {
	return {
		content: () =>
			BoardState(h, {
				key: `detail:key:${key.provider}`,
				props: {
					first: Option.match(directory.board, {onNone: Function.constant(0), onSome: found => found.first}),
					span: Option.some(screen.directory.usagePeriod)
				},
				view: state => {
					const spent = Option.filter(spanned(directory.board, Option.fromUndefinedOr(state.slot)), () =>
						Option.isSome(screen.aiUsage.value)
					)
					return list<never>(system, {
						key: `key:${key.provider}`,
						rows: [
							section<never>(
								system,
								'key',
								'',
								linkRow<never>(
									system,
									{
										id: 'key',
										name: 'Key',
										opens: 'inside',
										subtitle: Option.getOrUndefined(key.problem),
										subtitleColor: palettes[scheme].error,
										value: key.masked
									},
									el => screen.replace(el, 'buttonPress', key.provider)
								)
							),
							usageCell(screen, scheme, {
								drawn: Option.map(spent, found => ({
									board: found.board,
									figure: spendFigure(keyOver(found.board, found.slots, key.provider)),
									up: barsOf(found.board, directory.hue).keys[key.provider] ?? []
								})),
								failed: 'Couldn’t Load Spend',
								height: PAGE_CHART,
								hue: directory.hue,
								pick: state.pick,
								ranged: true,
								read: screen.aiUsage,
								reserved: RESERVED_SPEND
							}),
							...Option.match(spent, {
								onNone: Array.empty,
								onSome: found =>
									spendSections(
										scheme,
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
