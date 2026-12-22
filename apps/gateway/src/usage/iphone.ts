import {Array, Option, Predicate, String, Struct} from 'effect'

import {figureText} from '@deslop/components/format'
import type {ItemMarkOptions} from '@deslop/components/native/mark'
import {encodeJson} from '@deslop/components/native/rows'
import {packageView} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {iphonePalettes} from '@deslop/components/tokens'

import {spendContext} from './screen.ts'
import {appInk} from './shared.ts'

import type {ListedScreen} from '#identity/screen.ts'

type Flow = ListedScreen['flow']

const spendView = packageView<{readonly error: string; readonly page: string}>(
	'SpendView',
	{topPick: (node, payload: unknown, host) => host.fire(node, 'pick', payload)},
	'GatewayFlow'
)

// A name of one column with its mark.
function nodeOf(node: Flow['models'][number]) {
	return {
		...Struct.pick(node, ['id', 'share', 'title', 'value']),
		mark: (String.isEmpty(node.mark)
			? {kind: 'symbol', symbol: 'sparkles'}
			: {kind: 'logo', source: node.mark}) satisfies ItemMarkOptions,
		path: ''
	}
}

function valueOf(field: string) {
	return (payload: unknown) =>
		Predicate.hasProperty(payload, field)
			? Option.liftPredicate(payload[field], Predicate.isString)
			: Option.none<string>()
}

// The span's spend over time, a bar for each slot in its apps' inks, then how it went from app to model to key. A model lights its ribbons, a key opens to be replaced, an app opens its traces in Scope.
export function spend(screen: ListedScreen, theme: Theme) {
	const usage = Option.getOrUndefined(screen.usage)
	function linkOf(link: Flow['left'][number]) {
		return {...Struct.pick(link, ['active', 'from', 'share', 'to']), color: link.tint[theme.scheme]}
	}
	const page = {
		apps: Array.map(screen.flow.apps, node => ({...nodeOf(node), path: node.path})),
		bars: Array.map(usage?.empty === false ? usage.bars : [], (bar, index) => ({
			color: appInk(index)[theme.scheme],
			id: bar.id,
			slots: bar.slots
		})),
		keys: Array.map(screen.flow.targets, node => ({...nodeOf(node), tone: node.refused ? 'error' : undefined})),
		left: Array.map(screen.flow.left, linkOf),
		manageable: screen.flow.manageable,
		models: Array.map(screen.flow.models, nodeOf),
		pending: screen.pending,
		readouts: Array.map(usage?.readouts ?? [], (readout, at) => ({at, label: `${readout.label} ${readout.value}`})),
		right: Array.map(screen.flow.right, linkOf),
		selected: screen.flow.selected,
		spoken: Predicate.isUndefined(usage)
			? ''
			: `${figureText(usage.total.spend)} over ${screen.range}, ${spendContext(usage, screen.range)}`,
		ticks: usage?.ticks ?? [],
		writable: screen.keys.writable && !screen.keys.busy
	}
	const view = spendView<never>()
		.key('spend')
		.prop('error', iphonePalettes[theme.scheme].error)
		.prop('page', encodeJson(page))
	return screen.manage(screen.highlight(view, 'pick', valueOf('model')), 'pick', valueOf('provider'))
}
