import type {View} from '@effect/ui'
import type {Native} from '@effect/ui-native'
import {RefreshControl} from '@effect/ui-native/kit'

export type PullRefresh = {press: View.Part<string, [event: string]>; refreshing: boolean}

export function pullRefresh<M>(h: Native.H<M>, options?: PullRefresh) {
	if (options === undefined) return undefined
	const control = RefreshControl(h).refreshing(options.refreshing)
	if (options.refreshing) return control
	return options.press(control, 'refresh')
}
