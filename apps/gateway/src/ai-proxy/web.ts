import {Array, Option} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {row, section} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import anthropic from './anthropic.svg'
import type {AiProvider} from './contract.ts'
import openai from './openai.svg'
import opencode from './opencode.svg'
import {appName} from './screen.ts'

import {markOf} from '#connections/screen.ts'
import {spendLabel} from '#usage/screen.ts'
import type {Part} from '#usage/screen.ts'

const LOGOS = {anthropic, openai, opencode}

// A provider's logo on the neutral tile.
export function keyTile(h: WebHost, provider: AiProvider) {
	return LogoTile(h, {source: LOGOS[provider], tint: 'currentColor'})
}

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
					row(h, {
						id: `app:${app.name}`,
						mark: LogoTile(h, {
							...Option.getOrUndefined(markOf(Option.some({host: `${app.name}.mp281x.xyz`}))),
							symbol: 'app',
							tint: 'currentColor'
						}),
						name: appName(app.name),
						value: spendLabel(app.use),
						wrap: true
					})
				)
			),
		Array.isReadonlyArrayNonEmpty(parts.models) &&
			section(
				h,
				'models',
				'Models',
				Array.map(parts.models, model =>
					row(h, {id: `model:${model.name}`, mono: true, name: model.name, value: spendLabel(model.use), wrap: true})
				)
			)
	]
}
