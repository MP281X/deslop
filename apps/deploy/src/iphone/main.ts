import {Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {Native, NativeApp} from '@effect/ui-native'

import {Layer, Option} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}

import type {PaneLeaf, Press} from '@deslop/components/model'
import {ListDetail} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {expoUi, hosted, systemRow} from '@deslop/components/native/expo-ui'
import {Row} from '@deslop/components/native/swipe'
import {NativeTheme, nativeColor, nativeStyles} from '@deslop/components/native/theme'
import {colors, hues, palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {DeployApp} from '#app'
import {DeployRoute, isDetail, layerDeploy} from '#reads'
import {Workspace} from '#view'
import type {DeployUi, SiteRow} from '#view'

import {listRows} from '#inventory/view.ts'

function Site<M>(
	h: Native.H<M>,
	site: SiteRow,
	open: (url: string) => Press,
	scheme: Scheme,
	components: Pick<DeployUi<Native.H<M>, PaneLeaf<Native.NoTextInput<M>>, View.Content<M>>, 'button'>
) {
	const styles = nativeStyles(scheme)
	return h.view
		.key(site.id)
		.style(styles.titleLine)
		.children(
			site.status !== undefined &&
				h.view.style({...styles.dot, backgroundColor: nativeColor(scheme, colors[site.status])}),
			Option.match(Option.fromUndefinedOr(site.url), {
				onNone: () => h.text.style(styles.body).children(site.label),
				onSome: url => components.button(h, {label: site.label, press: open(url)})
			}),
			site.line !== undefined && h.text.style({...styles.line, flexShrink: 1}).children(site.line)
		)
}

const system = expoUi(expoUiPackage.version)

const App = DeployApp(Native.vocabulary, (h, screen) =>
	NativeTheme(h, scheme => {
		const components = nativeComponents<never>({hue: hues.deploy, scheme})
		const drawing: DeployUi<Native.H<never>, PaneLeaf<Native.NoTextInput<never>>, View.Content<never>> = {
			...components,
			listDetail: (host, options) =>
				ListDetail(
					host,
					{
						...options,
						list: {
							...options.list,
							rows: (active, _wide, roomy) =>
								listRows<Native.H<never>, PaneLeaf<Native.NoTextInput<never>>, View.Content<never>>(
									host,
									screen,
									active,
									roomy,
									{
										...drawing,
										notice: (nativeHost, text) => hosted(nativeHost, system, components.notice(nativeHost, text)),
										row: (nativeHost, row) =>
											systemRow(
												nativeHost,
												system,
												Row(nativeHost, row, palettes[scheme].accent.deploy, scheme, 'list'),
												row,
												true
											).key(row.item.id),
										section: (_host, title, content) => system.Section<never>().prop('title', title).children(content),
										view: (_host, view, children) =>
											system
												.Slot<never>()
												.key(view.key ?? 'section')
												.prop('name', 'content')
												.children(...children)
									}
								)
						}
					},
					scheme,
					system,
					{duo: true, rememberDetailScroll: true}
				),
			row: (host, row) => {
				if (row.actions === undefined) return components.row(host, row)
				return systemRow(host, system, Row(host, row, palettes[scheme].accent.deploy, scheme, 'menu'), row, false).key(
					row.item.id
				)
			},
			site: (host, site, open) => Site(host, site, open, scheme, components)
		}
		return Workspace(h, screen, drawing)
	})
)

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, Router.props(DeployRoute)),
		Layer.provideMerge(
			layerDeploy,
			layerIPhoneShell({keepView: true, name: 'deploy', replace: isDetail, route: DeployRoute})
		)
	)
)
