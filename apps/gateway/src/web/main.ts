import {Array, Effect, Layer, Predicate} from 'effect'

import {Router} from 'effect/ui'
import type {View} from 'effect/ui'
import {BrowserHost, Html} from 'effect/ui/html'

import type {PaneLeaf} from '@deslop/components/model'
import {hues} from '@deslop/components/styles'
import {Icon, ListDetail} from '@deslop/components/web'
import {readLayouts, webComponents} from '@deslop/components/web/components'
import {mountPage} from '@deslop/components/web/page'
import {AuthError} from '@deslop/runtime/shared/auth'
import {leaveForSignIn} from '@deslop/runtime/web/client'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {GatewayApp} from '#app'
import {Copy, GatewayRoute, Open, layerGateway} from '#reads'
import {ADD_LABEL, ADD_PLACEHOLDER, inputValue} from '#view'
import type {GatewayUi} from '#view'

import {Directory} from '#gateway/view.ts'
import icon from '#web/icon.svg'
import anthropic from '#web/marks/anthropic.svg'
import openai from '#web/marks/openai.svg'
import opencode from '#web/marks/opencode.svg'

const LOGOS = {anthropic, openai, opencode}

function attributeWhen<A extends string>(condition: boolean, value: A) {
	if (condition) return value
	return undefined
}

const drawing: GatewayUi<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>> = {
	...webComponents<never>({hue: hues.gateway}),
	logos: LOGOS,
	mark: icon,
	pasteField: (h, screen) =>
		screen.directory
			.submit(h.form, 'submit', (payload: unknown) => {
				if (!Predicate.hasProperty(payload, 'fields') || !Predicate.hasProperty(payload.fields, 'entry')) {
					return undefined
				}
				if (Predicate.isString(payload.fields.entry)) return payload.fields.entry
				return undefined
			})
			.children(
				h.label.class('design-key-list-field').children(
					Icon(h, 'link', 17),
					screen.directory
						.edit(h.input, 'input', inputValue)
						.key(screen.fieldVersion)
						.class('design-key-list-paste')
						.attrs({
							'aria-describedby': attributeWhen(screen.fieldError !== undefined, 'gateway-add-error'),
							'aria-invalid': attributeWhen(screen.fieldError !== undefined, 'true'),
							'aria-label': ADD_LABEL,
							autocapitalize: 'none',
							autocomplete: 'off',
							disabled: attributeWhen(screen.busy, ''),
							enterkeyhint: 'go',
							name: 'entry',
							placeholder: ADD_PLACEHOLDER,
							spellcheck: 'false',
							type: 'password'
						})
						.value(screen.directory.draft)
				),
				screen.fieldError !== undefined &&
					h.p.class('design-key-list-alert').id('gateway-add-error').attr('role', 'alert').children(screen.fieldError)
			)
}

const App = GatewayApp(Html.vocabulary, (h, screen) => {
	const stale = Array.some(
		[screen.servers, screen.keys, screen.mcpUsage, screen.aiUsage, screen.directory.key],
		read => read.value !== undefined && read.problem !== undefined
	)
	const ui: GatewayUi<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>> = {
		...drawing,
		...readLayouts<never>(stale),
		listDetail: (host, options) =>
			ListDetail(host, {
				...options,
				keepListFooterVisible: true,
				// The workspace bar outlives the list, so the directory's status stays beside the title.
				list: {...options.list, badge: options.list.top, bottom: undefined, top: undefined},
				...(options.list.bottom !== undefined && {listFooter: options.list.bottom}),
				stale,
				workspaceBar: 'always'
			})
	}
	return Directory(h, screen, ui)
})

// The page leaves for the gateway's own address and copies the MCP URL to the clipboard.
const layerActions = Layer.mergeAll(
	Open.toLayer(request =>
		Effect.as(
			leaveForSignIn(() => location.assign(request.path)),
			undefined
		)
	),
	Copy.toLayer(() =>
		Effect.tryPromise({
			catch: cause => AuthError.make({cause, message: 'Couldn’t copy MCP URL'}),
			try: () => navigator.clipboard.writeText(`${location.origin}/mcp`)
		})
	)
)

mountPage(GatewayRoute, root =>
	Layer.provide(
		BrowserHost.mount(App, Router.props(GatewayRoute), root),
		Layer.provideMerge(layerGateway, Layer.merge(layerActions, layerWebShell('gateway', {snapshots: ['/']})))
	)
)
