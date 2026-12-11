import {Array, Option, pipe} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {row, section} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import anthropic from './anthropic.svg'
import type {AiProvider} from './contract.ts'
import openai from './openai.svg'
import opencode from './opencode.svg'
import {appName} from './screen.ts'

import type {AiUsageBucket, AiUsageWindow} from '#ai-metering/contract.ts'
import {markOf} from '#connections/screen.ts'

const LOGOS = {anthropic, openai, opencode}

// A provider's logo on the neutral tile.
export function keyTile(h: WebHost, provider: AiProvider) {
	return LogoTile(h, {source: LOGOS[provider], tint: 'currentColor'})
}

// The names one field of a provider's calls takes over the range, such as its apps or its models, in the order first called.
function namesOf(
	usage: Option.Option<AiUsageWindow>,
	provider: AiProvider,
	name: (bucket: AiUsageBucket) => Option.Option<string>
) {
	return pipe(
		Option.match(usage, {onNone: Array.empty<AiUsageBucket>, onSome: window => window.report.series}),
		Array.filter(bucket => Option.contains(bucket.provider, provider)),
		Array.map(name),
		Array.getSomes,
		Array.dedupe
	)
}

// A key's page under its chart: the apps that called through it and the models they used.
export function keyDetail(
	h: WebHost,
	options: {readonly provider: AiProvider; readonly usage: Option.Option<AiUsageWindow>}
) {
	const apps = namesOf(options.usage, options.provider, bucket => bucket.app)
	const models = namesOf(options.usage, options.provider, bucket => bucket.model)
	return [
		Array.isReadonlyArrayNonEmpty(apps) &&
			section(
				h,
				'apps',
				'Apps',
				// Each app by its icon and name, as its own server is.
				Array.map(apps, app =>
					row(h, {
						id: `app:${app}`,
						mark: LogoTile(h, {
							...Option.getOrUndefined(markOf(Option.some({host: `${app}.mp281x.xyz`}))),
							symbol: 'app',
							tint: 'currentColor'
						}),
						name: appName(app)
					})
				)
			),
		Array.isReadonlyArrayNonEmpty(models) &&
			section(
				h,
				'models',
				'Models',
				Array.map(models, name => row(h, {id: `model:${name}`, mono: true, name}))
			)
	]
}
