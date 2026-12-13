internal import ExpoModulesCore
internal import ExpoUI
import SwiftUI

final class ChapterRingProps: UIBaseViewProps {
  @Field var value: Double = 0
  @Field var tint: Color?
  @Field var size: Double = 22
  @Field var label: String = ""
  // "new", "unread", "reading" or "read".
  @Field var state: String = "reading"
}

// A chapter's status in one glyph: a gold dot in a ring when new, an empty ring before it is opened, the read part of a ring from the top while reading, and a check once read.
struct ChapterRingView: ExpoSwiftUI.View {
  @ObservedObject var props: ChapterRingProps
  // Only a change after the ring is on screen animates, so a row scrolled in shows its place at once.
  @State private var shown = false
  // The glyph grows with the reader's text size, as the row's name does.
  @ScaledMetric(relativeTo: .body) private var scale: CGFloat = 1

  init(props: ChapterRingProps) {
    self.props = props
  }

  var body: some View {
    let size = props.size * scale
    let width = max(size * 0.09, 1.5)
    let read = min(max(props.value, 0), 1)
    let tint = props.tint ?? Color.accentColor
    ZStack {
      switch props.state {
      case "new":
        // A new chapter: a gold dot inside a gold ring.
        Circle()
          .inset(by: width / 2)
          .stroke(tint, lineWidth: width)
        Circle()
          .inset(by: width * 2.4)
          .fill(tint)
      case "unread":
        Circle()
          .inset(by: width / 2)
          .stroke(Color.secondary, lineWidth: width)
      case "read":
        Image(systemName: "checkmark")
          .font(.system(size: size * 0.62, weight: .semibold))
          .foregroundStyle(.secondary)
      default:
        Circle()
          .inset(by: width / 2)
          .stroke(Color.secondary.opacity(0.3), lineWidth: width * 1.4)
        Circle()
          .inset(by: width / 2)
          .trim(from: 0, to: read)
          .stroke(tint, style: StrokeStyle(lineWidth: width * 1.4, lineCap: .round))
          .rotationEffect(.degrees(-90))
      }
    }
    // A mark or a finished chapter fills the ring in place rather than snapping it.
    .animation(shown ? .smooth : nil, value: read)
    .onAppear { shown = true }
    .frame(width: size, height: size)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(Text(props.label))
  }
}
