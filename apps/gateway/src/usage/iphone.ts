import {Array, Option, pipe} from 'effect'

import {fact, list, section} from '@deslop/components/native/pane'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'

import {USAGE_WORDS} from './screen.ts'
import type {UsageLine} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'

function line(theme: Theme, group: string, found: UsageLine) {
	return fact<never>(system, theme, {
		id: `${group}:${found.id}`,
		label: `${found.name}, ${found.spend}, ${found.tokens} ${USAGE_WORDS.tokens}`,
		name: found.name,
		subtitle: `${found.tokens} ${USAGE_WORDS.tokens}`,
		value: found.spend
	})
}

// The window's spend and tokens: every call's, then each app's and each model's, `~` marking an uncertain figure.
export function usageList(screen: ListedScreen, theme: Theme) {
	return pipe(
		screen.usage,
		Option.filter(usage => !usage.empty),
		Option.match({
			onNone: () => unavailable<never>(system, {symbol: 'chart.bar', title: USAGE_WORDS.empty}),
			onSome: usage =>
				list<never>(system, {
					key: 'usage',
					rows: [
						section<never>(system, 'total', '', line(theme, 'total', usage.total)),
						section<never>(
							system,
							'apps',
							USAGE_WORDS.apps,
							Array.map(usage.apps, found => line(theme, 'app', found)),
							{count: usage.apps.length}
						),
						section<never>(
							system,
							'models',
							USAGE_WORDS.models,
							Array.map(usage.models, found => line(theme, 'model', found)),
							{count: usage.models.length}
						)
					]
				})
		})
	)
}
