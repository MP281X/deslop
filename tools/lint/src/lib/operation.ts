import type {Context, ESTree} from 'vite-plus/lint/plugins'

export type Operation = {call: string; fix?: Parameters<Context['report']>[0]['fix']; node: ESTree.Node; shape: string}

export function operation(call: string, shape: string, node: ESTree.Node, fix?: Operation['fix']) {
	return [{call, fix, node, shape}]
}
