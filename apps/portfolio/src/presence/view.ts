import {Array, DateTime, Effect, Number, Option, Schema, Stream, pipe} from 'effect'

import {AtomRegistry} from 'effect/reactivity'
import {Component, Head, Mount, Subscription} from 'effect/ui'

import {countFormat} from '@deslop/components/format'
import {Icon} from '@deslop/components/web'
import type {WebHost, WebVocabulary} from '@deslop/components/web/page'

import {PresenceMessage, PresenceModel, initialPresence, presenceSubscriptions} from './screen.ts'
import type {PresenceHost} from './screen.ts'
import {botLaps, cursorLayout} from './shared.ts'

import {COMMIT_PLACES, commitTrailChanges} from '#commits/screen.ts'
import {PrintedCv} from '#cv/view.ts'
import {ProfileScreen} from '#profile/shared.ts'
import {ReadingSections} from '#profile/view.ts'

// Position the arrow in the input event itself. Until a pointer arrives the browser keeps its native cursor.
const Pointer = Mount.make(
	'Portfolio/Pointer',
	{},
	Effect.fnUntraced(function* (cursor: HTMLElement) {
		const options = {signal: yield* Effect.abortSignal}
		const page = cursor.closest('main')
		function hide() {
			cursor.removeAttribute('data-pointing')
			cursor.style.removeProperty('--pointer-x')
			cursor.style.removeProperty('--pointer-y')
		}
		function follow(event: PointerEvent) {
			if (event.pointerType === 'touch') {
				hide()
				return
			}
			cursor.style.setProperty('--pointer-x', `${event.clientX}px`)
			cursor.style.setProperty('--pointer-y', `${event.clientY}px`)
			cursor.toggleAttribute('data-left', event.clientX > innerWidth - 14)
			cursor.toggleAttribute('data-up', event.clientY > innerHeight - 14)
			cursor.toggleAttribute('data-pointing', true)
		}
		page?.addEventListener('pointermove', follow, options)
		page?.addEventListener('pointerdown', follow, options)
		page?.addEventListener('pointercancel', hide, options)
		page?.addEventListener('pointerleave', hide, options)
		addEventListener('blur', hide, options)
		addEventListener('resize', hide, options)
		return Component.noop
	})
)

type RosterMode = typeof RosterMode.Type
// How the list of who is looking stands: closed, peeked at by hover or focus, or pinned open by a press.
export const RosterMode = Schema.Literals(['closed', 'peek', 'pinned'])

// Hover and keyboard focus preview the list of who is looking; a press keeps it open while the pointer moves away; Escape or a press outside closes it.
const Roster = Mount.make(
	'Portfolio/Roster',
	{},
	Effect.fnUntraced(function* (root: HTMLElement) {
		const options = {signal: yield* Effect.abortSignal}
		const button = root.querySelector('button')
		const list = root.querySelector('ul')
		function reveal(mode: RosterMode) {
			root.toggleAttribute('data-pinned', mode === 'pinned')
			button?.setAttribute('aria-expanded', `${mode !== 'closed'}`)
			list?.toggleAttribute('hidden', mode === 'closed')
		}
		root.addEventListener('pointerenter', event => {
			if (event.pointerType === 'mouse' && !root.hasAttribute('data-pinned')) reveal('peek')
		})
		root.addEventListener('pointerleave', event => {
			if (event.pointerType === 'mouse' && !root.matches('[data-pinned], :focus-within')) reveal('closed')
		})
		button?.addEventListener('focus', () => {
			if (button.matches(':focus-visible')) reveal('peek')
		})
		button?.addEventListener('click', () => {
			reveal(root.hasAttribute('data-pinned') ? 'closed' : 'pinned')
		})
		root.addEventListener('focusout', event => {
			if (!(event.relatedTarget instanceof Node && root.contains(event.relatedTarget))) reveal('closed')
		})
		root.ownerDocument.addEventListener(
			'pointerdown',
			event => {
				if (event.target instanceof Node && !root.contains(event.target)) reveal('closed')
			},
			options
		)
		root.ownerDocument.addEventListener(
			'keydown',
			event => {
				if (event.key !== 'Escape') return
				if (list?.contains(root.ownerDocument.activeElement) === true) button?.focus()
				reveal('closed')
			},
			options
		)
		return Component.noop
	})
)

function nameTag<M>(h: WebHost<M>, name: string) {
	return h.span.class('portfolio-name').children(name)
}

// A visitor's arrow in their colour.
function arrow<M>(h: WebHost<M>) {
	return h.span.class('portfolio-arrow').children(Icon(h, 'cursorarrow'))
}

// Runs an element round its lap for as long as it is on the page, in step with every other window. The browser moves it on its own: no script runs.
const Lap = Mount.make(
	'Portfolio/Lap',
	{
		args: {
			frames: Schema.Array(Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Finite]))),
			millis: Schema.Finite
		}
	},
	(element: HTMLElement, lap) =>
		Effect.as(
			Effect.acquireRelease(
				Effect.map(DateTime.now, now => {
					const delay = -(DateTime.toEpochMillis(now) % lap.millis)
					return element.animate([...lap.frames], {delay, duration: lap.millis, iterations: Infinity})
				}),
				// The browser would keep an endless lap, and its element, for good.
				animation => Effect.sync(() => animation.cancel())
			),
			Component.noop
		)
)

