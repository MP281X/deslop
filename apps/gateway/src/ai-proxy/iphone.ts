import {Array, String, Option} from 'effect'

import {inZone} from '@deslop/components/format'
import {Control, SheetKind} from '@deslop/components/model'
import type {SheetOptions} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {fact, foldRow, row, rowAction, section, stateMark} from '@deslop/components/native/pane'
import type {Content} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {formField} from '@deslop/components/native/writing-field'
import {iphonePalettes} from '@deslop/components/tokens'

import type {AiProvider, FixedKeyRow} from './contract.ts'
import {inputValue, keyLine, replaceWords} from './screen.ts'

import {Fold, foldId} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'

// A provider's key: its line saying first whether it is saved, refused or not set, with the key masked, and Replace, or Add for a provider with no key yet. While a new key is on its way its row waits in place, the spinner in its button's place, so it never changes height.
function keyEntry(screen: ListedScreen, theme: Theme, key: FixedKeyRow) {
	const words = replaceWords(key.provider, {saved: key.saved})
	const line = keyLine(key)
	return row<never>(system, theme, {
		action: rowAction<never>(
			system,
			{
				disabled: screen.keys.busy || !screen.keys.writable,
				label: words.submit,
				secondary: true,
				spoken: words.title,
				symbol: key.saved ? 'arrow.triangle.2.circlepath' : 'plus'
			},
			el => screen.keys.openReplace(el, 'buttonPress', key.provider)
		),
		id: key.provider,
		mark: LogoTile<never>(system, {brand: key.provider, scheme: theme.scheme}),
		name: key.name,
		pending: screen.keys.busy && Option.contains(screen.keys.replacing, key.provider),
		role: 'fact',
		subtitle: line.line,
		subtitleColor: line.refused ? iphonePalettes[theme.scheme].error : undefined
	})
}

export function keyDetail(screen: ListedScreen, theme: Theme, key: FixedKeyRow) {
	return [
		keyEntry(screen, theme, key),
		...Option.toArray(
			Option.map(key.added, at =>
				fact<never>(system, theme, {
					id: 'saved',
					name: 'Saved',
					value: `${inZone(at, 'day')} · ${inZone(at, 'minute')}`
				})
			)
		)
	]
}

export function keyRows(screen: ListedScreen, theme: Theme, layout: {readonly beside: boolean}) {
	return Array.map(screen.keys.rows, key => {
		if (!layout.beside) return keyEntry(screen, theme, key)
		const fold = Fold.cases.Key.make({id: key.provider})
		const line = keyLine(key)
		return foldRow<never>(system, theme, {
			expanded: Option.exists(screen.fold, found => foldId(found) === foldId(fold)),
			id: key.provider,
			mark: LogoTile<never>(system, {brand: key.provider, scheme: theme.scheme}),
			name: key.name,
			subtitle: line.line,
			subtitleColor: line.refused ? iphonePalettes[theme.scheme].error : undefined,
			toggle: el => screen.toggle(el, 'buttonPress', fold)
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
				choose: screen.choose
			}
		}),
		label: words.title,
		open: true
	} satisfies SheetOptions<Content<never>>
}
