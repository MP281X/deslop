import {Array, Effect, MutableRef, Match, Option, Predicate, String, pipe} from 'effect'

import {Component, Mount} from 'effect/ui'

import {colors} from '@deslop/components/tokens'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {PrimaryButton, list, section, sheet} from '@deslop/components/web/split'
import {caption, form, row} from '@deslop/components/web/styles'
import {LogoTile} from '@deslop/components/web/tile'

import type {DeployScreen} from '#app'

import {opening} from '#machine/web.ts'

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
			.style(form)
			.children(
				dialog.kinds.length === 1
					? h.div
							.class('split-field')
							.style({...row, gap: '8px'})
							.children('Access', h.span.children('Tailnet only'))
					: h.fieldset.disabled(dialog.pending).children(
							h.legend.children('Who can reach it'),
							Array.map(dialog.kinds, kind =>
								h.label
									.key(kind)
									.class('split-field')
									.style({...row, gap: '8px'})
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
				h.p.style(caption).children(dialog.text)
			)
	}
	if (Predicate.isTagged(dialog, 'Logs')) {
		return pipe(
			Match.value(dialog.state),
			Match.when('loading', () => h.progress.attr('aria-label', dialog.text)),
			Match.when('failed', () => h.p.attr('role', 'alert').children(dialog.text)),
			Match.when('empty', () => h.p.style(caption).children(dialog.text)),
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
						h.p.style(caption).attr('role', 'status').children(`Stopped updating · ${cause}`)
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
		PrimaryButton(h, {disabled: dialog.disabled, form: EXPOSURE}).children(dialog.pending ? 'Exposing…' : 'Expose')
	]
}

// The question a Restart waits on: Cancel, then Restart.
function restartSheet(h: WebHost, screen: DeployScreen) {
	const asked = Option.getOrUndefined(screen.restart)
	if (Predicate.isUndefined(asked)) return undefined
	return sheet(h, {
		actions: h.div.children(
			screen.restartCancel(h.button.class('split-button').attr('type', 'button'), 'click').children('Cancel'),
			screen.restartConfirm(PrimaryButton(h, {}), 'click', asked.id).children('Restart')
		),
		body: h.p.style(caption).children('It stops, then starts again.'),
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

// The Exposures page: every HTTPS address under the service it reaches, who reaches it, or why the machine does not serve it in its colour. A row opens its service beside the list.
export function exposuresList(h: WebHost, screen: DeployScreen) {
	return list(h, {
		key: 'exposures',
		rows: [
			Array.isReadonlyArrayNonEmpty(screen.exposures)
				? section(
						h,
						'https',
						'HTTPS',
						Array.map(screen.exposures, site => {
							const open = opening(screen, site.opens)
							return Row.Root(h, {key: site.id}).children(
								Row.Content(h, {current: open.active, target: open.link}).children(
									LogoTile(h, {...site.mark, symbol: 'globe'}),
									Row.Labels(h).children(
										Row.Title(h, {text: site.host}),
										Option.getOrUndefined(
											Option.map(site.line, line =>
												Row.Line(h, {wrap: true})
													.style(site.state.state === 'healthy' ? {} : {color: colors[site.state.state]})
													.children(line)
											)
										)
									),
									Row.Value(h, {text: site.state.text})
								)
							)
						}),
						{count: screen.exposures.length}
					)
				: Row.Root(h, {key: 'empty'}).children(Row.Content(h).children(Row.Title(h, {text: 'No exposures'})))
		]
	})
}
