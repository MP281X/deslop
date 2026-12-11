import ActivityKit
import SwiftUI
import UIKit
import WidgetKit

@main
struct ChapterActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: ChapterActivityAttributes.self) { context in
            HStack(spacing: 14) {
                Cover(link: context.attributes.url, width: 46, height: 64)
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(context.state.name) \(context.state.number)")
                        .font(.headline)
                        .monospacedDigit()
                        .lineLimit(1)
                    released(context.state)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            .padding(16)
            // Without a tint iOS draws the card opaque black; a clear one gives the system's glass, as other apps' activities have.
            .activityBackgroundTint(.clear)
            .widgetURL(context.attributes.url)
        } dynamicIsland: { context in
            DynamicIsland {
                // The cover leads and the chapter's number sits beside the camera, as Apple's own activities put their two ends.
                DynamicIslandExpandedRegion(.leading) {
                    Cover(link: context.attributes.url, width: 44, height: 62).padding(.leading, 6)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Text(context.state.number)
                        .font(.title.bold())
                        .monospacedDigit()
                        .foregroundStyle(Self.accent)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                        .padding(.trailing, 6)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(context.state.name).font(.headline).lineLimit(1)
                        released(context.state)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityElement(children: .combine)
                    .padding(.horizontal, 6)
                }
            } compactLeading: {
                OpmMark(size: 22)
            } compactTrailing: {
                Text(context.state.number).font(.caption.bold().monospacedDigit()).foregroundStyle(Self.accent)
            } minimal: {
                OpmMark(size: 20)
            }
            .widgetURL(context.attributes.url)
        }
    }

    // OPM's yellow.
    static let accent = Color(red: 1, green: 214 / 255, blue: 10 / 255)

    private func released(_ state: ChapterActivityAttributes.ContentState) -> some View {
        Text("Out now · \(state.pages) \(state.pages == 1 ? "page" : "pages")")
            .font(.subheadline)
            .monospacedDigit()
            .foregroundStyle(.secondary)
            .lineLimit(1)
    }
}

// The chapter's cover, which the app saved for the activity; until it has, the OPM mark on a tile of the cover's size, so nothing moves when it lands.
private struct Cover: View {
    let link: URL
    let width: CGFloat
    let height: CGFloat

    var body: some View {
        Group {
            if let file = ChapterCovers.file(link), let picture = UIImage(contentsOfFile: file.path) {
                Image(uiImage: picture).resizable().aspectRatio(contentMode: .fill)
            } else {
                Color(white: 0.17).overlay { OpmMark(size: width * 0.6, tile: false) }
            }
        }
        .frame(width: width, height: height)
        .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
        .accessibilityHidden(true)
    }
}

// The OPM mark on the neutral tile every logo sits on.
private struct OpmMark: View {
    let size: CGFloat
    var tile = true

    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.25, style: .continuous)
            .fill(tile ? Color(white: 0.17) : .clear)
            .frame(width: size, height: size)
            .overlay { Image("OpmMark").resizable().interpolation(.none).padding(size * 0.1) }
            .accessibilityLabel("OPM")
    }
}
