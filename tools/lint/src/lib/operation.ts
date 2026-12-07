import {Option} from 'effect'

import type {ESTree, FixFn} from 'vite-plus/lint/plugins'

export type Operation = {call: string; fix: Option.Option<FixFn>; node: ESTree.Node; shape: string}

export function operation(call: string, shape: string, node: ESTree.Node, options: {fix?: FixFn} = {}) {
	return [{call, fix: Option.fromUndefinedOr(options.fix), node, shape}]
}
