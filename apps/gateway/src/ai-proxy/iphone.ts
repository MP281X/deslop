import {Array, String, Option} from 'effect'

import {Control, SheetKind} from '@deslop/components/model'
import type {SheetOptions} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {fact, row, rowAction, section, stateMark} from '@deslop/components/native/pane'
import type {Content} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {formField} from '@deslop/components/native/writing-field'
import {iphonePalettes} from '@deslop/components/tokens'

import type {AiProvider} from './contract.ts'
import {inputValue, replaceWords} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'

// Each provider's key, masked, with Replace trailing, or Add for a provider with no key yet; while a new key is on its way its row waits in place and says so.
export function keyRows(screen: ListedScreen, theme: Theme) {
	const keys = screen.keys
	return Array.map(keys.rows, key => {
		const words = replaceWords(key.provider, {saved: key.saved})
		const saving = keys.busy && Option.contains(keys.replacing, key.provider)
		return row<never>(system, theme, {
			action: rowAction<never>(
				system,
				{
					disabled: keys.busy || !keys.writable,
					label: words.submit,
					secondary: true,
					spoken: words.title,
					symbol: key.saved ? 'arrow.triangle.2.circlepath' : 'plus'
				},
				el => keys.openReplace(el, 'buttonPress', key.provider)
			),
			id: key.provider,
			mark: LogoTile<never>(system, {brand: key.provider, scheme: theme.scheme}),
			name: key.name,
			pending: saving,
			subtitle: saving ? words.saving : Option.getOrUndefined(key.problem),
			subtitleColor: saving ? undefined : iphonePalettes[theme.scheme].error,
			value: key.masked
		})
	})
}

export function replaceSheet(h: PhoneHost, screen: ListedScreen, theme: Theme, provider: AiProvider) {
	const keys = screen.keys
	// A provider with no key yet is added, not replaced, as on the web.
	const words = replaceWords(provider, {saved: Array.some(keys.rows, key => key.provider === provider && key.saved)})
	return {
		body: system
			.Group<never>()
			.children(
				formField(h, system, {
					autoFocus: true,
					content: 'key',
					disabled: keys.busy || !keys.writable,
					input: (el, event) => keys.edit(el, event, inputValue),
					key: `entry:${keys.version}`,
					label: words.field,
					placeholder: words.hint,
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
					Control.cases.Command.make({
						disabled: keys.busy || !keys.writable || String.isEmpty(keys.draft),
						id: 'submit-key',
						label: words.submit,
						symbol: Option.some('checkmark')
					})
				],
				choose: screen.toolbar.choose
			}
		}),
		label: words.title,
		open: true
	} satisfies SheetOptions<Content<never>>
}
