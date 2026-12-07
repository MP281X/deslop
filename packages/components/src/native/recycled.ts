import type {ExpoUi} from './expo-ui.ts'

export function systemText<M>(ui: ExpoUi, text: string, textStyle: string) {
	return ui
		.Text<M>()
		.prop('text', text)
		.prop('modifiers', [{$type: 'font', textStyle}])
}
