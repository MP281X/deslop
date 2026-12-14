import {Array, Function, Option, Predicate, pipe} from 'effect'

import {countFormat} from '@deslop/components/format'
import {PaneRead, READY} from '@deslop/components/panes'
import {Icon} from '@deslop/components/web'
import {kpiStrip} from '@deslop/components/web/hero'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import type {Tone} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {GatewayScreen} from '#app'

import {lookupRead, problemOf, spendLabel, tokensLabel} from './screen.ts'
import type {ListRead, Interval} from './screen.ts'

import type {KeyRow} from '#ai-proxy/screen.ts'
import {spendSections} from '#ai-proxy/web.ts'
import type {ServerRow} from '#connections/screen.ts'
import {compactRow, counted, problemLabel} from '#figure/web.ts'
import {DirectoryPane, paneId, shownPane} from '#gateway/screen.ts'
import type {DirectoryData} from '#gateway/screen.ts'

function retryRows(h: WebHost, screen: GatewayScreen, reads: readonly ListRead<unknown>[]) {
	const failures = Array.getSomes(
		Array.map(reads, read =>
			Option.map(problemOf(read), problem =>
				Row.Root(h, {key: problem.text}).children(
					Row.Content(h).children(Row.Title(h, {text: problem.text, tone: 'error', wrap: true})),
					problem.retry && screen.retry(Row.Action(h, {prominent: true}), 'click').children('Retry')
				)
			)
		)
	)
	return Array.isReadonlyArrayNonEmpty(failures) && section(h, 'errors', '', failures)
}

function reconnect(h: WebHost, screen: GatewayScreen, server: ServerRow) {
	return Option.getOrUndefined(
		Option.map(server.action, action => {
			const label = action === 'Sign In' ? 'Sign in' : action
			return screen
				.connect(
					Row.Action(h, {disabled: screen.busy, prominent: true}).attr('aria-label', `${label} ${server.name}`),
					'click',
					server.id
				)
				.children(label)
		})
	)
}

function replaceKey(h: WebHost, screen: GatewayScreen, key: KeyRow) {
	return screen
		.replace(
			Row.Action(h, {disabled: screen.busy || !screen.writable, prominent: Option.isSome(key.problem)}).attr(
				'aria-label',
				`Replace ${key.name} key`
			),
			'click',
			key.provider
		)
		.children('Replace')
}

function serverMark(h: WebHost, server: ServerRow) {
	return LogoTile(h, {...Option.getOrUndefined(server.mark), symbol: 'link', tint: 'currentColor'})
}

export function home(h: WebHost, screen: GatewayScreen, directory: DirectoryData, subtitle: Option.Option<string>) {
	return list(h, {
		key: 'home',
		rows: [
			Option.getOrUndefined(Option.map(subtitle, text => h.div.class('gateway-summary').children(text))),
			retryRows(h, screen, [screen.servers, screen.keys, screen.aiUsage, screen.mcpUsage]),
			Array.isReadonlyArrayEmpty(directory.keys) &&
				Array.isReadonlyArrayEmpty(directory.servers) &&
				PaneRead.is('Ready')(screen.keys.read) &&
				PaneRead.is('Ready')(screen.servers.read) &&
				h.p.children('No keys or servers'),
			Array.isReadonlyArrayNonEmpty(directory.keys) &&
				counted(
					h,
					'keys',
					'Keys',
					'Spend',
					Array.map(directory.keys, key =>
						compactRow(h, screen, DirectoryPane.cases.Key.make({provider: key.provider}), {
							action: Option.isSome(key.problem) && replaceKey(h, screen, key),
							mark: Icon(h, 'key', 16),
							name: key.name,
							note: key.tail,
							problem: key.problem,
							tone: 'error',
							value: Option.match(key.spend, {onNone: Function.constant('—'), onSome: spent => spendLabel(spent.total)})
						})
					)
				),
			Array.isReadonlyArrayNonEmpty(directory.servers) &&
				counted(
					h,
					'servers',
					'Servers',
					'Calls',
					Array.map(directory.servers, server =>
						compactRow(h, screen, DirectoryPane.cases.Server.make({id: server.id}), {
							action: reconnect(h, screen, server),
							mark: serverMark(h, server),
							name: server.name,
							problem: server.problem,
							tone: Option.getOrElse(server.tone, Function.constant('secondary' as const)),
							value: Option.match(server.calls, {onNone: Function.constant('—'), onSome: called => called.total})
						})
					)
				),
			...Option.match(directory.spend, {onNone: Array.empty, onSome: spent => spendSections(h, spent)})
		]
	})
}

