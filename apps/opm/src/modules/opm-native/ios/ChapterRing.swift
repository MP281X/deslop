internal import ExpoModulesCore
internal import ExpoUI
import SwiftUI

final class ChapterRingProps: UIBaseViewProps {
  @Field var value: Double = 0
  @Field var tint: Color?
  @Field var size: Double = 22
  @Field var label: String = ""
}

// A chapter's place as one smooth ring: the track the whole way round, the read part over it from the top, rounded where it ends.
struct ChapterRingView: ExpoSwiftUI.View {
  @ObservedObject var props: ChapterRingProps
  // Only a change after the ring is on screen animates, so a row scrolled in shows its place at once.
  @State private var shown = false

  init(props: ChapterRingProps) {
    self.props = props
  }

  var body: some View {
    let width = max(props.size * 0.12, 1)
    let read = min(max(props.value, 0), 1)
    ZStack {
      Circle()
        .inset(by: width / 2)
        .stroke(Color.secondary.opacity(0.25), lineWidth: width)
      Circle()
        .inset(by: width / 2)
        .trim(from: 0, to: read)
        .stroke(
          props.tint ?? Color.accentColor,
          style: StrokeStyle(lineWidth: width, lineCap: .round)
        )
        .rotationEffect(.degrees(-90))
    }
    // A mark or a finished chapter fills the ring in place rather than snapping it.
    .animation(shown ? .smooth : nil, value: read)
    .onAppear { shown = true }
    .frame(width: props.size, height: props.size)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(Text(props.label))
  }
}
