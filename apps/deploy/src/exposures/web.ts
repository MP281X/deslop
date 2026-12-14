import {Array, Effect, MutableRef, Match, Option, Predicate, String, pipe} from 'effect'

import {Component, Mount} from 'effect/ui'

import type {WebHost} from '@deslop/components/web/page'
import {PrimaryButton, sheet} from '@deslop/components/web/split'
import {splitCaption, splitField, splitForm} from '@deslop/components/web/styles/split'

import type {DeployScreen} from '#app'

const EXPOSURE = 'deploy-exposure'

// Keep the reader’s place until they return to within two lines of the tail.
const FollowLogs = Mount.make('DeployFollowLogs', {}, (node: HTMLElement) =>
	Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => {
				const element = node
				const following = MutableRef.make(true)
				function scroll() {
					MutableRef.set(following, element.scrollHeight - element.scrollTop - element.clientHeight <= 32)
				}
				function follow() {
					if (MutableRef.get(following)) element.scrollTop = element.scrollHeight
				}
				const observer = new MutationObserver(follow)
				observer.observe(element, {characterData: true, childList: true, subtree: true})
				element.addEventListener('scroll', scroll, {passive: true})
				follow()
				return () => {
					observer.disconnect()
					element.removeEventListener('scroll', scroll)
				}
			}),
			() => Effect.never,
			cleanup => Effect.sync(cleanup)
		),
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
			.style(splitForm)
			.children(
				dialog.kinds.length === 1
					? h.div.class('split-field').style(splitField).children('Access', h.span.children('Tailnet only'))
					: h.fieldset.disabled(dialog.pending).children(
							h.legend.children('Who can reach it'),
							Array.map(dialog.kinds, kind =>
								h.label
									.key(kind)
									.class('split-field')
									.style(splitField)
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
				h.p.class('split-caption').style(splitCaption).children(dialog.text)
			)
	}
	if (Predicate.isTagged(dialog, 'Logs')) {
		return pipe(
			Match.value(dialog.state),
			Match.when('loading', () => h.progress.attr('aria-label', dialog.text)),
			Match.when('failed', () => h.p.attr('role', 'alert').children(dialog.text)),
			Match.when('empty', () => h.p.class('split-caption').style(splitCaption).children(dialog.text)),
			// The lines kept through a drop, then why they stopped arriving.
			Match.orElse(() => [
				h.pre
					.class('deploy-logs')
					.attr('tabindex', '0')
					.onMount(FollowLogs({}))
					.children(
						pipe(
							dialog.lines,
							Option.getOrElse(Array.empty),
							Array.map(line => h.span.key(line.key).children(String.isEmpty(line.text) ? ' ' : line.text))
						)
					),
				...Option.toArray(
					Option.map(dialog.problem, cause =>
						h.p
							.class('split-caption')
							.style(splitCaption)
							.attr('role', 'status')
							.children(`Stopped updating · ${cause}`)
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
		PrimaryButton(h, {accent: 'deploy', disabled: dialog.disabled, form: EXPOSURE}).children(
			dialog.pending ? 'Exposing…' : 'Expose'
		)
	]
}

// The question a Restart waits on: Cancel, then Restart.
function restartSheet(h: WebHost, screen: DeployScreen) {
	const asked = Option.getOrUndefined(screen.restart)
	if (Predicate.isUndefined(asked)) return undefined
	return sheet(h, {
		actions: h.div.children(
			screen.restartCancel(h.button.class('split-button').attr('type', 'button'), 'click').children('Cancel'),
			screen.restartConfirm(PrimaryButton(h, {accent: 'deploy'}), 'click', asked.id).children('Restart')
		),
		body: h.p.class('split-caption').style(splitCaption).children('It stops, then starts again.'),
		dismiss: screen.restartCancel,
		label: `Restart ${asked.name}?`,
		open: true,
		pending: false
	})
}

// The sheet an open dialog asks for; Expose stays while it publishes.
export function dialogSheet(h: WebHost, screen: DeployScreen) {
	const restart = restartSheet(h, screen)
	if (Predicate.isNotUndefined(restart)) return restart
	// Why the last operation failed, over whatever sheet it came from, which is there again once this one closes.
	const failed = Option.getOrUndefined(screen.failure)
	if (Predicate.isNotUndefined(failed)) {
		return sheet(h, {
			actions: undefined,
			body: h.p.attr('role', 'alert').children(failed.cause),
			dismiss: screen.dismissFailure,
			label: failed.title,
			open: true,
			pending: false
		})
	}
	if (Predicate.isUndefined(screen.dialog)) return undefined
	return sheet(h, {
		actions: exposeActions(h, screen, screen.dialog),
		body: body(h, screen, screen.dialog),
		dismiss: screen.dismiss,
		label: screen.dialog.label,
		open: screen.dialog.open,
		pending: screen.dialog.pending
	})
}
