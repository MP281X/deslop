import ExpoModulesCore
import ExpoUI
import SwiftUI

// Set the minimum on the list. SwiftUI ignores it on the meter alone.
struct MeterRows: ViewModifier {
  func body(content: Content) -> some View {
    content.environment(\.defaultMinListRowHeight, 32)
  }
}

struct MeterSegment: Record {
  @Field var start: Double = 0
  @Field var end: Double = 0
  @Field var value: Double = 0
  @Field var tint: Color?
}

final class SegmentedMeterProps: UIBaseViewProps {
  @Field var segments: [MeterSegment] = []
}

// Each segment spans a fraction of the whole timeline. Leave gaps between them
// on that same scale, including when a fold changes the available width.
struct SegmentedMeterView: ExpoSwiftUI.View {
  @ObservedObject var props: SegmentedMeterProps

  init(props: SegmentedMeterProps) {
    self.props = props
  }

  var body: some View {
    GeometryReader { bounds in
      ForEach(props.segments.indices, id: \.self) { index in
        let segment = props.segments[index]
        let width = bounds.size.width * max(0, segment.end - segment.start)
        Capsule()
          .fill(Color.secondary.opacity(0.3))
          .frame(width: width)
          .overlay(alignment: .leading) {
            Capsule()
              .fill(segment.tint ?? .secondary)
              .frame(width: width * segment.value)
          }
          .offset(x: bounds.size.width * segment.start)
      }
    }
    .frame(height: 6)
    .listRowInsets(EdgeInsets(top: 14, leading: 20, bottom: 12, trailing: 20))
    .accessibilityHidden(true)
  }
}
