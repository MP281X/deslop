import ExpoModulesCore
import ExpoUI
import SwiftUI

struct MirrorBar: Record {
  @Field var x: Int = 0
  @Field var y: Double = 0
  @Field var color: Color?
  @Field var opacity: Double = 1

  var value: MirrorBarValue {
    MirrorBarValue(x: x, y: y, color: color ?? .gray, opacity: opacity)
  }
}

struct MirrorTick: Record {
  @Field var x: Int = 0
  @Field var label: String = ""

  var value: MirrorTickValue {
    MirrorTickValue(x: x, label: label)
  }
}

final class MirrorChartProps: UIBaseViewProps {
  @Field var up: [MirrorBar] = []
  @Field var down: [MirrorBar] = []
  @Field var slots: Int = 60
  @Field var ticks: [MirrorTick] = []
  @Field var gap: Color?
  var onSelect = EventDispatcher()
}

struct MirrorChartView: ExpoSwiftUI.View {
  @ObservedObject var props: MirrorChartProps

  init(props: MirrorChartProps) {
    self.props = props
  }

  var body: some View {
    MirrorChart(
      up: props.up.map(\.value),
      down: props.down.map(\.value),
      slots: props.slots,
      ticks: props.ticks.map(\.value),
      gap: props.gap ?? Color(uiColor: .systemBackground)
    ) { slot in
      props.onSelect(["slot": slot])
    }
  }
}
