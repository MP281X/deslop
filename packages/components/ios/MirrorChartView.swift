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

// What a bar's value counts, which names its axis labels and what VoiceOver reads: things, as "20K", bytes, as "20 GB", or a time given in milliseconds, as "15 s".
enum MirrorUnit: String, Enumerable {
  case count
  case bytes
  case usd
  case percent
  case duration

  // Every surface writes numbers one way, as the shared format does: "0.015", "1.2K".
  private static let english = Locale(identifier: "en_US")

  func label(_ value: Double) -> String {
    switch self {
    case .usd: value.formatted(.number.locale(Self.english).precision(.fractionLength(value > 0 && value < 1 ? 3...6 : 0...2)))
    case .count: value.formatted(.number.locale(Self.english).notation(.compactName).precision(.significantDigits(1...2)))
    case .percent: value.formatted(.number.locale(Self.english).precision(.significantDigits(1...3))) + " %"
    case .bytes: Int64(value.rounded()).formatted(.byteCount(style: .decimal).locale(Self.english))
    case .duration: Self.time(value).map { "\($0.value) \($0.unit)" } ?? "<1 ms"
    }
  }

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

  func spoken(_ value: Double) -> String {
    switch self {
    case .usd: "\(label(value)) US dollars"
    case .count: value.formatted(.number.locale(Self.english))
    case .percent: label(value)
    case .bytes: Int64(value.rounded()).formatted(.byteCount(style: .decimal).locale(Self.english))
    case .duration: Self.time(value).map { "\($0.value) \($0.spoken)" } ?? "under 1 millisecond"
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
  @Field var history = false
  @Field var verticalGuide = true
  @Field var activity = false
  @Field var line = false
  @Field var unit: MirrorUnit = .count
  // Below zero, none.
  @Field var marked: Int = -1
  var onScrub = EventDispatcher()
}

struct MirrorChartView: ExpoSwiftUI.View {
  @ObservedObject var props: MirrorChartProps

  init(props: MirrorChartProps) {
    self.props = props
  }

  @ViewBuilder
  var body: some View {
    if props.activity {
      Canvas { context, size in
        let slot = size.width / CGFloat(max(props.slots, 1))
        let baseline = size.height * 0.7
        context.fill(Path(CGRect(x: 0, y: baseline, width: size.width, height: 0.5)), with: .color(.secondary.opacity(0.5)))
        for (bars, extent) in [(props.up, -baseline), (props.down, size.height - baseline)] {
          for bar in bars {
            let rect = CGRect(x: (CGFloat(bar.x) + 0.1) * slot, y: baseline, width: slot * 0.8, height: extent * CGFloat(bar.y))
            context.fill(Path(rect.standardized), with: .color(bar.color ?? .gray))
          }
        }
      }
    } else if props.history && !props.line {
      history
    } else {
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
        marked: props.marked < 0 ? nil : props.marked,
        scrubbing: { slot in props.onScrub(["scrub": slot ?? -1]) }
      )
      .background { if props.history { history } }
    }
  }

  // Static histories have no gesture, fitted axis or empty-state overlay. Even a quiet row keeps its guides.
  private var history: some View {
    let bars = props.line ? [] : props.up
    let vertical = props.verticalGuide
    let slots = props.slots
    return Canvas { context, size in
      let guide = Color.primary.opacity(0.18)
      var path = Path()
      path.move(to: CGPoint(x: 0, y: size.height / 2))
      path.addLine(to: CGPoint(x: size.width, y: size.height / 2))
      if vertical {
        path.move(to: CGPoint(x: size.width - 0.5, y: 0))
        path.addLine(to: CGPoint(x: size.width - 0.5, y: size.height))
      }
      context.stroke(path, with: .color(guide), style: StrokeStyle(lineWidth: 1, dash: [2, 3]))
      if vertical {
        context.fill(Path(CGRect(x: 0, y: size.height - 1, width: size.width, height: 1)), with: .color(.secondary.opacity(0.5)))
      }
      let slot = size.width / CGFloat(max(slots, 1))
      var previous = -1
      var top = size.height
      for bar in bars {
        if previous != bar.x { top = size.height }
        previous = bar.x
        let height = min(top, size.height * CGFloat(bar.y))
        top -= height
        let rect = CGRect(x: (CGFloat(bar.x) + 0.125) * slot, y: top, width: slot * 0.75, height: height)
        context.fill(Path(rect), with: .color(bar.color ?? .gray))
      }
    }
  }
}
