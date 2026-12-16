import {Array, Option, Predicate, String} from 'effect'

import {brandMarks} from '@deslop/components/marks'
import {Icon} from '@deslop/components/web'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {PrimaryButton, sheet} from '@deslop/components/web/split'

import {inputValue, replaceWords} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'

const FORM = 'gateway-replace-key'

export function keyRows(h: WebHost, screen: ListedScreen) {
	const keys = screen.keys
	return Array.map(keys.rows, row => {
		const label = replaceWords(row.provider).title
		return Row.Root(h, {key: row.provider})
			.class('gateway-key')
			.children(
				Row.Content(h).children(
					h.img.attrs({alt: '', height: '16', src: brandMarks[row.provider], width: '16'}),
					Row.Labels(h).children(
						Row.Title(h, {text: row.name}),
						Option.getOrUndefined(Option.map(row.problem, text => Row.Status(h, {tone: 'error'}).children(text)))
					),
					Row.Value(h, {text: row.masked})
				),
				keys
					.openReplace(
						Row.Action(h, {disabled: keys.busy || !keys.writable}).attrs({'aria-label': label, title: label}),
						'click',
						row.provider
					)
					.children(Icon(h, 'arrow.clockwise', 15))
			)
	})
}

export function replaceSheet(h: WebHost, screen: ListedScreen) {
	const keys = screen.keys
	return Option.map(keys.replacing, provider => {
		const words = replaceWords(provider)
		const disabled = keys.busy || !keys.writable
		return sheet(h, {
			actions: [
				keys.dismiss(Row.Action(h, {disabled: keys.busy}), 'click').children('Cancel'),
				PrimaryButton(h, {disabled: disabled || String.isEmpty(keys.draft), form: FORM}).children(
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
				.class('split-add')
				.children(
					keys
						.edit(h.input, 'input', inputValue)
						.key(keys.version)
						.attrs({
							'aria-invalid': Option.isSome(keys.error) ? 'true' : undefined,
							'aria-label': words.field,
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
					Option.getOrUndefined(Option.map(keys.error, text => h.p.attr('role', 'alert').children(text)))
				),
			dismiss: keys.dismiss,
			label: words.title,
			open: true,
			pending: keys.busy
		})
	})
}
