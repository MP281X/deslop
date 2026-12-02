import {Array, Effect, Layer, Predicate} from 'effect'

import {Router} from 'effect/ui'
import type {View} from 'effect/ui'
import {BrowserHost, Html} from 'effect/ui/html'

import type {PaneLeaf} from '@deslop/components/model'
import {hues} from '@deslop/components/styles'
import {Icon} from '@deslop/components/web'
import {readLayouts, webComponents} from '@deslop/components/web/components'
import {mountPage} from '@deslop/components/web/page'
import {AuthError} from '@deslop/runtime/shared/auth'
import {leaveForSignIn} from '@deslop/runtime/web/client'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {GatewayApp} from '#app'
import type {GatewayScreen} from '#app'
import {Copy, GatewayRoute, Open, layerGateway} from '#reads'
import {ADD_LABEL, ADD_PLACEHOLDER, Workspace, inputValue} from '#view'
import type {GatewayUi} from '#view'

import {KEY_FORM, KEY_LABEL} from '#ai-proxy/view.ts'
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
	keySheet: <M>(
		h: Html.H<M>,
		screen: GatewayScreen,
		actions: {cancel: PaneLeaf<View.Input<M>>; save: PaneLeaf<View.Input<M>>}
	) => {
		if (screen.dialog === undefined) return undefined
		return {
			actions: h.div.class('design-key-list-key-actions').children(actions.cancel, actions.save),
			body: screen
				.save(h.form, 'submit')
				.id(KEY_FORM)
				.children(
					h.label.class('design-key-list-key-label').attr('for', 'gateway-key').children(KEY_LABEL),
					screen
						.edit(h.input, 'input', inputValue)
						.class('design-key-list-input')
						.id('gateway-key')
						.attrs({
							'aria-describedby': attributeWhen(screen.dialog.error !== undefined, 'gateway-key-error'),
							'aria-invalid': attributeWhen(screen.dialog.invalid, 'true'),
							autocapitalize: 'none',
							autocomplete: 'off',
							autofocus: '',
							disabled: attributeWhen(screen.busy, ''),
							enterkeyhint: 'go',
							spellcheck: 'false',
							type: 'password'
						})
						.value(screen.dialog.secret),
					screen.dialog.error !== undefined &&
						h.p
							.class('design-key-list-alert')
							.id('gateway-key-error')
							.attr('role', 'alert')
							.children(screen.dialog.error)
				),
			dismiss: screen.cancel,
			label: KEY_LABEL,
			open: true,
			pending: screen.busy
		}
	},
	logos: LOGOS,
	mark: icon,
	pasteField: (h, screen) =>
		screen
			.submit(h.form, 'submit', (payload: unknown) => {
				if (!Predicate.hasProperty(payload, 'fields') || !Predicate.hasProperty(payload.fields, 'entry')) {
					return undefined
				}
				if (Predicate.isString(payload.fields.entry)) return payload.fields.entry
				return undefined
			})
			.class('gateway-add')
			.children(
				h.label.class('design-key-list-field').children(
					Icon(h, 'document.on.clipboard', 17),
					screen
						.clear(h.input, 'input')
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
							type: 'text'
						})
				),
				screen.fieldError !== undefined &&
					h.p.class('design-key-list-alert').id('gateway-add-error').attr('role', 'alert').children(screen.fieldError)
			)
}

const App = GatewayApp(Html.vocabulary, (h, screen) =>
	Workspace(h, screen, {
		...drawing,
		...readLayouts<never>(
			Array.some(
				[screen.servers, screen.keys, screen.mcpUsage, screen.aiUsage],
				read => read.value !== undefined && read.problem !== undefined
			)
		)
	})
)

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
