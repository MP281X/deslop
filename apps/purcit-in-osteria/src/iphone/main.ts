import {Effect, Function, Option, Schema} from 'effect'

import {Command, Component} from 'effect/ui'
import {Alert, Linking} from 'react-native'

import {Layout} from '@deslop/components/native'
import {registerPhone} from '@deslop/components/native/app'
import {Modifier} from '@deslop/components/native/modifiers'
import {list, row, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme} from '@deslop/components/native/theme'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import {links} from '#festival/iphone.ts'
import {Festival, PAINTING} from '#festival/shared.ts'

const image = iphoneOrigins('purcit-in-osteria').appOrigin + PAINTING
class OpenLinkError extends Schema.TaggedError<OpenLinkError, {readonly brand: unique symbol}>()('OpenLinkError', {
	cause: Schema.Unknown
}) {}
const Open = Command.make('Festival/Open', {args: {url: Schema.String}}, input =>
	Effect.tryPromise({catch: cause => OpenLinkError.make({cause}), try: () => Linking.openURL(input.url)}).pipe(
		Effect.catchTag('OpenLinkError', () =>
			Effect.sync(() => Alert.alert('Impossibile aprire il collegamento', input.url))
		),
		Effect.asVoid
	)
)

registerPhone(
	elements =>
		Component.withElements(elements)({message: Schema.String, model: Festival, name: 'Festival'}).make({
			init: () => Festival.current,
			update: ($, url) => $.run(Command.asNoop(Open.make({url}))),
			view: (h, festival) =>
				NativeTheme(h, theme =>
					Layout(
						h,
						{
							content: list<string>(system, {
								key: 'festival',
								rows: [
									section<string>(system, 'poster', festival.occasion, [
										system.sourceImage<string>(image, [
											Modifier.cases.frame.make({height: Option.some(220)}),
											Modifier.cases.accessibilityHidden.make({hidden: true})
										]),
										row<string>(system, theme, {id: 'name', name: festival.name, subtitle: festival.town, wrap: true})
									]),
									links(festival, theme)
								]
							})
						},
						theme.scheme
					)
				)
		}),
	{},
	Function.identity
)
