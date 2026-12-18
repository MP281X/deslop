import {Array, DateTime, Option, pipe} from 'effect'

import {AsyncResult, AtomRegistry} from 'effect/reactivity'
import {Component} from 'effect/ui'

import type {WebVocabulary} from '@deslop/components/web/page'
import {PresenceStage, ProfileFooter, ProfilePage as Page, VisitorCursor} from '@deslop/components/web/portfolio'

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

export function ProfilePage(elements: WebVocabulary, host: PresenceHost) {
	return pipe(
		Component.withElements(elements)({message: PresenceMessage, model: PresenceModel, name: 'Portfolio'}).make({
			init: () => initialPresence(host),
			subscriptions: () => presenceSubscriptions(host),
			update: {
				ColorChanged: ($, message) => $.evolve({color: message.color}),
				Resized: ($, message) => $.evolve({viewport: message.viewport}),
				RosterChanged: ($, message) => $.evolve({roster: message.roster}),
				SceneChanged: ($, message) => $.evolve({scene: message.scene})
			},
			view: (h, model) =>
				Page(h).children(
					// The other visitors' cursors on the profile where the room has them; a reader of the CV alone has none here.
					PresenceStage(h).children(
						pipe(
							Option.toArray(model.scene),
							Array.flatMap(scene =>
								Array.filter(scene.visitors, visitor => visitor.id !== scene.own && visitor.onProfile)
							),
							Array.map(visitor => {
								const layout = cursorLayout(visitor, model.viewport)
								return VisitorCursor(h, {
									color: visitor.color,
									flipped: layout.flipped,
									github: visitor.github,
									id: visitor.id,
									labelled: !layout.over,
									name: visitor.name,
									upward: layout.upward,
									x: layout.x,
									y: layout.y
								})
							})
						)
					),
					h.lazy(ReadingSections),
					// The legal line, then who is looking once the room answers; until then, or without the room, the visitor sees no status at all.
					ProfileFooter(h, {
						legal: LEGAL,
						looking: Option.map(AsyncResult.value(model.roster), people => ({color: model.color, people}))
					})
				)
		}),
		Component.provide(AtomRegistry.layer)
	)
}
