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

// What a bar's value counts, which names its axis labels and what VoiceOver reads: things, as "20K", or bytes, as "20 GB".
enum MirrorUnit: String, Enumerable {
  case count
  case bytes
  case usd
  case percent

  // Every surface writes numbers one way, as the shared format does: "0.015", "1.2K".
  private static let english = Locale(identifier: "en_US")

  func label(_ value: Double) -> String {
    switch self {
    case .usd: value.formatted(.number.locale(Self.english).precision(.fractionLength(value > 0 && value < 1 ? 3...6 : 0...2)))
    case .count: value.formatted(.number.locale(Self.english).notation(.compactName).precision(.significantDigits(1...2)))
    case .percent: value.formatted(.number.locale(Self.english).precision(.fractionLength(0...1))) + " %"
    case .bytes: Int64(value.rounded()).formatted(.byteCount(style: .decimal).locale(Self.english))
    }
  }

  func spoken(_ value: Double) -> String {
    switch self {
    case .usd: "\(label(value)) US dollars"
    case .count: value.formatted(.number.locale(Self.english))
    case .percent: value.formatted(.number.locale(Self.english).precision(.fractionLength(0...1))) + " %"
    case .bytes: Int64(value.rounded()).formatted(.byteCount(style: .decimal).locale(Self.english))
    }
  }
}

final class MirrorChartProps: UIBaseViewProps {
  @Field var up: [MirrorBar] = []
  @Field var down: [MirrorBar] = []
  @Field var slots: Int = 60
  @Field var ticks: [MirrorTick] = []
  @Field var readouts: [String] = []
  @Field var span: String = ""
  @Field var label: String = ""
  @Field var line = false
  @Field var unit: MirrorUnit = .count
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
      span: props.span,
      label: props.label,
      unit: props.unit,
      line: props.line,
      scrubbing: { slot in props.onScrub(["scrub": slot ?? -1]) }
    )
  }
}
