import ActivityKit
import SwiftUI
import WidgetKit

@main
struct ChapterActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: ChapterActivityAttributes.self) { context in
            details(context.state)
                .padding(16)
                .activityBackgroundTint(.black)
                .widgetURL(context.attributes.url)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.bottom) {
                    details(context.state)
                        .padding(.horizontal, 12)
                }
            } compactLeading: {
                OpmMark(size: 22)
            } compactTrailing: {
                Text(context.state.number).font(.caption.bold().monospacedDigit())
            } minimal: {
                OpmMark(size: 20)
            }
            .widgetURL(context.attributes.url)
        }
    }

    private func details(_ state: ChapterActivityAttributes.ContentState) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 8) {
                OpmMark(size: 22)
                Text("\(state.name) \(state.number)")
                    .font(.headline)
                    .monospacedDigit()
                    .lineLimit(1)
            }
            Text("Out now · \(state.pages) pages")
                .font(.caption)
                .monospacedDigit()
                .foregroundStyle(.secondary)
            Text("Tap to read").font(.caption)
        }
        .foregroundStyle(.white)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

// The OPM mark on the neutral tile every logo sits on.
private struct OpmMark: View {
    let size: CGFloat

    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.25, style: .continuous)
            .fill(Color(white: 0.17))
            .frame(width: size, height: size)
            .overlay { Image("OpmMark").resizable().interpolation(.none).padding(size * 0.1) }
            .accessibilityLabel("OPM")
    }
}
