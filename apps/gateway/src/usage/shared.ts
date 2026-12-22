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

// How much of the chart's height the whole spend may take, so the names keep gaps between them.
const SPENT = 0.62
// What a name's words need of the room its row brings, the row being the tallest column's.
const WORDS = 0.72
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

type FlowName = {readonly id: string; readonly mark: string; readonly title: string; readonly value: string}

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

// Stands a column's names from the top of the chart to its foot, each as tall as what it cost or as its words, with even gaps.
function standing<Node extends {readonly share: number}>(
	nodes: readonly Node[],
	options: {room: number; scale: number}
) {
	const left = 1 - Number.sumAll(Array.map(nodes, found => Number.max(options.room, found.share * options.scale)))
	const gap = nodes.length > 1 ? left / Number.decrement(nodes.length) : 0
	return Array.mapAccum(nodes, nodes.length > 1 ? 0 : left / 2, (top, found) => {
		const spent = found.share * options.scale
		const height = Number.max(options.room, spent)
		// `top` is where its ribbons begin.
		return Tuple.make(top + height + gap, {...found, center: top + height / 2, top: top + (height - spent) / 2})
	})[1]
}

function valueOr(values: MutableHashMap.MutableHashMap<string, number>, id: string) {
	return pipe(values, MutableHashMap.get(id), Option.getOrElse(Function.constant(0)))
}

// What stands under a provider: a key that is missing or needs a look says so, else what it cost, else the state of its key.
function keyCaption(key: Option.Option<FixedKeyRow>, spent: Option.Option<string>) {
	const state = Option.map(key, Struct.get('state'))
	if (Option.contains(state, 'Refused')) return 'Refused'
	if (Option.contains(state, 'Untested')) return 'Untested'
	if (Option.contains(state, 'Not set')) return 'Add key'
	return pipe(
		spent,
		Option.orElse(() => state),
		Option.getOrElse(Function.constant('—'))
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
	const apps = Array.map(report?.apps ?? [], line => ({
		id: line.id,
		mark: Schema.is(Schema.Literals(APP_NAMES))(line.id) ? appMarks[line.id] : '',
		path: String.isEmpty(line.id) ? '' : scopePath(line.id, {range}),
		title: line.name,
		value: figureText(line.spend)
	}))
	const models = Array.map(
		report?.models ?? [],
		line =>
			({
				id: line.id,
				mark: modelMark(line.name),
				// Its mark already says Claude, so the name keeps to what tells one from another.
				title: String.replace(line.name, /^Claude (?=\S)/u, ''),
				value: figureText(line.spend)
			}) satisfies FlowName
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
	const targets = Array.map(providers, id => {
		const key = Option.getOrUndefined(Record.get(credentials, id))
		const known = Schema.is(AiProvider)(id)
		const spent = pipe(
			report?.providers ?? [],
			Array.findFirst(line => line.id === id),
			Option.map(line => figureText(line.spend))
		)
		return {
			id,
			mark: known ? brandMarks[id] : '',
			refused: key?.state === 'Refused',
			title: known ? PROVIDERS[id].name : 'Unknown',
			value: known ? keyCaption(Option.fromUndefinedOr(key), spent) : Option.getOrElse(spent, Function.constant(''))
		}
	})
	const columns = {
		apps: shared(apps, routes, 'app'),
		models: shared(models, routes, 'model'),
		targets: shared(targets, routes, 'provider')
	}
	const room = WORDS / Array.reduce(Record.values(columns), 1, (most, nodes) => Number.max(most, nodes.length))
	// The most the spend may take while every name still has room for its words: with a column's largest drawn in proportion, the rest keep only that room. Every column uses this one scale, so a ribbon is as thick where it ends as where it starts.
	const scale = pipe(
		Record.values(columns),
		Array.flatMap(nodes =>
			pipe(
				nodes,
				Array.map(Struct.get('share')),
				Array.sort(Order.flip(Order.Number)),
				Array.scan(0, (sum, share) => sum + share),
				Array.map((sum, drawn) => (sum > 0 ? (1 - (nodes.length - drawn) * room) / sum : SPENT))
			)
		),
		Array.reduce(SPENT, Number.min)
	)
	const stood = {
		apps: standing(columns.apps, {room, scale}),
		models: standing(columns.models, {room, scale}),
		targets: standing(columns.targets, {room, scale})
	}
	const total = Number.sumAll(Array.map(routes, Struct.get('cost')))
	const selected = String.isNonEmpty(focus) && Array.some(models, line => line.id === focus) ? focus : ''
	const modelIndex = MutableHashMap.fromIterable(Array.map(models, (item, index) => Tuple.make(item.id, index)))
	// Stack each route at both ends in column order.
	function ribbons(
		left: readonly {readonly id: string; readonly top: number}[],
		right: readonly {readonly id: string; readonly top: number}[],
		from: Field,
		to: Field
	) {
		// Grouped once and looked up by own name, so a chart costs what its routes do, not every pair of its nodes.
		const leaving = Array.groupBy(routes, Struct.get(from))
		const order = MutableHashMap.fromIterable(Array.map(right, (item, index) => Tuple.make(item.id, index)))
		const a = MutableHashMap.fromIterable(Array.map(left, item => Tuple.make(item.id, item.top)))
		const b = MutableHashMap.fromIterable(Array.map(right, item => Tuple.make(item.id, item.top)))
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
					const width = total > 0 ? (scale * target.cost) / total : 0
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
		apps: stood.apps,
		left: ribbons(stood.apps, stood.models, 'app', 'model'),
		// Its keys are the viewer's, so each opens to be replaced.
		manageable: Option.isSome(keys),
		models: stood.models,
		right: ribbons(stood.models, stood.targets, 'model', 'provider'),
		selected,
		targets: stood.targets
	}
}
