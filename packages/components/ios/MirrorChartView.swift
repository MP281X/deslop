import ExpoModulesCore
import ExpoUI
import SwiftUI

struct MirrorBar: Record {
  @Field var x: Int = 0
  @Field var y: Double = 0
  @Field var color: Color?
  @Field var value: Double?

  var bar: MirrorBarValue {
    MirrorBarValue(x: Double(x), y: y, color: color ?? .gray, value: value)
  }
}

struct MirrorTick: Record {
  @Field var x: Int = 0
  @Field var label: String = ""

  var value: MirrorTickValue {
    MirrorTickValue(x: x, label: label)
  }
}

// How long a bar stands for, given in milliseconds: its axis labels, as "15 s", and what VoiceOver reads.
enum MirrorTime {
  // Every surface writes numbers one way, as the shared format does: "0.015", "1.2K".
  private static let english = Locale(identifier: "en_US")

  static func label(_ value: Double) -> String { time(value).map { "\($0.value) \($0.unit)" } ?? "<1 ms" }

  static func spoken(_ value: Double) -> String { time(value).map { "\($0.value) \($0.spoken)" } ?? "under 1 millisecond" }

  // A time in the unit it reads best in, as the shared format's `durationOf`: each bound sits where rounding would reach the next unit. None under half a millisecond.
  private static func time(_ milliseconds: Double) -> (value: String, unit: String, spoken: String)? {
    if milliseconds > 0, milliseconds < 0.5 { return nil }
    let (value, unit, spoken): (Double, String, String) =
      switch milliseconds {
      case ..<999.5: (milliseconds.rounded(), "ms", "millisecond")
      case ..<9950: ((milliseconds / 100).rounded() / 10, "s", "second")
      case ..<59_500: ((milliseconds / 1000).rounded(), "s", "second")
      case ..<3_570_000: ((milliseconds / 60_000).rounded(), "min", "minute")
      default: ((milliseconds / 360_000).rounded() / 10, "h", "hour")
      }
    let text = value.formatted(.number.locale(english).precision(.fractionLength(0...1)))
    return (text, unit, value == 1 ? spoken : "\(spoken)s")
  }
}

final class MirrorChartProps: UIBaseViewProps {
  @Field var up: [MirrorBar] = []
  @Field var slots: Int = 60
  @Field var ticks: [MirrorTick] = []
  @Field var readouts: [String] = []
  @Field var span: String = ""
  @Field var label: String = ""
  // Below zero, none.
  @Field var marked: Int = -1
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
      slots: props.slots,
      ticks: props.ticks.map(\.value),
      readouts: props.readouts,
      span: props.span,
      label: props.label,
      marked: props.marked < 0 ? nil : props.marked,
      scrubbing: { slot in props.onScrub(["scrub": slot ?? -1]) }
    )
  }
}
