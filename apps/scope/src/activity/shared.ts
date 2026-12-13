import {Option, Record, String} from 'effect'

import {appMarks} from '@deslop/components/marks'

export function sourceMark(app: string) {
	return Option.getOrUndefined(
		Record.get<string, string>(appMarks, String.replace(app, /-(?:server|web|iphone)$/u, ''))
	)
}
