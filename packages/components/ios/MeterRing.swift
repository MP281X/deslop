import ExpoModulesCore
import ExpoUI
import SwiftUI

final class MeterRingProps: UIBaseViewProps {
  @Field var value: Double = 0
  @Field var tint: Color?
  @Field var size: Double = 20
  @Field var label = ""
}

struct MeterRingView: ExpoSwiftUI.View {
  @ObservedObject var props: MeterRingProps
  @ScaledMetric(relativeTo: .body) private var scale: CGFloat = 1

  init(props: MeterRingProps) {
    self.props = props
  }

  var body: some View {
    let size = props.size * scale
    let width = max(size * 0.13, 1.5)
    let circle = Circle().inset(by: width / 2)
    ZStack {
      circle.stroke(Color.secondary.opacity(0.3), lineWidth: width)
      if props.value > 0 {
        circle.trim(from: 0, to: props.value)
          .stroke(props.tint ?? .secondary, style: StrokeStyle(lineWidth: width, lineCap: .round))
          .rotationEffect(.degrees(-90))
      }
    }
    .frame(width: size, height: size)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(Text(props.label))
  }
}
