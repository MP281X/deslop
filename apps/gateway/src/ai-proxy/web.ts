import {Array, Option} from 'effect'

import {Icon} from '@deslop/components/web'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {LogoTile} from '@deslop/components/web/tile'

import {appName} from './screen.ts'

import {markOf} from '#connections/screen.ts'
import {counted} from '#figure/web.ts'
import {spendLabel} from '#usage/screen.ts'
import type {Part} from '#usage/screen.ts'

export function spendSections(h: WebHost, parts: {readonly apps: readonly Part[]; readonly models: readonly Part[]}) {
	return [
		Array.isReadonlyArrayNonEmpty(parts.apps) &&
			counted(
				h,
				'apps',
				'Apps',
				'Spend',
				Array.map(parts.apps, app =>
					Row.Root(h, {key: app.name}).children(
						Row.Content(h).children(
							LogoTile(h, {
								...Option.getOrUndefined(markOf(Option.some({host: `${app.name}.mp281x.xyz`}))),
								symbol: 'app',
								tint: 'currentColor'
							}),
							Row.Title(h, {text: appName(app.name)}),
							Row.Value(h, {text: spendLabel(app.use)})
						)
					)
				)
			),
		Array.isReadonlyArrayNonEmpty(parts.models) &&
			counted(
				h,
				'models',
				'Models',
				'Spend',
				Array.map(parts.models, model =>
					Row.Root(h, {key: model.name}).children(
						Row.Content(h).children(
							Icon(h, 'bolt', 16),
							Row.Title(h, {text: model.name, wrap: true}).class('gateway-code'),
							Row.Value(h, {text: spendLabel(model.use)})
						)
					)
				)
			)
	]
}
