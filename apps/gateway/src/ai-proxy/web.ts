import {Array, Option} from 'effect'

import type {View} from 'effect/ui'

import type {WebHost} from '@deslop/components/web/page'
import {section} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import {markOf} from '#connections/screen.ts'
import {gatewayRow} from '#figure/web.ts'
import {spendAmount} from '#usage/screen.ts'
import type {Part} from '#usage/screen.ts'

// Each part's spend as a bar against the group's largest, so the heaviest app or model fills its column.
function partRows(h: WebHost, kind: string, parts: readonly Part[], mark: (part: Part) => View.Input<never>) {
	return Array.map(parts, part =>
		gatewayRow(h, {
			amount: {figure: spendAmount(part.use), fraction: part.fraction},
			brand: Option.getOrUndefined(part.brand),
			key: `${kind}:${part.name}`,
			mark: mark(part),
			name: part.label
		})
	)
}

function appRows(h: WebHost, apps: readonly Part[]) {
	return partRows(
		h,
		'app',
		apps,
		// Each app by its icon, as its own server is.
		app => LogoTile(h, {...Option.getOrUndefined(markOf(Option.some({host: `${app.name}.mp281x.xyz`}))), symbol: 'app'})
	)
}

function modelRows(h: WebHost, models: readonly Part[]) {
	return partRows(h, 'model', models, model =>
		LogoTile(h, Option.match(model.brand, {onNone: () => ({symbol: 'bolt'}), onSome: brand => ({brand})}))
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
