import {Array, Number, Option} from 'effect'

import type {View} from 'effect/ui'

import {usdFigure} from '@deslop/components/format'
import type {WebHost} from '@deslop/components/web/page'
import {section} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import {appName, modelOf} from './screen.ts'

import {markOf} from '#connections/screen.ts'
import {gatewayRow} from '#figure/web.ts'
import type {Part} from '#usage/screen.ts'

// Each part's spend as a bar against the group's largest, so the heaviest app or model fills its column.
function partRows(
	h: WebHost,
	kind: string,
	parts: readonly Part[],
	mark: (part: Part) => View.Input<never>,
	name: (part: Part) => string
) {
	const most = Array.reduce(parts, 1e-9, (largest, part) => Number.max(largest, part.use.cost))
	return Array.map(parts, part =>
		gatewayRow(h, {
			amount: {figure: usdFigure(part.use.cost), fraction: part.use.cost / most},
			key: `${kind}:${part.name}`,
			mark: mark(part),
			name: name(part)
		})
	)
}

function appRows(h: WebHost, apps: readonly Part[]) {
	return partRows(
		h,
		'app',
		apps,
		// Each app by its icon, as its own server is.
		app =>
			LogoTile(h, {...Option.getOrUndefined(markOf(Option.some({host: `${app.name}.mp281x.xyz`}))), symbol: 'app'}),
		app => appName(app.name)
	)
}

function modelRows(h: WebHost, models: readonly Part[]) {
	return partRows(
		h,
		'model',
		models,
		model =>
			LogoTile(
				h,
				Option.match(modelOf(model.name).brand, {onNone: () => ({symbol: 'bolt'}), onSome: brand => ({brand})})
			),
		model => modelOf(model.name).name
	)
}

// The home's spend by app and by model, under the same column of bars as the keys.
export function spendSections(h: WebHost, parts: {readonly apps: readonly Part[]; readonly models: readonly Part[]}) {
	return [
		Array.isReadonlyArrayNonEmpty(parts.apps) &&
			section(h, 'apps', 'Apps', appRows(h, parts.apps), {trailing: 'Spend'}),
		Array.isReadonlyArrayNonEmpty(parts.models) &&
			section(h, 'models', 'Models', modelRows(h, parts.models), {trailing: 'Spend'})
	]
}

// A key's spend by model and by app, side by side where the pane has room.
export function keySpendSections(
	h: WebHost,
	parts: {readonly apps: readonly Part[]; readonly models: readonly Part[]}
) {
	return [
		Array.isReadonlyArrayNonEmpty(parts.models) && section(h, 'models', 'By model', modelRows(h, parts.models)),
		Array.isReadonlyArrayNonEmpty(parts.apps) && section(h, 'apps', 'By app', appRows(h, parts.apps))
	]
}
