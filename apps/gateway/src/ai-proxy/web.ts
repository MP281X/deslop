import {Array, Option} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {section} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import {appName} from './screen.ts'

import {markOf} from '#connections/screen.ts'
import {spendLabel} from '#usage/screen.ts'
import type {Part} from '#usage/screen.ts'

// The same selected interval drives the chart, totals and breakdown.
export function spendSections(h: WebHost, parts: {readonly apps: readonly Part[]; readonly models: readonly Part[]}) {
	return [
		Array.isReadonlyArrayNonEmpty(parts.apps) &&
			section(
				h,
				'apps',
				'Apps',
				// Each app by its icon and name, as its own server is.
				Array.map(parts.apps, app =>
					Row.Root(h, {key: `app:${app.name}`})
						.class('gateway-line')
						.children(
							Row.Content(h)
								.class('gateway-line-content')
								.children(
									LogoTile(h, {
										...Option.getOrUndefined(markOf(Option.some({host: `${app.name}.mp281x.xyz`}))),
										symbol: 'app',
										tint: 'currentColor'
									}),
									Row.Title(h, {text: appName(app.name), wrap: true}).class('gateway-line-title'),
									Row.Value(h, {text: spendLabel(app.use), wrap: true}).class('gateway-line-value')
								)
						)
				)
			),
		Array.isReadonlyArrayNonEmpty(parts.models) &&
			section(
				h,
				'models',
				'Models',
				Array.map(parts.models, model =>
					Row.Root(h, {code: true, key: `model:${model.name}`})
						.class('gateway-line')
						.children(
							Row.Content(h)
								.class('gateway-line-content')
								.children(
									Row.Title(h, {text: model.name, wrap: true}).class('gateway-line-title gateway-line-code'),
									Row.Value(h, {text: spendLabel(model.use), wrap: true}).class('gateway-line-value')
								)
						)
				)
			)
	]
}
