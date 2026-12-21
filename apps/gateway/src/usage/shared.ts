import {
	Array,
	Function,
	MutableHashMap,
	Number,
	Option,
	Predicate,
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
import {aiModelName} from '@deslop/runtime/shared/ai'

import type {AiUsageRoute} from '#ai-metering/contract.ts'
import {AiProvider, PROVIDERS} from '#ai-proxy/contract.ts'
import type {FixedKeyRow} from '#ai-proxy/contract.ts'

// The monochrome Phosphor Google logo, rasterized like Gateway's GitHub mark.
const GOOGLE =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAMAAABg3Am1AAAB/lBMVEX////9/f36+vr+/v7t7e3Hx8ebm5t2dnZfX19NTU1LS0tcXFxxcXGUlJS/v7/o6OjLy8t6eno0NDQODg4BAQEAAAALCwsrKytra2u9vb319fXNzc1jY2MVFRUNDQ1QUFC7u7vw8PCKioobGxsQEBBwcHDk5OTe3t5WVlYEBAQgICAnJyciIiIREREDAwM9PT3Y2Ng/Pz8aGhpZWVnIyMjg4ODj4+OlpaVmZmYkJCQCAgIoKCjBwcFAQEAYGBjT09Pf39+Li4smJiZXV1dFRUVeXl4GBgZCQkLu7u6JiYllZWXz8/ODg4MTExPQ0NDMzMwcHBzx8fGHh4cHBwcyMjLn5+dGRkYzMzO8vLwWFhYZGRnGxsbv7+/09PQ2NjbS0tIPDw/7+/ucnJyampp3d3f4+PjOzs62tra1tbW5ubnd3d1gYGD5+fl9fX0SEhIFBQWxsbEUFBQqKirq6upbW1vi4uI3Nzerq6uNjY2Ojo5+fn5JSUnKyspqamqPj4+ZmZksLCwlJSXy8vJDQ0NsbGwKCgrX19fs7OyYmJhRUVH8/PyCgoIwMDDl5eW6urqkpKSXl5eGhoZOTk4+Pj6enp7r6+uurq41NTX29vbJycmQkJA4ODgMDAxISEivr6/39/etra0vLy+pqalTU1PW1tajo6NycnI6OjopKSnp6em6H/HLAAACcUlEQVRIx2NgGLaAkYmJkVi1zCysbOwcnFzcPLx8/IR1MQkICgmLiEKAmLiEpBR+l0jLyIqiADl5BSbc6hWVlEUxgIqqGi716hqaEDUiwlra2jq6elAt+gLY1RsYQuSNjNlMTPn5zaTNLSytwCLWNljNtwVL2rHbwx3N6ODoBBbUZsXifmewY1xYUUKS2cDVDSTu7oER+p4gF2t68aNLePuIASV8/dDF/QNABnkFYomZoGBR0ZBQdFEZkPowfgYsQEopPCwCXVAgEqg+KhpHdMbEMqOLCYIsYGdmIBawxAHVK8cTrZ6BNQGowTiReA1JIBclE6+eIQWoXhg5NlPT0lFBRmYWUowyZwM1aJkiBHJy8/LRgJtlAUKeiROUXpAiQboQM5mLusciNHChaYgWxqKhqBgRMyVAvk4pQoO3qx6mhjJFhAIeIF9XGjliyiuQQGWVL1BBdQ5CnhfItzLHHYo1ukAFtUgCfKAkbIG7TKkDOakeSSC0ASjQqI5LfVMzKEsgO5m5BWSEIy4NBa2gtB+LLCQpBxRyasOuvh1kgVUHiphUJ8gKV29s6ru6QWVHTy+qaJ8KUDDfB0spx9wPktKcgCbMxAMuTCdiFKWJ/XYgmUkx6BJqk0HiwRamqMIs3SDzRRvTMK0WsAYngJ4pUxE5tanAHZxGIqdh85yNNlhH/vRuG7XYnJwZ/DNnNbeChSL7sed21tnQZDancfLcue5FKtB6wnIerjTg4CWGmUjzOdMYcIL5CwzdUJXrLZwQw4APeCxaHGUFUy3i69LRS7CwSl2ydNmk5eIryqolkqVjCamGRi5TU/FKxRziC8IhBgCdBovHBX7oDQAAAABJRU5ErkJggg=='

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
const tones = [APP_TINTS.opm, APP_TINTS.trips, APP_TINTS.deploy, APP_TINTS.stash, APP_TINTS.gateway] as const

function node(id: string, title: string, value: string, mark: string, index: number, count: number) {
	return {center: (index + 0.5) / count, id, mark, title, value}
}

export function scopePath(app: string, range: Range) {
	return `/?app=${encodeURIComponent(app)}&range=${range}`
}

// One line of the spend: what an app, a model or every call spent and counted, `~` marking an uncertain figure.
export type UsageLine = {readonly id: string; readonly name: string; readonly spend: Figure; readonly tokens: string}

export function flowOf(
	usage: Option.Option<{
		readonly apps: readonly UsageLine[]
		readonly models: readonly UsageLine[]
		readonly routes: ReturnType<typeof routesOf>
	}>,
	keys: readonly FixedKeyRow[],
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
		path: String.isEmpty(line.id) ? '' : scopePath(line.id, range)
	}))
	const models = Array.map(report?.models ?? [], (line, index) =>
		node(line.id, line.name, figureText(line.spend), modelMark(line.name), index, report?.models.length ?? 1)
	)
	const providers = [...AiProvider.literals, ...(Array.some(routes, row => String.isEmpty(row.provider)) ? [''] : [])]
	const credentials = Record.fromIterableBy(keys, Struct.get('provider'))
	const targets = Array.map(providers, (id, index) => {
		const key = Option.getOrUndefined(Record.get(credentials, id))
		const known = Schema.is(AiProvider)(id)
		const saved = key?.saved === true ? 'My key set' : 'Add my key'
		const state = Predicate.isNotUndefined(key) && Option.isSome(key.problem) ? 'Refused' : saved
		const status = Predicate.isUndefined(key) ? '—' : state
		return node(
			id,
			known ? PROVIDERS[id].name : 'Unknown',
			known ? status : '',
			known ? brandMarks[id] : '',
			index,
			providers.length
		)
	})
	const rows = Number.max(apps.length, Number.max(models.length, targets.length))
	const total = Number.sumAll(Array.map(routes, Struct.get('cost')))
	const selected = String.isNonEmpty(focus) && Array.some(models, line => line.id === focus) ? focus : ''
	// Both sides use one scale. Stack each route at both ends in column order.
	function ribbons(
		left: readonly ReturnType<typeof node>[],
		right: readonly ReturnType<typeof node>[],
		from: Field,
		to: Field
	) {
		const scale = total > 0 ? 0.76 / rows / total : 0
		// Each node's routes, grouped once: a chart of many apps and models never goes through every route again for each pair.
		const leaving = Array.groupBy(routes, Struct.get(from))
		const arriving = Array.groupBy(routes, Struct.get(to))
		function positions(
			nodes: readonly ReturnType<typeof node>[],
			grouped: Readonly<Record<string, ReturnType<typeof routesOf>>>
		) {
			return MutableHashMap.fromIterable(
				Array.map(nodes, item =>
					Tuple.make(
						item.id,
						item.center - (scale * Number.sumAll(Array.map(grouped[item.id] ?? [], Struct.get('cost')))) / 2
					)
				)
			)
		}
		const a = positions(left, leaving)
		const b = positions(right, arriving)
		return Array.flatMap(left, source => {
			const reached = Array.groupBy(leaving[source.id] ?? [], Struct.get(to))
			return Array.flatMap(right, target => {
				const cost = Number.sumAll(Array.map(reached[target.id] ?? [], Struct.get('cost')))
				if (cost <= 0) return []
				const start = pipe(a, MutableHashMap.get(source.id), Option.getOrElse(Function.constant(0)))
				const end = pipe(b, MutableHashMap.get(target.id), Option.getOrElse(Function.constant(0)))
				const width = scale * cost
				MutableHashMap.set(a, source.id, start + width)
				MutableHashMap.set(b, target.id, end + width)
				const model = from === 'model' ? source.id : target.id
				const index = pipe(
					models,
					Array.findFirstIndex(item => item.id === model),
					Option.getOrElse(Function.constant(0))
				)
				return [
					{
						active: String.isEmpty(selected) || selected === model,
						end,
						model,
						start,
						tint: tones[index % tones.length] ?? APP_TINTS.gateway,
						width
					}
				]
			})
		})
	}
	return {
		apps,
		left: ribbons(apps, models, 'app', 'model'),
		models,
		right: ribbons(models, targets, 'model', 'provider'),
		rows,
		selected,
		targets
	}
}
