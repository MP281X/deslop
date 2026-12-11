import {Match, Option, Predicate, pipe} from 'effect'

import type {View} from 'effect/ui'

import {failureAlert} from '@deslop/components/components'
import type {Components} from '@deslop/components/components'
import type {PaneLeaf, SheetOptions} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {Modifier} from '@deslop/components/native/modifiers'
import type {Content} from '@deslop/components/native/pane'
import {systemText} from '@deslop/components/native/recycled'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {DeployScreen} from '#app'

import type {InventoryItem} from './contract.ts'
import {markOf, symbolOf} from './screen.ts'
import {workloadName} from './shared.ts'

// Lines the logs draw as grey bars while they load.
const LOADING_LOGS = `Starting the service and reading its settings
Listening on its port
Serving the first request from the network
Reading the latest state
Answered in a few milliseconds
Watching for changes`

export type PhoneLeaf = PaneLeaf<Content<never>>

// What every sheet shares: what closes it, its title, and whether its submit is in flight.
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

// The sheet that shows an app's logs, which may be dragged to the full height, or the alert that says why an action failed.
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
				Match.when('loading', () =>
					systemText<never>(system, LOADING_LOGS, 'caption').prop('modifiers', [
						Modifier.cases.font.make({design: Option.some('monospaced'), textStyle: Option.some('caption')}),
						Modifier.cases.redacted.make({reasons: ['placeholder']})
					])
				),
				Match.when('failed', () =>
					unavailable<never>(system, {
						cause: dialog.text,
						symbol: 'exclamationmark.triangle',
						title: 'Couldn’t Load Logs'
					})
				),
				Match.when('empty', () =>
					unavailable<never>(system, {
						cause: 'The service has written nothing yet.',
						symbol: 'doc.text',
						title: 'No Logs'
					})
				),
				Match.orElse(() => ui.logs(host, dialog.text))
			),
			large: true
		}
	}
	return failureAlert<PhoneLeaf>({cause: dialog.text, dismiss: common.dismiss, title: common.label})
}
