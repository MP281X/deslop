import {Array, Function, Option, Predicate, String} from 'effect'

import {figureText} from '@deslop/components/format'
import {Modifier} from '@deslop/components/native/modifiers'
import {fact, list, section} from '@deslop/components/native/pane'
import type {Content} from '@deslop/components/native/pane'
import {sectionsOf} from '@deslop/components/native/split'
import type {ColumnOptions} from '@deslop/components/native/split'
import {system, packageView} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {Range} from '@deslop/components/range'

import {SECTIONS, deviceSymbol, paneNotice} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'
import {memberEntry, waitingEntry} from '#people/iphone.ts'
import {endAction, sessionRow} from '#sessions/iphone.ts'
import {spendContext} from '#usage/screen.ts'

type Flow = ListedScreen['flow']
type Ribbon = Flow['left'][number] & {readonly color: string}
const flowView = packageView<{
	readonly apps: Flow['apps']
	readonly left: readonly Ribbon[]
	readonly models: Flow['models']
	readonly right: readonly Ribbon[]
	readonly selected: string
	readonly targets: Flow['targets']
	readonly writable: boolean
}>('SpendFlowView', {topPick: (node, payload: unknown, host) => host.fire(node, 'pick', payload)}, 'GatewayFlow')

function valueOf(field: string) {
	return (payload: unknown) =>
		Predicate.hasProperty(payload, field)
			? Option.liftPredicate(payload[field], Predicate.isString)
			: Option.none<string>()
}

function chart(screen: ListedScreen, theme: Theme) {
	function colors(bands: Flow['left']) {
		return Array.map(bands, band => ({...band, color: band.tint[theme.scheme]}))
	}
	const view = flowView<never>()
		.key('flow')
		.prop('apps', screen.flow.apps)
		.prop('models', screen.flow.models)
		.prop('targets', screen.flow.targets)
		.prop('selected', screen.flow.selected)
		.prop('left', colors(screen.flow.left))
		.prop('right', colors(screen.flow.right))
		.prop('writable', screen.keys.writable && !screen.keys.busy)
	return section<never>(system, 'spend', '', [
		fact<never>(system, theme, {
			id: 'amount',
			name: screen.kind === 'directory' ? 'AI spend · Everyone' : 'AI spend',
			subtitle: Option.getOrUndefined(Option.map(screen.usage, usage => spendContext(usage, screen.range))),
			value: Option.match(screen.usage, {
				onNone: Function.constant('—'),
				onSome: usage => figureText(usage.total.spend)
			})
		}),
		screen.manage(screen.highlight(view, 'pick', valueOf('model')), 'pick', valueOf('provider'))
	])
}

export function sectionMenu(screen: ListedScreen) {
	return sectionsOf(SECTIONS, {choose: screen.directory.tab, selected: 'usage'})
}

function child(id: string, content: Content<never>) {
	return system
		.Stack<never>()
		.key(id)
		.prop('modifiers', [Modifier.cases.padding.make({leading: Option.some(24)})])
		.children(content)
}
function personRows(screen: ListedScreen, theme: Theme, node: ListedScreen['tree'][number]) {
	const source = node.self ? 'You' : 'Tailnet'
	const member =
		Predicate.isUndefined(node.person) || node.person.waiting ? undefined : memberEntry(screen, theme, node.person)
	return [
		Predicate.isUndefined(node.person)
			? fact<never>(system, theme, {
					id: node.id,
					mark: LogoTile<never>(system, {
						letter: String.toUpperCase(String.slice(node.name, 0, 1)),
						scheme: theme.scheme
					}),
					name: node.name,
					subtitle: source
				})
			: (member?.shown ?? waitingEntry(screen, theme, node.person)),
		...(member?.open === true ? member.facts : []),
		...Array.map(node.devices, device =>
			child(
				`device:${device.name}`,
				fact<never>(system, theme, {
					id: device.name,
					mark: LogoTile<never>(system, {scheme: theme.scheme, symbol: deviceSymbol(device.os)}),
					name: device.name,
					value: 'Tailnet'
				})
			)
		),
		...Array.map(node.sessions, session =>
			child(
				session.id,
				fact<never>(system, theme, {
					action: endAction(screen, {
						current: false,
						endLabel: `End ${node.name} ${session.browser} session`,
						id: session.id
					}),
					id: session.id,
					name: session.browser,
					subtitle: session.age
				})
			)
		),
		...(node.self
			? Array.flatMap(Option.toArray(screen.home.board), board =>
					Array.flatMap(board.rows, row => {
						const [first, ...rest] = sessionRow(screen, theme, board, row, {beside: false})
						return [child(row.id, first), ...rest]
					})
				)
			: [])
	]
}

export function page(screen: ListedScreen, theme: Theme) {
	const requests = Array.filter(screen.tree, node => node.person?.waiting === true)
	const people = Array.filter(screen.tree, node => node.person?.waiting !== true)
	return {
		content: () =>
			list<never>(system, {
				grouped: true,
				key: 'gateway',
				rows: [
					chart(screen, theme),
					...(Array.isReadonlyArrayNonEmpty(requests)
						? [
								section<never>(
									system,
									'requests',
									'Access requests',
									Array.flatMap(requests, node => personRows(screen, theme, node))
								)
							]
						: []),
					...Array.map(people, node => section<never>(system, node.id, '', personRows(screen, theme, node)))
				]
			}),
		notice: paneNotice(screen),
		place: `gateway:${screen.accountGeneration}`,
		placeholder: {grouped: true},
		read: screen.home.sectionReads.usage,
		title: 'Gateway',
		views: {
			choose: screen.pickRange,
			items: Array.map(Range.literals, range => ({id: range, label: range})),
			selected: screen.range
		}
	} satisfies ColumnOptions<never>
}
