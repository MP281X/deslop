import {Array, DateTime, Option, pipe} from 'effect'

import {AsyncResult, AtomRegistry} from 'effect/reactivity'
import {Component} from 'effect/ui'

import type {WebHost, WebVocabulary} from '@deslop/components/web/page'
import {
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

export function ProfilePage(elements: WebVocabulary, host: PresenceHost) {
	return pipe(
		Component.withElements(elements)({message: PresenceMessage, model: PresenceModel, name: 'Portfolio'}).make({
			init: initialPresence,
			subscriptions: () => presenceSubscriptions(host),
			update: {
				ColorChanged: ($, message) => $.evolve({color: message.color}),
				RosterChanged: ($, message) => $.evolve({roster: message.roster}),
				SceneChanged: ($, message) => $.evolve({scene: message.scene})
			},
			view: (h, model) =>
				Page(h).children(
					PresenceStage(h).children(
						OwnCursor(h, model.color),
						Array.flatMap(Option.toArray(model.scene), scene => [
							CursorTrails(h, scene.trails),
							...pipe(
								scene.visitors,
								Array.appendAll(scene.bots),
								Array.map((visitor, index) => {
									const layout = cursorLayout(visitor, scene.viewport)
									return VisitorCursor(h, {
										...layout,
										color: visitor.color,
										github: visitor.github,
										id: visitor.id,
										kind: index < scene.visitors.length ? 'visitor' : 'bot',
										labelled: !layout.over,
										name: visitor.name
									})
								})
							)
						])
					),
					h.lazy(ReadingSections),
					h.lazy(Footer, model.color, model.roster)
				)
		}),
		Component.provide(AtomRegistry.layer)
	)
}
