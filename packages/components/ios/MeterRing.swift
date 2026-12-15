import ExpoModulesCore
import ExpoUI
import SwiftUI

final class MeterRingProps: UIBaseViewProps {
  @Field var value: Double = 0
  @Field var tint: Color?
  @Field var size: Double = 20
  @Field var label = ""
  @Field var symbol = ""
}

struct MeterRingView: ExpoSwiftUI.View {
  @ObservedObject var props: MeterRingProps
  @ScaledMetric(relativeTo: .body) private var scale: CGFloat = 1

  init(props: MeterRingProps) {
    self.props = props
  }

  var body: some View {
    let size = props.size * scale
    let width = max(size * 0.08, 1.5)
    let stroke = StrokeStyle(lineWidth: width, lineCap: .round)
    let circle = Circle().inset(by: width / 2)
    ZStack {
      // Leave the lower quarter open, like the Duo status gauge.
      circle.trim(from: 0, to: 0.75)
        .stroke(Color.primary.opacity(0.22), style: stroke)
        .rotationEffect(.degrees(135))
      if props.value > 0 {
        circle.trim(from: 0, to: 0.75 * props.value)
          .stroke(props.tint ?? .secondary, style: stroke)
          .rotationEffect(.degrees(135))
      }
      Image(systemName: props.symbol)
        .font(.system(size: size * 0.38, weight: .semibold))
        .foregroundStyle(.primary)
        .offset(y: size * 0.025)
    }
    .frame(width: size, height: size)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(Text(props.label))
  }
}
