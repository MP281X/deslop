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

import type {ListedScreen} from '#identity/screen.ts'
import {SPEND_RANGE} from '#usage/contract.ts'
import type {Usage} from '#usage/screen.ts'
import {spendBlock} from '#usage/web.ts'

const PROVIDER = {label: 'Provider', width: 'minmax(0, 1fr)'} satisfies ColumnOptions
const FORM = 'gateway-replace-key'
const FIELD = 'gateway-key-entry'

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
				const saved = Array.findFirst(keys.rows, row => row.provider === provider && row.saved)
				const revoke = keys.revoke(Button(h, {disabled, variant: 'danger'}), 'click').children('Revoke')
				if (keys.revoking) {
					return {
						actions: [keys.dismiss(Button(h, {disabled: keys.busy}), 'click').children('Cancel'), revoke],
						body: [],
						dismiss: keys.dismiss,
						label: words.revoke,
						open: true,
						pending: keys.busy,
						text: 'Calls using this key will stop.'
					} satisfies DialogOptions<never>
				}
				return {
					actions: [
						...Option.toArray(Option.map(saved, () => revoke)),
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
								label: Option.match(saved, {
									onNone: () => words.field,
									onSome: row => `${words.field} · ${keyLine(row).line}`
								})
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
		Table(h, {
			columns: [PROVIDER],
			groups: [
				TableGroup(h, {
					count: keys.length,
					key: 'keys',
					rows: Array.map(keys, row => {
						const line = keyLine(row)
						return TableRow(h, {key: row.provider, lines: 2}).children(
							Cell(h, PROVIDER, {name: true}).children(
								Mark(h, {brand: row.provider}),
								Text(h, {text: row.name}),
								Meta(h, line.line, Option.none(), {tone: line.refused ? 'error' : undefined})
							)
						)
					}),
					title: 'AI keys'
				})
			],
			headless: true,
			key: 'keys',
			label: 'AI keys'
		})
	]
}
