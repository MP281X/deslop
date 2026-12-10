import {Array, Option, String, pipe} from 'effect'

import type {heroMetrics} from '@deslop/components/native/hero'
import type {chartCell} from '@deslop/components/native/pane'
import {list, row, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {AiProvider} from './contract.ts'

import type {AiUsageBucket, AiUsageWindow} from '#ai-metering/contract.ts'
import {markOf} from '#connections/screen.ts'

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
export function keyDetail(options: {
	readonly chart: ReturnType<typeof chartCell<never>>
	readonly hero: ReturnType<typeof heroMetrics<never>>
	readonly provider: AiProvider
	readonly scheme: Scheme
	readonly usage: Option.Option<AiUsageWindow>
}) {
	const apps = namesOf(options.usage, options.provider, bucket => bucket.app)
	const models = namesOf(options.usage, options.provider, bucket => bucket.model)
	return list<never>(system, {
		key: `key:${options.provider}`,
		rows: [
			options.hero,
			options.chart,
			Array.isReadonlyArrayNonEmpty(apps) &&
				section<never>(
					system,
					'apps',
					'Apps',
					// Each app by its icon and name, as its own server is.
					Array.map(apps, app =>
						row<never>(system, {
							id: `app:${app}`,
							mark: LogoTile<never>(system, {
								...Option.getOrUndefined(markOf(Option.some({host: `${app}.mp281x.xyz`}))),
								scheme: options.scheme,
								symbol: 'app',
								tint: palettes[options.scheme].secondary
							}),
							name: String.capitalize(app)
						})
					)
				),
			Array.isReadonlyArrayNonEmpty(models) &&
				section<never>(
					system,
					'models',
					'Models',
					Array.map(models, name => row<never>(system, {id: `model:${name}`, mono: true, name}))
				)
		]
	})
}
