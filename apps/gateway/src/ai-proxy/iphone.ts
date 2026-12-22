import {Array, String, Option} from 'effect'

import {Control, SheetKind} from '@deslop/components/model'
import type {SheetOptions} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {Modifier} from '@deslop/components/native/modifiers'
import {fact, section, stateMark} from '@deslop/components/native/pane'
import type {Content} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {formField} from '@deslop/components/native/writing-field'
import {iphonePalettes} from '@deslop/components/tokens'

import {isSaved} from './contract.ts'
import type {AiProvider} from './contract.ts'
import {inputValue, keyLine, replaceWords} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'

export function replaceSheet(h: PhoneHost, screen: ListedScreen, theme: Theme, provider: AiProvider) {
	const keys = screen.keys
	// A provider with no key yet is added, not replaced, as on the web.
	const saved = Array.findFirst(keys.rows, item => item.provider === provider && isSaved(item))
	const words = replaceWords(provider, {saved: Option.isSome(saved)})
	return {
		body: system.Group<never>().children(
			formField(h, system, {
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
			// In the sheet itself, so its bar holds one button, which stays in reach over the keyboard.
			Option.getOrUndefined(
				Option.map(saved, () =>
					section<never>(
						system,
						'revoke',
						'',
						keys
							.revoke(system.Button<never>(), 'buttonPress')
							.prop('label', words.revoke)
							.prop('systemImage', 'trash')
							.prop('buttonRole', 'destructive')
							.prop('modifiers', [Modifier.cases.disabled.make({disabled: !keys.revocable})])
					)
				)
			),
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
					Control.cases.Command.make({
						disabled: keys.busy || !keys.writable || String.isEmpty(keys.draft),
						id: 'submit-key',
						label: words.submit,
						symbol: Option.some('checkmark')
					})
				],
				choose: screen.choose
			}
		}),
		label: words.title,
		open: true
	} satisfies SheetOptions<Content<never>>
}
