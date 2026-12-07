import {Array, Effect, Function, Match, Option, Predicate, String, pipe} from 'effect'

import {Component, Mount} from 'effect/ui'

import {FONT} from '@deslop/components/web'

import type {DeployScreen} from '#app'

import {HUE} from '#machine/web.ts'
import type {WebHost} from '#machine/web.ts'

const EXPOSURE = 'deploy-exposure'

// A log stays at its end as lines arrive.
const FollowLogs = Mount.make('DeployFollowLogs', {}, (node: HTMLElement) =>
	Effect.as(
		Effect.sync(() => {
			const element = node
			element.scrollTop = element.scrollHeight
		}),
		Component.noop
	)
)

type Dialog = NonNullable<DeployScreen['dialog']>

// What a sheet says: the port to publish, a service's logs, or why an action failed.
function body(h: WebHost, screen: DeployScreen, dialog: Dialog) {
	if (Predicate.isTagged(dialog, 'Expose')) {
		return h.form
			.attr('id', EXPOSURE)
			.style({display: 'grid', gap: '16px'})
			.children(
				h.fieldset
					.style({border: '0', display: 'grid', gap: '10px', margin: '0', padding: '0'})
					.disabled(dialog.pending)
					.children(
						h.legend.style({marginBottom: '6px', padding: '0'}).children('Who can reach it'),
						Array.map(dialog.kinds, kind =>
							h.label
								.key(kind)
								.style({alignItems: 'center', display: 'flex', gap: '10px'})
								.children(
									screen
										.choose(h.input, 'change', event => {
											if (Predicate.hasProperty(event, 'value') && Predicate.isString(event.value)) {
												return Option.some(event.value)
											}
											return Option.none()
										})
										.attrs({name: 'reach', type: 'radio', value: kind})
										.checked(dialog.kind === kind),
									String.capitalize(kind)
								)
						)
					),
				h.p.style({color: 'var(--design-secondary)', margin: '0'}).children(dialog.text),
				screen
					.submit(h.button, 'submit')
					.class('split-button')
					.attrs({'data-prominent': '', form: EXPOSURE, type: 'submit'})
					.style({'--split-hue': HUE, justifySelf: 'end'})
					.disabled(dialog.disabled)
					.children(dialog.pending ? 'Exposing…' : 'Expose')
			)
	}
	if (Predicate.isTagged(dialog, 'Logs')) {
		return pipe(
			Match.value(dialog.state),
			Match.when('loading', () => h.progress.attr('aria-label', dialog.text)),
			Match.when('failed', () => h.p.attr('role', 'alert').children(dialog.text)),
			Match.when('empty', () => h.p.style({color: 'var(--design-secondary)'}).children(dialog.text)),
			Match.orElse(() =>
				h.pre
					.class('design-logs')
					.attr('tabindex', '0')
					.style({margin: '0', maxHeight: '60dvh', overflowY: 'auto'})
					.onMount(FollowLogs({}))
					.children(dialog.text)
			)
		)
	}
	return h.p.attr('role', 'alert').children(dialog.text)
}

// The sheet an open dialog asks for, a modal over the page that Escape or a click outside dismisses.
export function dialogSheet(h: WebHost, screen: DeployScreen) {
	if (screen.dialog === undefined) return undefined
	const sheet = h.dialog
		.modal(screen.dialog.open)
		.attr('closedby', 'any')
		.on('cancel', Function.constUndefined, {preventDefault: 'always'})
	return (screen.dialog.pending ? sheet : screen.dismiss(sheet, 'cancel'))
		.class('design-sheet')
		.attr('aria-label', screen.dialog.label)
		.style({
			background: 'var(--design-canvas)',
			border: '1px solid var(--design-rule)',
			borderRadius: '12px 12px 0 0',
			boxSizing: 'border-box',
			color: 'var(--design-ink)',
			display: undefined,
			flexDirection: 'column',
			fontFamily: FONT,
			fontSize: '14px',
			gap: '16px',
			inset: 'auto 0 0',
			lineHeight: '20px',
			margin: '0 auto',
			maxHeight: Predicate.isTagged(screen.dialog, 'Logs') ? '72dvh' : '100dvh',
			padding: '20px',
			width: 'min(100%, 540px)'
		})
		.children(
			h.h2.style({fontSize: '14px', fontWeight: '600', margin: '0'}).children(screen.dialog.label),
			body(h, screen, screen.dialog)
		)
}
