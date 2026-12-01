import {Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {Native, NativeApp} from '@effect/ui-native'

import {Layer, Option} from 'effect'

import type {PaneLeaf, Press} from '@deslop/components/model'
import {nativeComponents} from '@deslop/components/native/components'
import {NativeTheme, nativeColor, nativeStyles} from '@deslop/components/native/theme'
import {colors, hues} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {DeployApp} from '#app'
import {DeployRoute, isDetail, layerDeploy} from '#reads'
import {Workspace} from '#view'
import type {DeployUi, SiteRow} from '#view'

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

const App = DeployApp(Native.vocabulary, (h, screen) =>
	NativeTheme(h, scheme => {
		const components = nativeComponents<never>({hue: hues.deploy, scheme})
		const drawing: DeployUi<Native.H<never>, PaneLeaf<Native.NoTextInput<never>>, View.Content<never>> = {
			...components,
			site: (host, site, open) => Site(host, site, open, scheme, components)
		}
		return Workspace(h, screen, drawing)
	})
)

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, Router.props(DeployRoute)),
		Layer.provideMerge(layerDeploy, layerIPhoneShell({name: 'deploy', replace: isDetail, route: DeployRoute}))
	)
)
