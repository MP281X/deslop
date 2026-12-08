import {Option} from 'effect'

import {updateBar} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {system} from '@deslop/components/native/grouped'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {splitPane} from '@deslop/components/native/split'
import {NATIVE_STYLES, NativeTheme} from '@deslop/components/native/theme'
import {accountNotice, shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'

import type {StashScreen} from '#app'

import {detail} from '#rules/iphone.ts'
import {saved} from '#saved/iphone.ts'

export function StashPhone(h: PhoneHost, screen: StashScreen) {
	return NativeTheme(h, scheme => {
		const ui = nativeComponents<never>({hue: hues.stash, scheme, system})
		return Option.getOrElse(shellProblem(h, ui, screen, Option.none()), () =>
			h.view
				.style(NATIVE_STYLES[scheme].frame)
				.children(
					splitPane<never>(h, system, {
						detail: detail(screen, scheme),
						list: {
							content: () => saved(h, screen, scheme),
							read: screen.notesRead,
							title: 'Stash',
							toolbar: screen.toolbar
						},
						retry: screen.retry
					}),
					...Option.toArray(accountNotice(h, ui, screen.accountSignOut.problem)),
					updateBar(h, system)
				)
		)
	})
}
