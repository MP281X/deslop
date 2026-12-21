import {Array, String, Option} from 'effect'

import {Control, SheetKind} from '@deslop/components/model'
import type {SheetOptions} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {fact, rowAction, section, stateMark} from '@deslop/components/native/pane'
import type {Content} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {formField} from '@deslop/components/native/writing-field'
import {iphonePalettes} from '@deslop/components/tokens'

import type {AiProvider} from './contract.ts'
import {inputValue, keyLine, replaceWords} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'

export function replaceSheet(h: PhoneHost, screen: ListedScreen, theme: Theme, provider: AiProvider) {
	const keys = screen.keys
	// A provider with no key yet is added, not replaced, as on the web.
	const saved = Array.findFirst(keys.rows, item => item.provider === provider && item.saved)
	const words = replaceWords(provider, {saved: Array.some(keys.rows, key => key.provider === provider && key.saved)})
	return {
		body: system
			.Group<never>()
			.children(
				keys.revoking
					? fact<never>(system, theme, {
							action: rowAction<never>(
								system,
								{
									destructive: true,
									disabled: keys.busy || !keys.writable || Option.isNone(saved),
									label: 'Revoke',
									spoken: words.revoke,
									symbol: 'trash'
								},
								el => keys.revoke(el, 'buttonPress')
							),
							id: 'revoke',
							name: 'Calls using this key will stop.',
							wrap: true
						})
					: formField(h, system, {
							autoFocus: Option.isNone(saved),
							content: 'key',
							disabled: keys.busy || !keys.writable,
							input: (el, event) => keys.edit(el, event, inputValue),
							key: `entry:${keys.version}`,
							label: Option.match(saved, {
								onNone: () => words.field,
								onSome: item => `${words.field} · ${keyLine(item).line}`
							}),
							placeholder: words.hint,
							...Option.getOrUndefined(Option.map(saved, item => ({title: keyLine(item).line}))),
							value: keys.draft
						}),
				Option.getOrUndefined(
					Option.map(keys.error, text =>
						section<never>(
							system,
							'error',
							'',
							fact<never>(system, theme, {
								color: iphonePalettes[theme.scheme].error,
								id: 'error',
								mark: stateMark<never>(system, theme.scheme, 'error', 'Error'),
								name: text,
								wrap: true
							})
						)
					)
				)
			),
		dismiss: keys.dismiss,
		kind: SheetKind.cases.Form.make({
			pending: keys.busy,
			toolbar: {
				actions: [
					...(keys.revoking
						? []
						: Option.toArray(
								Option.map(saved, () =>
									Control.cases.Command.make({
										destructive: true,
										disabled: keys.busy || !keys.writable,
										id: 'revoke-key',
										label: 'Revoke',
										symbol: Option.some('trash')
									})
								)
							)),
					...(keys.revoking
						? []
						: [
								Control.cases.Command.make({
									disabled: keys.busy || !keys.writable || String.isEmpty(keys.draft),
									id: 'submit-key',
									label: words.submit,
									symbol: Option.some('checkmark')
								})
							])
				],
				choose: screen.choose
			}
		}),
		label: keys.revoking ? words.revoke : words.title,
		open: true
	} satisfies SheetOptions<Content<never>>
}
