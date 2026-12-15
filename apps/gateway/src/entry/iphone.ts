import {String, Option} from 'effect'

import {Control, SheetKind} from '@deslop/components/model'
import type {SheetOptions} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {Modifier} from '@deslop/components/native/modifiers'
import type {Content} from '@deslop/components/native/pane'
import {systemText} from '@deslop/components/native/recycled'
import {system} from '@deslop/components/native/swift-ui'
import {formField} from '@deslop/components/native/writing-field'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {GatewayScreen} from '#app'

import {EntrySheet, entryContent} from './screen.ts'

import {PROVIDERS} from '#ai-proxy/screen.ts'
import {inputValue} from '#gateway/shared.ts'

// The sheet that takes a pasted key or MCP server URL: the list's Add, or one key's Replace. Its title says what it takes and the field's placeholder how; a key pasted whole is saved as it lands. A key stays masked; an address shows so it can be corrected.
export function entrySheet(h: PhoneHost, screen: GatewayScreen, scheme: Scheme, sheet: EntrySheet) {
	const words = EntrySheet.match(sheet, {
		Key: () => ({field: 'Provider key', hint: 'Paste an AI provider key', submit: 'Add', title: 'Add Key'}),
		Replace: found => {
			const provider = PROVIDERS[found.provider]
			return {
				field: `New ${provider.name} key`,
				hint: `Paste a key starting with ${provider.prefix}`,
				submit: 'Replace',
				title: `Replace ${provider.name} Key`
			}
		},
		Server: () => ({field: 'MCP server URL', hint: 'https://example.com/mcp', submit: 'Add', title: 'Add Server'})
	})
	return {
		body: system.Group<never>().children(
			formField(h, system, {
				autoFocus: true,
				content: entryContent(Option.some(sheet), screen.directory.draft),
				disabled: screen.busy,
				input: (el, event) => screen.directory.edit(el, event, inputValue),
				key: `entry:${screen.fieldVersion}`,
				label: words.field,
				placeholder: words.hint,
				value: screen.directory.draft
			}),
			Option.getOrUndefined(
				Option.map(screen.fieldError, text =>
					system
						.Section<never>()
						.key('error')
						.children(
							system
								.Slot<never>()
								.prop('name', 'content')
								.children(
									systemText<never>(system, text, 'footnote').prop('modifiers', [
										Modifier.cases.foregroundStyle.make({style: iphonePalettes[scheme].error})
									])
								)
						)
				)
			)
		),
		dismiss: screen.directory.dismissSheet,
		kind: SheetKind.cases.Form.make({
			pending: screen.busy,
			toolbar: {
				actions: [
					Control.cases.Command.make({
						disabled: screen.busy || String.isEmpty(screen.directory.draft),
						id: 'submit-entry',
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
