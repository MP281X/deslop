import {Array, Effect, Match, Option, Predicate, String, pipe} from 'effect'

import {Component, Mount} from 'effect/ui'

import type {WebHost} from '@deslop/components/web/page'
import {sheet} from '@deslop/components/web/split'

import type {DeployScreen} from '#app'

import {HUE} from '#machine/web.ts'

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

// What a sheet says: the port to publish, or a service's logs.
function body(h: WebHost, screen: DeployScreen, dialog: Dialog) {
	if (Predicate.isTagged(dialog, 'Expose')) {
		return screen
			.submit(h.form)
			.attr('id', EXPOSURE)
			.class('split-form')
			.children(
				dialog.kinds.length === 1
					? h.div.class('split-field').children('Access', h.span.children('Tailnet only'))
					: h.fieldset.disabled(dialog.pending).children(
							h.legend.children('Who can reach it'),
							Array.map(dialog.kinds, kind =>
								h.label
									.key(kind)
									.class('split-field')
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
				h.p.class('split-caption').children(dialog.text)
			)
	}
	if (Predicate.isTagged(dialog, 'Logs')) {
		return pipe(
			Match.value(dialog.state),
			Match.when('loading', () => h.progress.attr('aria-label', dialog.text)),
			Match.when('failed', () => h.p.attr('role', 'alert').children(dialog.text)),
			Match.when('empty', () => h.p.class('split-caption').children(dialog.text)),
			// The lines kept through a drop, then why they stopped arriving.
			Match.orElse(() => [
				h.pre.attr('tabindex', '0').onMount(FollowLogs({})).children(dialog.text),
				...Option.toArray(
					Option.map(dialog.problem, cause =>
						h.p.class('split-caption').attr('role', 'status').children(`Stopped updating · ${cause}`)
					)
				)
			])
		)
	}
	return undefined
}

// The safe action comes first so another Enter cannot publish the port.
function exposeActions(h: WebHost, screen: DeployScreen, dialog: Dialog) {
	if (!Predicate.isTagged(dialog, 'Expose')) return undefined
	return [
		screen
			.dismiss(h.button.class('split-button').attr('type', 'button').disabled(dialog.pending), 'click')
			.children('Cancel'),
		h.button
			.class('split-button')
			.attrs({'data-prominent': '', form: EXPOSURE, type: 'submit'})
			.style({'--split-hue': HUE})
			.disabled(dialog.disabled)
			.children(dialog.pending ? 'Exposing…' : 'Expose')
	]
}

// The question a Restart waits on: Cancel, then Restart.
function restartSheet(h: WebHost, screen: DeployScreen) {
	const asked = Option.getOrUndefined(screen.restart)
	if (asked === undefined) return undefined
	return sheet(h, {
		actions: h.div.children(
			screen.restartCancel(h.button.class('split-button').attr('type', 'button'), 'click').children('Cancel'),
			screen
				.restartConfirm(
					h.button.class('split-button').attrs({'data-prominent': '', type: 'button'}).style({'--split-hue': HUE}),
					'click',
					asked.id
				)
				.children('Restart')
		),
		body: h.p.class('split-caption').children('It stops, then starts again.'),
		dismiss: screen.restartCancel,
		dismissible: true,
		label: `Restart ${asked.name}?`,
		open: true
	})
}

// The sheet an open dialog asks for; Expose stays while it publishes.
export function dialogSheet(h: WebHost, screen: DeployScreen) {
	const restart = restartSheet(h, screen)
	if (restart !== undefined) return restart
	// Why the last operation failed, over whatever sheet it came from, which is there again once this one closes.
	const failed = Option.getOrUndefined(screen.failure)
	if (failed !== undefined) {
		return sheet(h, {
			actions: undefined,
			body: h.p.attr('role', 'alert').children(failed.cause),
			dismiss: screen.dismissFailure,
			dismissible: true,
			label: failed.title,
			open: true
		})
	}
	if (screen.dialog === undefined) return undefined
	return sheet(h, {
		actions: exposeActions(h, screen, screen.dialog),
		body: body(h, screen, screen.dialog),
		dismiss: screen.dismiss,
		dismissible: !screen.dialog.pending,
		label: screen.dialog.label,
		open: screen.dialog.open
	})
}