function unavailable(lists: readonly ListRead<unknown>[], line: string) {
	return {
		content: Function.constUndefined,
		read: Option.getOrElse(lookupRead(lists), () => PaneRead.Failed({message: line, retry: false})),
		title: ''
	} satisfies ColumnOptions<never>
}

function intervals(h: WebHost, title: string, rows: readonly Interval[]) {
	return (
		Array.isReadonlyArrayNonEmpty(rows) &&
		h.details
			.key(title)
			.class('gateway-intervals')
			.attr('open', '')
			.children(
				h.summary.children(Icon(h, 'chevron.right', 16), title, h.span.children(countFormat.format(rows.length))),
				h.div
					.attr('role', 'list')
					.children(
						Array.map(rows, row =>
							Row.Root(h, {key: row.id}).children(
								Row.Content(h).children(Row.Title(h, {text: row.name, wrap: true}), Row.Value(h, {text: row.value}))
							)
						)
					)
			)
	)
}

export function detail(h: WebHost, screen: GatewayScreen, directory: DirectoryData) {
	const pane = Option.getOrUndefined(shownPane(screen.directory.pane, directory))
	if (Predicate.isUndefined(pane)) return unavailable([screen.keys, screen.servers], 'No keys or servers')
	function attention(problem: Option.Option<string>, tone: Tone) {
		return Option.getOrUndefined(Option.map(problem, text => problemLabel(h, text, tone)))
	}
	return DirectoryPane.match(pane, {
		Key: target =>
			pipe(
				directory.keys,
				Array.findFirst(key => key.provider === target.provider),
				Option.match({
					onNone: () => unavailable([screen.keys], 'Key not found'),
					onSome: key =>
						({
							content: () =>
								list(h, {
									key: paneId(pane),
									rows: [
										attention(key.problem, 'error'),
										retryRows(h, screen, [screen.keys, screen.aiUsage]),
										...Option.match(key.spend, {
											onNone: Array.empty,
											onSome: spent => [
												kpiStrip(h, 'spend', [
													{
														label: spent.total.costUncertain ? 'Estimated spend' : 'Spend',
														value: spendLabel(spent.total)
													},
													{label: 'Tokens', value: tokensLabel(spent.total)},
													...(spent.total.missing > 0
														? [{label: 'Incomplete', value: countFormat.format(spent.total.missing)}]
														: [])
												]),
												intervals(h, 'Spend by interval', spent.intervals)
											]
										})
									]
								}),
							controls: replaceKey(h, screen, key),
							lead: Icon(h, 'key', 16),
							read: READY,
							subtitle: key.masked,
							title: key.name
						}) satisfies ColumnOptions<never>
				})
			),
		Server: target =>
			pipe(
				directory.servers,
				Array.findFirst(server => server.id === target.id),
				Option.match({
					onNone: () => unavailable([screen.servers], 'Server not found'),
					onSome: server =>
						({
							content: () =>
								list(h, {
									key: paneId(pane),
									rows: [
										attention(server.problem, Option.getOrElse(server.tone, Function.constant('secondary' as const))),
										retryRows(h, screen, [screen.servers, screen.mcpUsage]),
										...Option.match(server.calls, {
											onNone: Array.empty,
											onSome: called => [
												kpiStrip(h, 'calls', [{label: 'Calls', value: called.total}]),
												intervals(h, 'Calls by interval', called.intervals)
											]
										}),
										Array.isReadonlyArrayNonEmpty(server.names) &&
											section(
												h,
												'tools',
												'Tools',
												Array.map(server.names, name =>
													Row.Root(h, {code: true, key: name}).children(
														Row.Content(h).children(Row.Title(h, {text: name, wrap: true}))
													)
												)
											)
									]
								}),
							controls: reconnect(h, screen, server),
							lead: serverMark(h, server),
							read: READY,
							subtitle: server.host,
							title: server.name
						}) satisfies ColumnOptions<never>
				})
			)
	})
}
