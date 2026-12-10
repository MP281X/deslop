import {Match, Option, Predicate, pipe} from 'effect'

import type {View} from 'effect/ui'

import type {Components} from '@deslop/components/components'
import type {PaneLeaf, SheetOptions} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import type {Content} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {DeployScreen} from '#app'

import type {InventoryItem} from './contract.ts'
import {markOf, symbolOf} from './screen.ts'
import {workloadName} from './shared.ts'

export type PhoneLeaf = PaneLeaf<Content<never>>

// What every sheet shares: it closes by swipe, so it has no button of its own.
export type SheetCommon = {
	readonly dismiss: DeployScreen['dismiss']
	readonly label: string
	readonly open: true
	readonly pending: boolean
}

// A workload's logo on the neutral tile: our own app's icon, else the brand of the program it runs, else a symbol.
export function cover(scheme: Scheme, item: InventoryItem) {
	const name = workloadName(item)
	const mark = markOf(name, Option.some(item))
	return LogoTile<never>(system, {
		...(mark !== undefined && {pale: mark.pale, source: mark.source}),
		scheme,
		symbol: symbolOf(name),
		tint: palettes[scheme].secondary
	})
}

// The sheet that shows an app's logs or why an action failed.
export function actionSheet(
	host: PhoneHost,
	ui: Components<PhoneHost, PhoneLeaf, View.Content<never>>,
	dialog: Exclude<NonNullable<DeployScreen['dialog']>, {readonly _tag: 'Expose'}>,
	common: SheetCommon
): SheetOptions<PhoneLeaf> {
	if (Predicate.isTagged(dialog, 'Logs')) {
		return {
			...common,
			body: pipe(
				Match.value(dialog.state),
				Match.when('loading', () => system.Progress<never>()),
				Match.when('failed', () =>
					system
						.Unavailable<never>()
						.prop('title', 'Couldn’t load logs')
						.prop('description', dialog.text)
						.prop('systemImage', 'exclamationmark.triangle')
				),
				Match.when('empty', () =>
					system.Unavailable<never>().prop('title', dialog.text).prop('systemImage', 'doc.text')
				),
				Match.orElse(() => ui.logs(host, dialog.text))
			),
			height: 0.72
		}
	}
	return {...common, body: ui.paragraph(host, dialog.text, true), height: Option.getOrUndefined(ui.regularSheetHeight)}
}
