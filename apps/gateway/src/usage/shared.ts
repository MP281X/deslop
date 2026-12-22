import {
	Array,
	Function,
	MutableHashMap,
	Number,
	Option,
	Order,
	Record,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {APP_NAMES} from '@deslop/components/apps'
import {figureText} from '@deslop/components/format'
import type {Figure} from '@deslop/components/format'
import {appMarks, brandMarks} from '@deslop/components/marks'
import type {Range} from '@deslop/components/range'
import {APP_TINTS} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'
import {scopePath} from '@deslop/runtime/shared/activity'
import {aiModelName} from '@deslop/runtime/shared/ai'

import type {AiUsageRoute} from '#ai-metering/contract.ts'
import {AiProvider, PROVIDERS} from '#ai-proxy/contract.ts'
import type {FixedKeyRow} from '#ai-proxy/contract.ts'

// The monochrome Phosphor Google logo, rasterized like Gateway's GitHub mark.
const GOOGLE =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAIAAADYYG7QAAADHklEQVRYw+1YvWrrMBRWL9fOYI2GlExZTIcIQ17CYx9AQ0reoc/RZxDZsxc/hALC2TMZFboUtxAlQ+4gEEKyZckxuR1ypvxg+dPRp+985zxcLhfwm+IP+GVxB3QbQKfT6XQ6jbLU32GPfXx81HXNGCvL0virKIo8z2ez2XQ6HbL0JSSEEJRSjDFCCELYtSaEECGEMaaUNk0T9IoAQBJKmqb+u4UQSlhCiDEBNU1DCAmCokeaphhjzvk4gDjnGOMoihyno8IBGiFEKe193YNbqXe73Wq1qqrK3nRRFIq/6nfFdMaY/RRCaLPZLJfLgaTmnCOEWvPfSwvOOSHEfrw3T8DBG4yxsZyEEnoPjONGCDn41AmIEGKj8SSmfSF0jUjT1LEr0LUzg54Y41BF0dWLEKLyFJwhIYRxWMNyY+dJqWUYh4z0uDMcFJzz3jS3ALLTc7lhAPdVHzE9nmHaj7quD4eDXroXi8X/9EOMse/vbx1QHMe3BGT6Id3fpGma57mPO9vv94wx+TXPc/W59Rf5tcszuQza4+OjXqe60KzX67Isv76+AACTyUQI4ZmMp6en19fXl5eXzlpmKJBbwVo1ossUOCyAIQQjeOrj8ag+n8/n0Md/fn46ST2Av1mWPT8/X7OfJEl8OcQ5r+va7dUhhG9vb0VReL6+LMuyLD8/PxXBzSy4izwhZFzdMzhnlwGTQ3me61bB7nKuDMaYSo/UuR7HaJQOn4sWVPN765KZoel0qothVVXv7+9jpWe73Rp1Kcuyfk9NKdVPzbNb8PEehsVuJSjwcdPX2MWu69JFBuCpv4QQ/+6zFY29YICntl0shJAQMiBP0lDbDr3rrgD/I4+iKNRcy+7MQOMmJXCLWGunRwjphaVcvd1nusUW9AqrvWgURRIWpVT6diGEEKJpGs45pVRCsec1vWj6e3tHey+JNZ/Ppb5LFZYVUNdiPbUt7mfYwEoOQBwTKndI8nmKGfBXfXkQAyyYD+eGTNDUrfGZo8khSRAUXw45XL30AoaBV3PPLMsGnPIQQPZAWNrQJEniOL6ybboW0H2Sfwf0DxsA2rsRlNv0AAAAAElFTkSuQmCC'

function modelMark(name: string) {
	if (Option.isSome(String.match(name, /claude|anthropic/iu))) return brandMarks.anthropic
	if (Option.isSome(String.match(name, /gpt|openai|^o\d/iu))) return brandMarks.openai
	if (Option.isSome(String.match(name, /gemini|gemma|google/iu))) return GOOGLE
	return ''
}

export function modelOf(route: AiUsageRoute) {
	return pipe(route.model, Option.map(aiModelName), Option.filter(String.isNonEmpty))
}

// Aggregate the observed routes, never a product of the column totals. A model
// can use several credentials and its maker need not be the billed provider.
export function routesOf(routes: readonly AiUsageRoute[]) {
	return pipe(
		routes,
		Array.map(route => ({
			app: Option.getOrElse(route.app, Function.constant('')),
			cost: route.costUsd,
			model: Option.getOrElse(modelOf(route), Function.constant('')),
			provider: Option.getOrElse(route.provider, Function.constant(''))
		})),
		Array.groupBy(row => Array.join([row.app, row.provider, row.model], ':')),
		Record.values,
		Array.map(rows => ({...rows[0], cost: Number.sumAll(Array.map(rows, Struct.get('cost')))}))
	)
}

export type Field = typeof Field.Type
export const Field = Schema.Literals(['app', 'model', 'provider'])

// The spend's own inks, each told from its neighbours in a stack and in a flow; what comes after the last starts again.
const INKS = {
	olive: {dark: '#a3ad70', light: '#7d8748'},
	rust: {dark: '#c76b4d', light: '#b0563a'},
	stone: APP_TINTS.gateway,
	tan: {dark: '#cc9e5c', light: '#b07f36'},
	teal: {dark: '#6ba88f', light: '#3f8069'}
} as const satisfies Record<string, Record<Scheme, string>>
const APP_INKS = [INKS.tan, INKS.rust, INKS.olive, INKS.teal, INKS.stone] as const
const MODEL_INKS = [INKS.tan, INKS.teal, INKS.olive, INKS.rust, INKS.stone] as const

export function appInk(index: number) {
	return APP_INKS[index % APP_INKS.length] ?? INKS.stone
}

function modelInk(index: number) {
	return MODEL_INKS[index % MODEL_INKS.length] ?? INKS.stone
}

function node(id: string, title: string, value: string, mark: string, index: number, count: number) {
	return {center: (index + 0.5) / count, id, mark, title, value}
}

// One line of the spend: what an app, a model or every call spent and counted, `~` marking an uncertain figure.
export type UsageLine = {readonly id: string; readonly name: string; readonly spend: Figure; readonly tokens: string}

function costOf(routes: Option.Option<ReturnType<typeof routesOf>>) {
	return Number.sumAll(pipe(routes, Option.getOrElse(Array.empty), Array.map(Struct.get('cost'))))
}

// Each name's part of the whole spend, from 0 to 1.
function shared<Node extends {readonly id: string}>(
	nodes: readonly Node[],
	routes: ReturnType<typeof routesOf>,
	field: Field
) {
	const total = Number.sumAll(Array.map(routes, Struct.get('cost')))
	const named = Array.groupBy(routes, Struct.get(field))
	return Array.map(nodes, found => ({...found, share: total > 0 ? costOf(Record.get(named, found.id)) / total : 0}))
}

function valueOr(values: MutableHashMap.MutableHashMap<string, number>, id: string) {
	return pipe(values, MutableHashMap.get(id), Option.getOrElse(Function.constant(0)))
}

// What stands under a provider: a key that needs a look says so, else what it cost, else the state of its key.
function keyCaption(key: Option.Option<FixedKeyRow>, spent: Option.Option<string>) {
	const state = Option.map(key, Struct.get('state'))
	if (Option.contains(state, 'Refused')) return 'Refused'
	if (Option.contains(state, 'Untested')) return 'Untested'
	return Option.getOrElse(spent, () =>
		Option.match(state, {onNone: Function.constant('—'), onSome: found => (found === 'Not set' ? 'Add key' : found)})
	)
}

export function flowOf(
	usage: Option.Option<{
		readonly apps: readonly UsageLine[]
		readonly models: readonly UsageLine[]
		readonly providers: readonly UsageLine[]
		readonly routes: ReturnType<typeof routesOf>
	}>,
	// The viewer's own keys; none beside another person's spend, whose keys only they can read.
	keys: Option.Option<readonly FixedKeyRow[]>,
	range: Range,
	focus: string
) {
	const report = Option.getOrUndefined(usage)
	const routes = report?.routes ?? []
	const apps = Array.map(report?.apps ?? [], (line, index) => ({
		...node(
			line.id,
			line.name,
			figureText(line.spend),
			Schema.is(Schema.Literals(APP_NAMES))(line.id) ? appMarks[line.id] : '',
			index,
			report?.apps.length ?? 1
		),
		path: String.isEmpty(line.id) ? '' : scopePath(line.id, {range})
	}))
	const models = Array.map(report?.models ?? [], (line, index) =>
		// Its mark already says Claude, so the name keeps to what tells one from another.
		node(
			line.id,
			String.replace(line.name, /^Claude (?=\S)/u, ''),
			figureText(line.spend),
			modelMark(line.name),
			index,
			report?.models.length ?? 1
		)
	)
	const charged = Array.groupBy(routes, Struct.get('provider'))
	const providers = [
		...Array.filter(AiProvider.literals, id => Option.isSome(keys) || Record.has(charged, id)),
		...(Record.has(charged, '') ? [''] : [])
	]
	const credentials = Option.match(keys, {
		onNone: () => Record.empty<string, FixedKeyRow>(),
		onSome: rows => Record.fromIterableBy(rows, Struct.get('provider'))
	})
	const targets = Array.map(providers, (id, index) => {
		const key = Option.getOrUndefined(Record.get(credentials, id))
		const known = Schema.is(AiProvider)(id)
		const spent = pipe(
			report?.providers ?? [],
			Array.findFirst(line => line.id === id),
			Option.map(line => figureText(line.spend))
		)
		return {
			...node(
				id,
				known ? PROVIDERS[id].name : 'Unknown',
				known ? keyCaption(Option.fromUndefinedOr(key), spent) : Option.getOrElse(spent, Function.constant('')),
				known ? brandMarks[id] : '',
				index,
				providers.length
			),
			refused: key?.state === 'Refused'
		}
	})
	const rows = Number.max(apps.length, Number.max(models.length, targets.length))
	const total = Number.sumAll(Array.map(routes, Struct.get('cost')))
	const selected = String.isNonEmpty(focus) && Array.some(models, line => line.id === focus) ? focus : ''
	const modelIndex = MutableHashMap.fromIterable(Array.map(models, (item, index) => Tuple.make(item.id, index)))
	// Both sides use one scale. Stack each route at both ends in column order.
	function ribbons(
		left: readonly ReturnType<typeof node>[],
		right: readonly ReturnType<typeof node>[],
		from: Field,
		to: Field
	) {
		const scale = total > 0 ? 0.76 / rows / total : 0
		// Grouped once and looked up by own name, so a chart costs what its routes do, not every pair of its nodes.
		const leaving = Array.groupBy(routes, Struct.get(from))
		const arriving = Array.groupBy(routes, Struct.get(to))
		const order = MutableHashMap.fromIterable(Array.map(right, (item, index) => Tuple.make(item.id, index)))
		function positions(nodes: readonly ReturnType<typeof node>[], grouped: typeof leaving) {
			return MutableHashMap.fromIterable(
				Array.map(nodes, item => Tuple.make(item.id, item.center - (scale * costOf(Record.get(grouped, item.id))) / 2))
			)
		}
		const a = positions(left, leaving)
		const b = positions(right, arriving)
		return Array.flatMap(left, source =>
			pipe(
				Record.get(leaving, source.id),
				Option.toArray,
				Array.flatten,
				Array.groupBy(Struct.get(to)),
				Record.toEntries,
				Array.map(entry => ({cost: costOf(Option.some(entry[1])), id: entry[0]})),
				Array.filter(target => target.cost > 0),
				Array.sortWith(target => valueOr(order, target.id), Order.Number),
				Array.map(target => {
					const start = valueOr(a, source.id)
					const end = valueOr(b, target.id)
					const width = scale * target.cost
					MutableHashMap.set(a, source.id, start + width)
					MutableHashMap.set(b, target.id, end + width)
					const model = from === 'model' ? source.id : target.id
					return {
						active: String.isEmpty(selected) || selected === model,
						end,
						from: source.id,
						model,
						// Its part of the whole spend.
						share: total > 0 ? target.cost / total : 0,
						start,
						tint: modelInk(valueOr(modelIndex, model)),
						to: target.id,
						width
					}
				})
			)
		)
	}
	return {
		apps: shared(apps, routes, 'app'),
		left: ribbons(apps, models, 'app', 'model'),
		// Its keys are the viewer's, so each opens to be replaced.
		manageable: Option.isSome(keys),
		models: shared(models, routes, 'model'),
		right: ribbons(models, targets, 'model', 'provider'),
		rows,
		selected,
		targets: shared(targets, routes, 'provider')
	}
}
