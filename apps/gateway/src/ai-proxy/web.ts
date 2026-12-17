import {Array, Option, Predicate, String} from 'effect'

import {READY} from '@deslop/components/panes'
import {Button, Field, Form, Input} from '@deslop/components/web/controls'
import type {ButtonVariant} from '@deslop/components/web/controls'
import {Block, Facts} from '@deslop/components/web/detail'
import {Dialog} from '@deslop/components/web/feedback'
import type {DialogOptions} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Chip, Mark} from '@deslop/components/web/status'
import {Cell, Table, TableRow, Text} from '@deslop/components/web/table'
import type {RowTarget, ColumnOptions} from '@deslop/components/web/table'

import type {FixedKeyRow} from './contract.ts'
import {inputValue, keyStatus, replaceWords} from './screen.ts'

import {Pane, SECTION_TITLES} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'

const FORM = 'gateway-replace-key'
const FIELD = 'gateway-key-entry'

const COLUMNS = {
	action: {end: true, label: '', width: 'max-content'},
	key: {label: 'Key', width: 'minmax(64px, max-content)'},
	provider: {label: 'Provider', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

// Replace or Add opens the paste field for the provider's key.
function replaceButton(h: WebHost, screen: ListedScreen, row: FixedKeyRow, options: {readonly variant: ButtonVariant}) {
	const words = replaceWords(row.provider, {saved: row.saved})
	return screen.keys
		.openReplace(
			Button(h, {disabled: screen.keys.busy || !screen.keys.writable, variant: options.variant}).attr(
				'aria-label',
				words.title
			),
			'click',
			row.provider
		)
		.children(words.submit)
}

// The three providers, each with its masked key and why the provider refused it; on the page the row opens the key and replaces it from its own button. An MCP view passes the rows alone and draws them read-only.
export function keysTable(
	h: WebHost,
	rows: readonly FixedKeyRow[],
	options: {readonly link?: (pane: Pane) => ReturnType<typeof RowTarget<never>>; readonly screen?: ListedScreen} = {}
) {
	return Table(h, {
		columns: [COLUMNS.provider, COLUMNS.key, COLUMNS.action],
		key: 'keys',
		label: SECTION_TITLES.keys,
		rows: Array.map(rows, row =>
			TableRow(h, {key: row.provider}).children(
				Cell(h, COLUMNS.provider, {name: true}).children(
					Mark(h, {brand: row.provider}),
					Predicate.isUndefined(options.link)
						? Text(h, {text: row.name})
						: options.link(Pane.cases.Key.make({provider: row.provider})).children(row.name),
					Option.getOrUndefined(Option.map(row.problem, text => Chip(h, {label: text, tone: 'error'})))
				),
				Cell(h, COLUMNS.key, {code: true}).children(Text(h, {text: row.masked})),
				Cell(h, COLUMNS.action).children(
					Predicate.isNotUndefined(options.screen) && replaceButton(h, options.screen, row, {variant: 'default'})
				)
			)
		)
	})
}

// A provider's key: masked, why the provider refused it, and Replace or Add in its bar.
export function keyDetail(h: WebHost, screen: ListedScreen, row: FixedKeyRow) {
	return {
		content: () =>
			Block(h, {key: 'facts', label: 'Details'}).children(
				Facts(h, 'facts', [
					...(row.saved ? [{label: 'Key', value: Text(h, {text: row.masked})}] : []),
					{label: 'Status', value: keyStatus(row).label}
				])
			),
		controls: replaceButton(h, screen, row, {variant: 'primary'}),
		lead: Mark(h, {brand: row.provider}),
		read: READY,
		title: row.name
	} satisfies PaneOptions<never>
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
