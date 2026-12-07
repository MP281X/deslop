import {Schema} from 'effect'

import type {
	AlertProps,
	ButtonProps,
	ContentUnavailableViewProps,
	GaugeProps,
	HostProps,
	HStackProps,
	ImageProps,
	ListProps,
	NavigationSplitViewProps,
	PickerProps,
	PopoverViewProps,
	ProgressViewProps,
	SectionProps,
	SpacerProps,
	TextFieldProps,
	ToggleProps,
	VStackProps,
	ZStackProps
} from '@expo/ui/swift-ui'

export type FieldAxis = typeof FieldAxis.Type
const FieldAxis = Schema.Literals(['horizontal', 'vertical'])

// A field's text is the object id of the shared state that holds it.
export type FieldPropsEncoded = {
	readonly autoFocus?: TextFieldProps['autoFocus']
	readonly axis?: FieldAxis
	readonly maxLength?: TextFieldProps['maxLength']
	readonly placeholder?: TextFieldProps['placeholder']
	readonly text?: number | undefined
}

// This package's own picture view: a remote URL, drawn as a template or in its own colours.
export type RemoteImageEncoded = {readonly template?: boolean; readonly url?: string}

// The props of each SwiftUI view Expo UI registers, by the names and types it hands to Swift, so `.prop` with another type does not compile.
export type SwiftUIViewsEncoded = {
	Alert: {readonly isPresented?: AlertProps['isPresented']; readonly title?: AlertProps['title']}
	// SwiftUI's role is not the RN view's accessibility role, so the button takes it as `buttonRole`.
	Button: {
		readonly buttonRole?: ButtonProps['role']
		readonly label?: ButtonProps['label']
		readonly systemImage?: ButtonProps['systemImage']
	}
	Column: {readonly alignment?: VStackProps['alignment']; readonly spacing?: VStackProps['spacing']}
	Field: FieldPropsEncoded
	Gauge: {readonly max?: GaugeProps['max']; readonly min?: GaugeProps['min']; readonly value?: GaugeProps['value']}
	// Expo UI's Host hands Swift its content's size split by axis.
	Host: {
		readonly colorScheme?: HostProps['colorScheme'] | undefined
		readonly ignoreSafeArea?: HostProps['ignoreSafeArea']
		readonly layoutDirection?: HostProps['layoutDirection']
		readonly matchContentsHorizontal?: boolean
		readonly matchContentsVertical?: boolean
		readonly pointerEvents?: HostProps['pointerEvents']
		readonly seedColor?: HostProps['seedColor']
	}
	Image: {
		readonly color?: ImageProps['color']
		readonly size?: ImageProps['size']
		readonly systemName?: ImageProps['systemName']
		readonly uiImage?: ImageProps['uiImage']
	}
	Labeled: {readonly label?: string}
	List: {readonly selection?: readonly NonNullable<ListProps['selection']>[number][]}
	Overlay: {readonly alignment?: ZStackProps['alignment']}
	Picker: {
		readonly label?: string
		readonly selection?: PickerProps['selection']
		readonly systemImage?: PickerProps['systemImage']
	}
	Popover: {
		readonly arrowEdge?: PopoverViewProps['arrowEdge']
		readonly attachmentAnchor?: PopoverViewProps['attachmentAnchor']
		readonly isPresented?: PopoverViewProps['isPresented']
	}
	Progress: {readonly value?: ProgressViewProps['value']}
	// The React Native host inside SwiftUI sizes itself from its content.
	RNHost: {
		readonly expoInternalBoundedByHost?: boolean
		readonly expoInternalSizeFromChildren?: boolean
		readonly matchContentsHorizontal?: boolean
		readonly matchContentsVertical?: boolean
	}
	Section: {readonly isExpanded?: SectionProps['isExpanded']; readonly title?: SectionProps['title']}
	Secure: FieldPropsEncoded
	// A slot names the part of its parent it fills; its extra props are the parent's settings for that part.
	Slot: {readonly extraProps?: Readonly<Record<string, Schema.Json>>; readonly name: string}
	Spacer: {readonly minLength?: SpacerProps['minLength']}
	// The split view reports its compact column's changes only when asked to.
	Split: {
		readonly columnVisibility?: NavigationSplitViewProps['columnVisibility']
		readonly onPreferredCompactColumnChange?: boolean
		readonly preferredCompactColumn?: NavigationSplitViewProps['preferredCompactColumn']
	}
	Stack: {readonly alignment?: HStackProps['alignment']; readonly spacing?: HStackProps['spacing']}
	Text: {readonly text?: string}
	Toggle: {
		readonly isOn?: ToggleProps['isOn']
		readonly label?: ToggleProps['label']
		readonly systemImage?: ToggleProps['systemImage']
	}
	Unavailable: {
		readonly description?: ContentUnavailableViewProps['description']
		readonly systemImage?: ContentUnavailableViewProps['systemImage']
		readonly title?: ContentUnavailableViewProps['title']
	}
}
