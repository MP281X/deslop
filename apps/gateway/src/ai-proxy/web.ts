import {Array, Option, Predicate, String} from 'effect'

import {Button, Field, Form, Input} from '@deslop/components/web/controls'
import {Dialog} from '@deslop/components/web/feedback'
import type {DialogOptions} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Mark} from '@deslop/components/web/status'
import {Cell, Meta, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'

import type {FixedKeyRow} from './contract.ts'
import {inputValue, keyLine, replaceWords} from './screen.ts'

import {SECTION_TITLES} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'
import {SPEND_RANGE} from '#usage/contract.ts'
import type {Usage} from '#usage/screen.ts'
import {spendBlock} from '#usage/web.ts'

const FORM = 'gateway-replace-key'
const FIELD = 'gateway-key-entry'

const COLUMNS = {
	action: {end: true, label: 'Key', width: 'max-content'},
	provider: {label: 'Provider', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

// Replace or Add opens the paste field for the provider's key.
function replaceButton(h: WebHost, screen: ListedScreen, row: FixedKeyRow) {
	const words = replaceWords(row.provider, {saved: row.saved})
	return screen.keys
		.openReplace(
			Button(h, {disabled: screen.keys.busy || !screen.keys.writable}).attr('aria-label', words.title),
			'click',
			row.provider
		)
		.children(words.submit)
}

// A provider's key: its mark and name, its line saying first whether it is saved, refused or not set, with the key masked, and Replace or Add from the row on the page.
export function keyRow(h: WebHost, row: FixedKeyRow, options: {readonly screen?: ListedScreen} = {}) {
	const line = keyLine(row)
	return TableRow(h, {key: row.provider, lines: 2}).children(
		Cell(h, COLUMNS.provider, {name: true}).children(
			Mark(h, {brand: row.provider}),
			Text(h, {text: row.name}),
			Meta(h, line.line, Option.none(), {tone: line.refused ? 'error' : undefined})
		),
		Predicate.isNotUndefined(options.screen) && Cell(h, COLUMNS.action).children(replaceButton(h, options.screen, row))
	)
}

// The three providers, each with its state and masked key. On the page each row replaces its key from its own button; an MCP view passes the rows alone and reads them, with no column for a button.
// Among a search's results the rows stand under their kind's title and count, as every app groups what it found.
export function keysTable(
	h: WebHost,
	rows: readonly FixedKeyRow[],
	options: {readonly screen?: ListedScreen; readonly title?: string} = {}
) {
	const drawn = Array.map(rows, row => keyRow(h, row, options))
	return Table(h, {
		columns: Predicate.isUndefined(options.screen) ? [COLUMNS.provider] : [COLUMNS.provider, COLUMNS.action],
		headless: true,
		key: 'keys',
		label: SECTION_TITLES.keys,
		...(Predicate.isUndefined(options.title)
			? {rows: drawn}
			: {groups: [TableGroup(h, {count: rows.length, key: 'keys', rows: drawn, title: options.title})]})
	})
}

// The paste field for a provider's new key: a pasted key saves at once, a typed one on its Add or Replace, or Return.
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
				// A provider with no key yet is added, not replaced, as its button said.
				const words = replaceWords(provider, {
					saved: Array.some(keys.rows, row => row.provider === provider && row.saved)
				})
				const disabled = keys.busy || !keys.writable
				return {
					actions: [
						keys.dismiss(Button(h, {disabled: keys.busy}), 'click').children('Cancel'),
						Button(h, {disabled: disabled || String.isEmpty(keys.draft), form: FORM, variant: 'primary'}).children(
							keys.busy ? words.saving : words.submit
						)
					],
					body: keys
						.submit(Form(h, FORM), 'submit', payload => {
							if (!Predicate.hasProperty(payload, 'fields') || !Predicate.hasProperty(payload.fields, 'entry')) {
								return Option.none()
							}
							return Option.liftPredicate(payload.fields.entry, Predicate.isString)
						})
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

export function keyOverview(h: WebHost, keys: readonly FixedKeyRow[], spend: Option.Option<Usage>) {
	return [
		Option.isSome(spend) && spendBlock(h, spend, SPEND_RANGE, {heading: true}),
		keysTable(h, keys, {title: SECTION_TITLES.keys})
	]
}
