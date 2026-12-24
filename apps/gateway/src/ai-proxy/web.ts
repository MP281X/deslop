import {Array, Option, Predicate, String, pipe} from 'effect'

import {DELETE} from '@deslop/components/components'
import {couldNotLoad} from '@deslop/components/format'
import {AnswerRows, Told} from '@deslop/components/web/answer'
import {Button, Field, Form, Input} from '@deslop/components/web/controls'
import {Dialog} from '@deslop/components/web/feedback'
import type {DialogOptions} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Mark} from '@deslop/components/web/status'

import {isSaved} from './contract.ts'
import type {FixedKeyRow} from './contract.ts'
import {inputValue, keyLine, replaceWords} from './screen.ts'

import type {GatewayScreen} from '#home/screen.ts'
import {SPEND_RANGE} from '#usage/contract.ts'
import {spendContext} from '#usage/screen.ts'
import type {Usage} from '#usage/screen.ts'
import {spendBars, spendLead} from '#usage/web.ts'

const FORM = 'gateway-replace-key'
const FIELD = 'gateway-key-entry'

// The paste field for a provider's new key: a pasted key saves at once, a typed one on its Add or Replace, or Return.
export function replaceDialog(h: WebHost, screen: GatewayScreen) {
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
					saved: Array.some(keys.rows, row => row.provider === provider && isSaved(row))
				})
				const disabled = keys.busy || !keys.writable
				const saved = Array.findFirst(keys.rows, row => row.provider === provider && isSaved(row))
				const revoke = keys
					.revoke(Button(h, {disabled: !keys.revocable, variant: 'danger'}), 'click')
					.children(DELETE.label)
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

// What AI cost, a bar a slot, then only a key its provider refuses, as T3 Code answers it; the model reads every key's state in the tool's own answer.
export function keysAnswer(h: WebHost, keys: readonly FixedKeyRow[], spend: Option.Option<Usage>) {
	const refused = Array.filter(keys, row => keyLine(row).refused)
	return [
		spendLead(h, spend, {
			note: Option.match(spend, {
				onNone: () => couldNotLoad('spend'),
				onSome: usage => (usage.empty ? spendContext(usage, SPEND_RANGE) : '')
			})
		}),
		...pipe(
			spend,
			Option.filter(usage => !usage.empty),
			Option.map(usage => spendBars(h, usage, {pending: false, range: SPEND_RANGE})),
			Option.toArray
		),
		Array.isReadonlyArrayNonEmpty(refused) &&
			AnswerRows(
				h,
				Array.map(refused, row => ({
					end: Told(h, {text: row.state, tone: Option.some('error')}),
					key: row.provider,
					lead: Mark(h, {brand: row.provider}),
					note: row.masked,
					title: row.name
				}))
			)
	]
}
