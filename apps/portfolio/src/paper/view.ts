import type {Native} from '@effect/ui-native'

import {Boolean, Function} from 'effect'

import {updateBar} from '@deslop/components/native'
import {documentSystem} from '@deslop/components/native/document'
import {DuoDisplay} from '@deslop/components/native/duo'
import {placedToolbar} from '@deslop/components/native/navigation'
import {NativeTheme} from '@deslop/components/native/theme'

import {PortfolioRoute, Message} from '#app'
import type {PortfolioModel} from '#app'

import {column, fill, gaps, grid, ink, line, pick, run} from './iphone.ts'
import type {Body, Kit} from './iphone.ts'

import {NativeCv} from '#cv/iphone.ts'
import {CvActions} from '#cv/screen.ts'
import {NativeProfile} from '#profile/iphone.ts'
import {ProfileScreen} from '#profile/screen.ts'

// The web's fixed visitor bar: a 40 px row under a hairline. Only its legal line carries over, as the page owes it; it stands under the page rather than over it, so that a large text size can grow it without covering the last block.
const BAR = 40

export function NativePortfolio(h: Native.H<Message>, model: PortfolioModel, printUrl: string) {
	return NativeTheme(h, scheme =>
		DuoDisplay(h, {
			key: 'portfolio',
			view: pose => {
				const kit = {scheme, wide: pose.width >= 640} satisfies Kit
				const space = gaps(kit)
				return pose.size(h.view.style({backgroundColor: ink(kit, 'background'), flex: 1})).children(
					documentSystem
						.Host<Message>()
						.style({flex: 1})
						.children(
							documentSystem
								.Split<Message>()
								.prop(
									'preferredCompactColumn',
									Boolean.match(PortfolioRoute.isAnyOf(['Cv'])(model.route), {
										onFalse: Function.constant('sidebar'),
										onTrue: Function.constant('detail')
									})
								)
								.prop('onPreferredCompactColumnChange', true)
								.on('back', Message.ShowProfile())
								.prop('modifiers', [
									{$type: 'stackedColumns', stacked: true},
									{$type: 'navigationSplitViewStyle', style: 'balanced'}
								])
								.children(
									documentSystem
										.Slot<Message>()
										.prop('name', 'sidebar')
										.children(
											documentSystem
												.Underlay<Message>()
												.prop('alignment', 'topLeading')
												.prop('modifiers', [
													{$type: 'clipped'},
													{$type: 'background', style: {color: ink(kit, 'background'), type: 'color'}}
												])
												.children(
													documentSystem
														.Column<Message>()
														.prop('spacing', 0)
														.children(
															documentSystem
																.Scroll<Message>()
																.prop('modifiers', [
																	{$type: 'textSelection', value: true},
																	{$type: 'navigationBarTitleDisplayMode', displayMode: 'inline'},
																	{$type: 'navigationTitle', title: ''}
																])
																.children(
																	column(space.block, ...NativeProfile(kit)).prop('modifiers', [
																		{$type: 'padding', bottom: space.edge, top: space.edge}
																	])
																),
															column(
																0,
																fill(kit, 'border', {maxHeight: 1, maxWidth: 10_000, minHeight: 1}),
																line(
																	12,
																	'center',
																	documentSystem.Spacer<Message>(),
																	run(
																		kit,
																		pick(kit, ProfileScreen.legal.short, ProfileScreen.legal.full),
																		'small',
																		'muted'
																	),
																	pick<Body>(kit, documentSystem.Column<Message>(), documentSystem.Spacer<Message>())
																).prop('modifiers', [
																	{$type: 'padding', horizontal: space.gutter},
																	{$type: 'padding', vertical: 8},
																	{$type: 'frame', minHeight: BAR}
																])
															).prop('modifiers', [
																{
																	$type: 'background',
																	ignoresSafeAreaEdges: 'bottom',
																	shape: 'rectangle',
																	style: {color: `${ink(kit, 'background')}f2`, type: 'color'}
																}
															])
														),
													documentSystem
														.Slot<Message>()
														.prop('name', 'content')
														.children(grid(kit, 40, 40, 'grid').prop('modifiers', [{$type: 'ignoreSafeArea'}]))
												)
										),
									documentSystem
										.Slot<Message>()
										.prop('name', 'detail')
										.children(
											CvActions(h, {
												onEmit: message => message,
												props: {printUrl},
												view: actions =>
													documentSystem
														.Group<Message>()
														.children(
															placedToolbar<Message>(
																documentSystem,
																NativeCv(kit),
																{
																	actions: [{id: 'print', label: 'Print', nativeSymbol: 'printer'}],
																	choose: actions.choose
																},
																'topBarTrailing'
															)
														)
											})
										)
								)
						),
					documentSystem
						.Host<Message>()
						.key('unopened')
						.style({height: 1, left: 0, position: 'absolute', top: 0, width: 1})
						.children(
							documentSystem
								.Alert<Message>()
								.prop('isPresented', model.unopened !== undefined)
								.prop('title', 'Could not open the link')
								.children(
									documentSystem
										.Slot<Message>()
										.prop('name', 'trigger')
										.children(documentSystem.Text<Message>().prop('text', ' ')),
									documentSystem
										.Slot<Message>()
										.prop('name', 'actions')
										.children(
											documentSystem.Button<Message>().prop('label', 'OK').on('buttonPress', Message.DismissedLink())
										),
									documentSystem
										.Slot<Message>()
										.prop('name', 'message')
										.children(documentSystem.Text<Message>().prop('text', model.unopened ?? ''))
								)
						),
					updateBar(h, documentSystem)
				)
			}
		})
	)
}
