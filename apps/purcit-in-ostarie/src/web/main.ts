import {keepReading} from '@deslop/components/web/layout'

keepReading(document.documentElement)
addEventListener('keydown', event => {
	if (event.key !== 'Escape') return
	for (const close of document.querySelectorAll<HTMLElement>('a[aria-expanded="true"]')) {
		if (close.checkVisibility()) close.click()
	}
})
