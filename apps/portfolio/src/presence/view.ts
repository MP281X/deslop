import {Array, DateTime, Option, Stream, pipe} from 'effect'

import {AsyncResult, AtomRegistry} from 'effect/reactivity'
import {Component, Head, Subscription} from 'effect/ui'

import type {WebHost, WebVocabulary} from '@deslop/components/web/page'
import {
	CommitTrails,
	CursorTrails,
	OwnCursor,
	PresenceStage,
	ProfileFooter,
	ProfilePage as Page,
	VisitorCursor
} from '@deslop/components/web/portfolio'

import {PresenceMessage, PresenceModel, initialPresence, presenceSubscriptions} from './screen.ts'
import type {PresenceHost} from './screen.ts'
import {cursorLayout} from './shared.ts'

import {COMMIT_PLACES, COMMITS_TITLE, commitTrailChanges} from '#commits/screen.ts'
import {PrintedCv} from '#cv/view.ts'
import {ProfileScreen} from '#profile/shared.ts'
import {ReadingSections} from '#profile/view.ts'

// Italian law asks a VAT holder's website to show the number on its home page.
const LEGAL = {
	name: ProfileScreen.name,
	rest: `VAT ${ProfileScreen.profile.vat}`,
	year: DateTime.getPartUtc(DateTime.nowUnsafe(), 'year')
}

// Keep the roster and its open menu independent of the animation clock.
function Footer<M>(h: WebHost<M>, color: PresenceModel['color'], roster: PresenceModel['roster']) {
	return ProfileFooter(h, {
		legal: LEGAL,
		looking: AsyncResult.isSuccess(roster) ? Option.some({color, people: roster.value}) : Option.none()
	})
}

function Commits<M>(h: WebHost<M>, commits: PresenceModel['commits']) {
	return CommitTrails(h, {
		label: COMMITS_TITLE,
		trails: Array.map(commits, trail => ({
			name: `${trail.app} · ${trail.age}`,
			place: COMMIT_PLACES[trail.app],
			strength: trail.strength
		}))
	})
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
					Stream.map(commitTrailChanges, commits => PresenceMessage.CommitsChanged({commits}))
				)
			],
			update: {
				ColorChanged: ($, message) => $.evolve({color: message.color}),
				CommitsChanged: ($, message) => $.evolve({commits: message.commits}),
				RosterChanged: ($, message) => $.evolve({roster: message.roster}),
				SceneChanged: ($, message) => $.evolve({scene: message.scene})
			},
			view: (h, model) =>
				Page(h).children(
					PresenceStage(h).children(
						OwnCursor(h, model.color),
						Array.flatMap(Option.toArray(model.scene), scene => [
							CursorTrails(h, scene.trails),
							...Array.map(scene.visitors, visitor => {
								const layout = cursorLayout(visitor, scene.viewport)
								return VisitorCursor(h, {
									...layout,
									color: visitor.color,
									github: visitor.github,
									id: visitor.id,
									labelled: !layout.over,
									name: visitor.name
								})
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
