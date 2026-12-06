import ExpoModulesCore
import ExpoUI
import SwiftUI

struct MirrorBar: Record {
  @Field var x: Int = 0
  @Field var y: Double = 0
  @Field var color: Color?
  @Field var opacity: Double = 1
  @Field var value: Double?

  var bar: MirrorBarValue {
    MirrorBarValue(x: Double(x), y: y, color: color ?? .gray, opacity: opacity, value: value)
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
  @Field var readouts: [String] = []
  @Field var restarts: [Int] = []
  @Field var whole: Bool = false
  @Field var scrubs: Bool = false
  @Field var span: String = ""
  @Field var empty: String = ""
  @Field var gap: Color?
  var onSelect = EventDispatcher()
  var onScrub = EventDispatcher()
}

struct MirrorChartView: ExpoSwiftUI.View {
  @ObservedObject var props: MirrorChartProps

  init(props: MirrorChartProps) {
    self.props = props
  }

  var body: some View {
    MirrorChart(
      up: props.up.map(\.bar),
      down: props.down.map(\.bar),
      slots: props.slots,
      ticks: props.ticks.map(\.value),
      readouts: props.readouts,
      restarts: props.restarts,
      whole: props.whole,
      scrubs: props.scrubs,
      span: props.span,
      empty: props.empty,
      gap: props.gap ?? Color(uiColor: .systemBackground),
      select: { slot in props.onSelect(["slot": slot]) },
      scrubbing: { slot in props.onScrub(["scrub": slot ?? -1]) }
    )
  }
}
