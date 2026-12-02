import {NativeMetro} from '@effect/ui-native/node'

import {Boolean} from 'effect'

const ORIGIN = '#iphone/origin.ts'

export function iphoneMetro(config: NativeMetro.MetroConfig) {
	const resolve = config.resolver?.resolveRequest

	return NativeMetro.withEffectUi(
		{
			...config,
			resolver: {
				...config.resolver,
				// Leave the origins to Metro so Expo can inline EXPO_PUBLIC_* after the Effect UI prebundle.
				resolveRequest: (
					context: {resolveRequest: NativeMetro.ResolveRequest},
					name: string,
					platform: string | null
				) =>
					(resolve ?? context.resolveRequest)(
						context,
						Boolean.match(name === ORIGIN, {
							onFalse: () => name,
							onTrue: () => `${config.projectRoot}/src/iphone/origin.ts`
						}),
						platform
					)
			}
		},
		{external: [ORIGIN, '@deslop/runtime/shared/origins'], platforms: ['ios']}
	)
}
