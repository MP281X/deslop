import {NativeMetro} from '@effect/ui-native/node'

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
					platform: Parameters<NativeMetro.ResolveRequest>[2]
				) =>
					(resolve ?? context.resolveRequest)(
						context,
						name === ORIGIN ? `${config.projectRoot}/src/iphone/origin.ts` : name,
						platform
					)
			}
		},
		{external: [ORIGIN, '@deslop/runtime/shared/origins'], platforms: ['ios']}
	)
}