// The two bots on their way round a window of this size, their trails first. The robot under the name shows where the name would cover the text.
function Bots<M>(h: WebHost<M>, width: number, height: number) {
	const bots = botLaps({height, width})
	return h.div.key(`${width}x${height}`).children(
		h.div.class('portfolio-trails').children(
			Array.flatMap(bots, bot =>
				Array.map(bot.trail, (frames, index) =>
					h.i
						.key(`${bot.name}${index}`)
						.style({background: bot.color})
						.onMount(Lap({frames, millis: bot.millis}))
				)
			)
		),
		Array.map(bots, bot =>
			h.div
				.key(bot.name)
				.class('portfolio-cursor', 'bot')
				.style({'--cursor-color': bot.color})
				.onMount(Lap({frames: bot.cursor, millis: bot.millis}))
				.children(
					arrow(h),
					Icon(h, 'robot'),
					nameTag(h, bot.name).onMount(Lap({frames: bot.named, millis: bot.millis}))
				)
		)
	)
}

// The page's foot: the legal line at its start, where it never moves, and who is looking at its end once the room answers: the count, which opens the list of their names. It keeps the open list independent of the animation clock.
function Footer<M>(h: WebHost<M>, color: PresenceModel['color'], roster: PresenceModel['roster']) {
	const year = DateTime.getPartUtc(DateTime.nowUnsafe(), 'year')
	return h.footer.children(
		h.div.children(
			// Italian law asks a VAT holder's website to show the number on its home page.
			h.span
				.class('portfolio-legal')
				.children(`© ${year}`, h.span.children(` ${ProfileScreen.name}`), ` · VAT ${ProfileScreen.profile.vat}`),
			Array.map(Option.toArray(roster), people =>
				h.div
					.class('portfolio-presence')
					.onMount(Roster({}))
					.children(
						h.button
							.attrs({'aria-controls': 'portfolio-roster', 'aria-expanded': 'false', type: 'button'})
							.style({'--identity-color': color})
							.children(h.span.children(countFormat.format(people.length)), ' looking'),
						h.ul
							.id('portfolio-roster')
							.attrs({'aria-label': 'Looking now', hidden: '', tabindex: '0'})
							.children(
								Array.map(people, person =>
									h.li
										.key(person.id)
										.style({'--cursor-color': person.color})
										.children(arrow(h), nameTag(h, person.name))
								)
							)
					)
			)
		)
	)
}

// The newest commits as still trails on the grid beside the column, each inked by its strength towards its head, where a visitor's own label says what changed and how long ago.
function Commits<M>(h: WebHost<M>, commits: PresenceModel['commits']) {
	return h.ul
		.class('portfolio-commits')
		.attr('aria-label', 'Recent commits')
		.children(
			Array.map(commits, trail => {
				const place = COMMIT_PLACES[trail.app]
				return h.li
					.key(trail.app)
					.class('portfolio-commit', place.side)
					.style({'--from': `${place.from}`, '--strength': `${trail.strength}`, '--top': `${place.top}`})
					.children(
						Array.makeBy(place.cells, cell =>
							h.i.key(`${cell}`).style({'--step': `${cell / Number.decrement(place.cells)}`})
						),
						nameTag(h, `${trail.app} · ${trail.age}`)
					)
			})
		)
}

// The profile a visitor reads, with the CV beside it for paper alone.
export function ProfilePage(elements: WebVocabulary, host: PresenceHost) {
	return pipe(
		Component.withElements(elements)({message: PresenceMessage, model: PresenceModel, name: 'Portfolio'}).make({
			head: () => [Head.title(ProfileScreen.documentTitle)],
			init: initialPresence,
			subscriptions: () => [
				...presenceSubscriptions(host),
				Subscription.make(
					'commits',
					Stream.map(commitTrailChanges(host.commits), commits => PresenceMessage.CommitsChanged({commits}))
				)
			],
			update: {
				ColorChanged: ($, message) => $.evolve({color: message.color}),
				CommitsChanged: ($, message) => $.evolve({commits: message.commits}),
				RosterChanged: ($, message) => $.evolve({roster: message.roster}),
				SceneChanged: ($, message) => $.evolve({scene: message.scene})
			},
			view: (h, model) =>
				h.main
					.id('portfolio-page')
					.class('portfolio-page')
					.attrs({'aria-label': 'Portfolio', tabindex: '0'})
					.children(
						h.div
							.class('portfolio-stage')
							.attr('aria-hidden', 'true')
							.children(
								h.div
									.key('own')
									.class('portfolio-cursor', 'own')
									.onMount(Pointer({}))
									.style({'--cursor-color': model.color})
									.children(arrow(h)),
								Array.flatMap(Option.toArray(model.scene), scene => [
									h
										.el('svg')
										.attrs({class: 'portfolio-trails', 'shape-rendering': 'crispEdges'})
										.children(
											Array.map(scene.trails, cell =>
												h
													.el('rect')
													.key(cell.key)
													.attrs({fill: cell.color, height: '24', width: '24', x: `${cell.x}`, y: `${cell.y}`})
											)
										),
									h.lazy(Bots, scene.viewport.width, scene.viewport.height),
									...Array.map(scene.visitors, visitor => {
										const layout = cursorLayout(visitor, scene.viewport)
										// Only other cursors carry labels, and only outside the reading column.
										return h.div
											.key(visitor.id)
											.class('portfolio-cursor', layout.flipped && 'flipped', layout.upward && 'upward')
											.style({
												'--cursor-color': visitor.color,
												'--cursor-transform': `translate3d(${layout.x}px, ${layout.y}px, 0)`
											})
											.children(arrow(h), !layout.over && nameTag(h, visitor.name))
									})
								])
							),
						h.lazy(ReadingSections),
						Array.isReadonlyArrayNonEmpty(model.commits) && h.lazy(Commits, model.commits),
						h.lazy(Footer, model.color, model.roster),
						h.lazy(PrintedCv)
					)
		}),
		Component.provide(AtomRegistry.layer)
	)
}
