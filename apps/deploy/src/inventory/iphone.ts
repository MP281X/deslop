import {String, Array, Option, Predicate} from 'effect'

import {SheetKind} from '@deslop/components/model'
import type {PaneLeaf, SheetOptions} from '@deslop/components/model'
import {Modifier} from '@deslop/components/native/modifiers'
import type {Content} from '@deslop/components/native/pane'
import {loadingView, unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

export type PhoneLeaf = PaneLeaf<Content<never>>

// What every sheet shares: what closes it and its title.
export type SheetCommon = {readonly dismiss: DeployScreen['dismiss']; readonly label: string; readonly open: true}

// A failed operation as the system's alert, grown from a view inside the open sheet so it stands over the sheet, which stays as it was under it: OK, or Retry to ask again. The view stays wrapped whether or not anything failed, so it keeps its identity.
export function failureOver(screen: DeployScreen, trigger: PhoneLeaf) {
	const failed = Option.getOrUndefined(screen.failure)
	return system
		.Alert<never>()
		.key('failure')
		.prop('isPresented', Predicate.isNotUndefined(failed))
		.prop('title', failed?.title ?? '')
		.children(
			system.Slot<never>().prop('name', 'trigger').children(trigger),
			system
				.Slot<never>()
				.prop('name', 'actions')
				.children(
					screen.dismissFailure(system.Button<never>().prop('buttonRole', 'cancel').prop('label', 'OK'), 'buttonPress'),
					...(failed?.retry === true
						? [screen.retryFailure(system.Button<never>().prop('label', 'Retry'), 'buttonPress')]
						: [])
				),
			system
				.Slot<never>()
				.prop('name', 'message')
				.children(system.Text<never>().prop('text', failed?.cause ?? ''))
		)
}

const LOG_FONT = Modifier.cases.font.make({design: Option.some('monospaced'), textStyle: Option.some('caption')})

// The sheet that shows an app's logs, which may be dragged to the full height. Each line is its own text under the id it keeps as newer ones arrive: a frame of the stream adds the lines that came and leaves every other one as it was drawn. A stream that dropped keeps them and says so after the last.
export function logsPage(
	screen: DeployScreen,
	scheme: Scheme,
	dialog: Extract<NonNullable<DeployScreen['dialog']>, {readonly _tag: 'Logs'}>,
	common: SheetCommon
) {
	// A Restart that fails while its logs are read says so over them. The sheet opens on the newest line and follows those that arrive.
	function sheet(body: PhoneLeaf) {
		return {
			...common,
			body: failureOver(screen, body),
			kind: SheetKind.cases.Content.make({anchor: Option.some('bottom'), large: true})
		} satisfies SheetOptions<PhoneLeaf>
	}
	if (dialog.state === 'failed') {
		return sheet(
			unavailable<never>(system, {cause: dialog.text, symbol: 'exclamationmark.triangle', title: 'Couldn’t Load Logs'})
		)
	}
	if (dialog.state === 'empty') {
		return sheet(
			unavailable<never>(system, {cause: 'The service has written nothing yet.', symbol: 'doc.text', title: 'No Logs'})
		)
	}
	if (dialog.state === 'loading') return sheet(loadingView<never>(system))
	return sheet(
		system
			.Column<never>()
			.key('lines')
			.prop('alignment', 'leading')
			.prop('spacing', 2)
			.prop('modifiers', [
				Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
			])
			.children(
				Array.map(dialog.rows, line =>
					system
						.Text<never>()
						.key(line.key)
						// An empty line keeps its height.
						.prop('text', String.isEmpty(line.text) ? ' ' : line.text)
						.prop('modifiers', [LOG_FONT])
				),
				Option.getOrUndefined(
					Option.map(dialog.problem, cause =>
						system
							.Text<never>()
							.key('problem')
							.prop('text', `Stopped updating · ${cause}`)
							.prop('modifiers', [
								Modifier.cases.font.make({textStyle: Option.some('caption')}),
								Modifier.cases.foregroundStyle.make({style: iphonePalettes[scheme].warning})
							])
					)
				)
			)
	)
}
