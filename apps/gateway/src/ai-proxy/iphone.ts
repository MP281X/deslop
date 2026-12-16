import {Array, String, Option} from 'effect'

import {Control, SheetKind} from '@deslop/components/model'
import type {SheetOptions} from '@deslop/components/model'
import {iconModifiers} from '@deslop/components/native/commands'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {Modifier} from '@deslop/components/native/modifiers'
import {row, stateMark} from '@deslop/components/native/pane'
import type {Content} from '@deslop/components/native/pane'
import {systemText} from '@deslop/components/native/recycled'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {formField} from '@deslop/components/native/writing-field'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {AiProvider} from './contract.ts'
import {inputValue, replaceWords} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'

export function keyRows(screen: ListedScreen, theme: Theme) {
	const keys = screen.keys
	return Array.map(keys.rows, key => {
		const label = replaceWords(key.provider).title
		return row<never>(system, theme, {
			action: keys.openReplace(
				system
					.Button<never>()
					.prop('label', label)
					.prop('systemImage', 'arrow.triangle.2.circlepath')
					.prop('modifiers', [
						...iconModifiers(label),
						Modifier.cases.buttonStyle.make({style: 'glass'}),
						Modifier.cases.disabled.make({disabled: keys.busy || !keys.writable})
					]),
				'buttonPress',
				key.provider
			),
			id: key.provider,
			mark: LogoTile<never>(system, {brand: key.provider, scheme: theme.scheme}),
			name: key.name,
			subtitle: Option.getOrUndefined(key.problem),
			subtitleColor: iphonePalettes[theme.scheme].error,
			value: key.masked
		})
	})
}

export function replaceSheet(h: PhoneHost, screen: ListedScreen, scheme: Scheme, provider: AiProvider) {
	const words = replaceWords(provider)
	const keys = screen.keys
	return {
		body: system.Group<never>().children(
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
					system
						.Section<never>()
						.key('error')
						.children(
							system
								.Slot<never>()
								.prop('name', 'content')
								.children(
									system
										.Stack<never>()
										.prop('spacing', 8)
										.children(
											stateMark<never>(system, scheme, 'error', 'Error'),
											systemText<never>(system, text, 'footnote').prop('modifiers', [
												Modifier.cases.foregroundStyle.make({style: iphonePalettes[scheme].error})
											])
										)
								)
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
