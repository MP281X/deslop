import {Array, Function, Option} from 'effect'

import {Answer, AnswerLead} from '@deslop/components/web/answer'
import type {WebHost} from '@deslop/components/web/page'

import {MACHINE} from '#inventory/contract.ts'
import {LoadBlock} from '#load/web.ts'
import type {Overview} from '#overview/screen.ts'

// The machine: how many need the person, then its three measures over the span.
export function machinePage(h: WebHost, overview: Overview) {
	return Answer(h)
		.key(MACHINE)
		.children(
			AnswerLead(h, {
				named: true,
				note: {text: Option.getOrElse(overview.line, Function.constant('')), tone: Option.some('error')},
				value: {text: overview.title, tone: Option.none()}
			}),
			Array.map(overview.machine, chart => LoadBlock(h, chart, {hover: MACHINE, tone: Option.none()}))
		)
}
