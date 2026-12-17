import {Array, Option, Predicate, String} from 'effect'

import {Button, Field, Input} from '@deslop/components/web/controls'
import {Dialog} from '@deslop/components/web/feedback'
import type {DialogOptions} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Chip, Mark} from '@deslop/components/web/status'
import {Cell, Table, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'

import {inputValue, replaceWords} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'

const FORM = 'gateway-replace-key'
const FIELD = 'gateway-key-entry'

const COLUMNS = {
	action: {end: true, label: '', width: 'max-content'},
	key: {label: 'Key', width: 'minmax(64px, max-content)'},
	provider: {label: 'Provider', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

// The three providers, each with its masked key and why the provider refused it, and Replace beside it.
export function keysTable(h: WebHost, screen: ListedScreen) {
	const keys = screen.keys
	return Table(h, {
		columns: [COLUMNS.provider, COLUMNS.key, COLUMNS.action],
		key: 'keys',
		label: 'AI keys',
		rows: Array.map(keys.rows, row =>
			TableRow(h, {key: row.provider}).children(
				Cell(h, COLUMNS.provider, {name: true}).children(
					Mark(h, {brand: row.provider}),
					Text(h, {text: row.name}),
					Option.getOrUndefined(Option.map(row.problem, text => Chip(h, {label: text, tone: 'error'})))
				),
				Cell(h, COLUMNS.key, {code: true}).children(Text(h, {text: row.masked})),
				Cell(h, COLUMNS.action).children(
					keys
						.openReplace(
							Button(h, {disabled: keys.busy || !keys.writable}).attr(
								'aria-label',
								`${row.saved ? 'Replace' : 'Add'} ${row.name} key`
							),
							'click',
							row.provider
						)
						.children(row.saved ? 'Replace' : 'Add')
				)
			)
		)
	})
}

// The paste field for a provider's new key: a pasted key saves at once, a typed one on Replace or Return.
export function replaceDialog(h: WebHost, screen: ListedScreen) {
	const keys = screen.keys
	return Dialog(
		h,
		Option.match(keys.replacing, {
			onNone: () =>
				({
					actions: [],
					body: [],
					dismiss: keys.dismiss,
					label: 'Replace key',
					open: false,
					pending: false
				}) satisfies DialogOptions<never>,
			onSome: provider => {
				const words = replaceWords(provider)
				const disabled = keys.busy || !keys.writable
				return {
					actions: [
						keys.dismiss(Button(h, {disabled: keys.busy}), 'click').children('Cancel'),
						Button(h, {disabled: disabled || String.isEmpty(keys.draft), form: FORM, variant: 'primary'}).children(
							keys.busy ? 'Saving…' : words.submit
						)
					],
					body: keys
						.submit(h.form, 'submit', payload => {
							if (!Predicate.hasProperty(payload, 'fields') || !Predicate.hasProperty(payload.fields, 'entry')) {
								return Option.none()
							}
							return Option.liftPredicate(payload.fields.entry, Predicate.isString)
						})
						.attrs({id: FORM, novalidate: ''})
						.children(
							Field(h, {
								control: keys
									.edit(Input(h, {id: FIELD, invalid: Option.isSome(keys.error)}), 'input', inputValue)
									.key(keys.version)
									.attrs({
										autocapitalize: 'none',
										autocomplete: 'off',
										autofocus: '',
										enterkeyhint: 'go',
										name: 'entry',
										placeholder: words.hint,
										readonly: disabled ? '' : undefined,
										spellcheck: 'false',
										type: 'password'
									})
									.value(keys.draft),
								error: Option.getOrUndefined(keys.error),
								id: FIELD,
								label: words.field
							})
						),
					dismiss: keys.dismiss,
					label: words.title,
					open: true,
					pending: keys.busy
				} satisfies DialogOptions<never>
			}
		})
	)
}
