import {Array, Effect, Number, Option, Schema, Stream, pipe} from 'effect'

import {AtomRegistry} from 'effect/reactivity'
import {Component, Mount, Subscription} from 'effect/ui'

import {countFormat} from '@deslop/components/format'
import type {WebHost, WebVocabulary} from '@deslop/components/web/page'

import {PresenceMessage, PresenceModel, initialPresence, rosterChanges} from './screen.ts'
import {Trails} from './web.ts'

import {COMMIT_PLACES, commitTrailChanges} from '#commits/screen.ts'
import type {Commits} from '#commits/shared.ts'
import {PrintedCv} from '#cv/view.ts'
import {ProfileScreen} from '#profile/shared.ts'
import {ReadingSections} from '#profile/view.ts'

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
		// Folding can put the button under a still pointer. Only a moving mouse asks for a preview.
		function peek(event: PointerEvent) {
			if (event.pointerType === 'mouse' && !root.hasAttribute('data-pinned')) reveal('peek')
		}
		root.addEventListener('pointerenter', () => {
			root.addEventListener('pointermove', peek, {once: true})
		})
		root.addEventListener('pointerleave', event => {
			root.removeEventListener('pointermove', peek)
			if (event.pointerType === 'mouse' && !root.matches('[data-pinned], :has(:focus-visible)')) reveal('closed')
		})
		button?.addEventListener('focus', () => {
			if (!root.hasAttribute('data-pinned') && button.matches(':focus-visible')) reveal('peek')
		})
		button?.addEventListener('click', () => {
			reveal(root.hasAttribute('data-pinned') ? 'closed' : 'pinned')
		})
		root.addEventListener('focusout', event => {
			if (
				!root.hasAttribute('data-pinned') &&
				!(event.relatedTarget instanceof Node && root.contains(event.relatedTarget))
			) {
				reveal('closed')
			}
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

// The page's foot: the legal line at its start, where it never moves, and who is looking at its end once the room answers: the count, which opens the list of their names. It keeps the open list independent of the animation clock.
function Footer<M>(h: WebHost<M>, year: number, color: PresenceModel['color'], roster: PresenceModel['roster']) {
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
									h.li.key(person.id).style({'--cursor-color': person.color}).children(nameTag(h, person.name))
								)
							)
					)
			)
		)
	)
}

// The newest commits as still trails on the grid beside the column, each inked by its strength towards its head, where a visitor's own label says what changed and how long ago.
function CommitList<M>(h: WebHost<M>, commits: PresenceModel['commits']) {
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
export function ProfilePage(elements: WebVocabulary, history: typeof Commits.Type) {
	return pipe(
		Component.withElements(elements)({message: PresenceMessage, model: PresenceModel, name: 'Portfolio'}).make({
			init: initialPresence,
			subscriptions: () => [
				Subscription.make('presence', rosterChanges),
				Subscription.make(
					'commits',
					Stream.map(commitTrailChanges(history), commits => PresenceMessage.CommitsChanged({commits}))
				)
			],
			update: {
				CommitsChanged: ($, message) => $.evolve({commits: message.commits}),
				RosterChanged: ($, message) => $.evolve({color: message.color, roster: message.roster})
			},
			view: (h, model) =>
				h.main
					.id('portfolio-page')
					.class('portfolio-page')
					.attrs({'aria-label': 'Portfolio', tabindex: '0'})
					.children(
						h.el('canvas').attrs({'aria-hidden': 'true', class: 'portfolio-trails'}).onMount(Trails({})),
						h.lazy(ReadingSections),
						Array.isReadonlyArrayNonEmpty(model.commits) && h.lazy(CommitList, model.commits),
						h.lazy(Footer, model.year, model.color, model.roster),
						h.lazy(PrintedCv)
					)
		}),
		Component.provide(AtomRegistry.layer)
	)
}
