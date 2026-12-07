import {Option} from 'effect'

import {AuthError} from '@deslop/runtime/shared/auth'

// The most one answer from an MCP server or its sign-in provider may carry is 8 MiB.
export function boundedBody(body: ReadableStream<Uint8Array>) {
	const read = {bytes: 0}
	return body.pipeThrough(
		new TransformStream<Uint8Array, Uint8Array>({
			transform: (chunk, controller) => {
				read.bytes += chunk.byteLength
				if (read.bytes > 8 * 1024 * 1024) {
					controller.error(
						AuthError.make({
							cause: Option.none(),
							error: Option.none(),
							message: 'The MCP server answered more than 8 MiB'
						})
					)
					return
				}
				controller.enqueue(chunk)
			}
		})
	)
}
