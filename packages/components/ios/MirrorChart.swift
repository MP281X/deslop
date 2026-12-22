import Charts
import SwiftUI
import UIKit

struct MirrorBarValue {
  let x: Double
  let y: Double
  let color: Color
  // What the bar counts, when known; the count scale is read from it.
  let value: Double?
}

// The count the full height of a half stands for, from any bar that knows its count.
private func scaleOf(_ bars: [MirrorBarValue]) -> Double? {
  bars.lazy.compactMap { bar in bar.value.flatMap { bar.y > 0 && bar.y <= 1 ? $0 / bar.y : nil } }.first
}

// A nice axis ceiling that holds the tallest slot and up to three round gridlines up to it, as heights 0...1.
private func axisOf(_ bars: [MirrorBarValue], whole: Bool) -> (scale: Double, marks: [(y: Double, count: Double)])? {
  guard let raw = scaleOf(bars) else { return nil }
  let peak = bars.reduce(into: [Int: Double]()) { totals, bar in
    totals[Int(bar.x), default: 0] += bar.value ?? (bar.y * raw)
  }.values.max() ?? 0
  guard peak > 0, peak.isFinite else { return nil }
  let rough = peak / 3
  let power = pow(10, floor(log10(rough)))
  let round = [1.0, 2, 2.5, 5, 10].map { $0 * power }.first { $0 >= rough } ?? 10 * power
  // Whole things counted step by whole numbers.
  let step = whole ? max(1, round.rounded(.up)) : round
  let count = max(1, Int(ceil(peak / step)))
  let top = Double(count) * step
  let marks = (1...count).map { (y: Double($0) / Double(count), count: Double($0) * step) }
  return (scale: top, marks: marks)
}

struct MirrorTickValue {
  let x: Int
  let label: String
}

// Two stacked bar charts back to back: the upper half stacks up from the centre line, the lower half stacks down. Bars are 0...1 of their half's height, one slot apart. A finger dragging across moves a rule and the readout of its slot, and names each slot it reaches and its lift, so figures beside the chart follow it; the chart fills the height, one series growing up from zero and two mirrored about it; a new `span`, such as another range, starts with no slot marked.
struct MirrorChart: View {
  let up: [MirrorBarValue]
  let down: [MirrorBarValue]
  let slots: Int
  let ticks: [MirrorTickValue]
  let readouts: [String]
  let span: String
  // What VoiceOver names the chart; swiping up or down moves the slot as a finger would, and reads its readout.
  let label: String
  let unit: MirrorUnit
  let line: Bool
  // The slot that stays lit while no finger reads another, such as the one whose run is shown.
  var marked: Int?
  // The slot under the finger, nil when it lifts.
  let scrubbing: (Int?) -> Void
  @Environment(\.detailColumn) private var detailColumn
  @Environment(\.paneBeside) private var beside
  @State private var scrub: Double?

  private var slot: Int? {
    scrub.map { min(slots - 1, max(0, Int($0.rounded()))) }
  }

  // The slot in the light: the one under the finger, else the marked one.
  private var lit: Int? { slot ?? marked }

  private var counted: Bool {
    (up + down).allSatisfy { $0.value.map { $0 == $0.rounded() } ?? true }
  }

  private var upAxis: (scale: Double, marks: [(y: Double, count: Double)])? {
    axisOf(up, whole: counted)
  }

  private var downAxis: (scale: Double, marks: [(y: Double, count: Double)])? {
    axisOf(down, whole: counted)
  }

  private func plotY(_ bar: MirrorBarValue, raw: Double?, axis: (scale: Double, marks: [(y: Double, count: Double)])?) -> Double {
    guard let axis, axis.scale > 0 else { return bar.y }
    if let value = bar.value { return value / axis.scale }
    if let raw { return (bar.y * raw) / axis.scale }
    return bar.y
  }

  @ScaledMetric(relativeTo: .caption2) private var labelSpacing: CGFloat = 17

  private func marks(height: CGFloat) -> [(y: Double, label: String)] {
    if line && ticks.isEmpty { return [] }
    let upMarks = upAxis?.marks ?? []
    let downMarks = downAxis?.marks ?? []
    let label = unit.label
    // Keep the outer values when two axes share a short plot.
    let half = height / (up.isEmpty || down.isEmpty ? 1 : 2)
    func spaced(_ values: [(y: Double, count: Double)]) -> [(y: Double, count: Double)] {
      guard half < labelSpacing * CGFloat(values.count) else { return values }
      return Array(values.suffix(1))
    }
    return spaced(upMarks).map { (y: $0.y, label: label($0.count)) }
      + spaced(downMarks).map { (y: -$0.y, label: label($0.count)) }
  }

  private var isEmpty: Bool {
    line ? up.isEmpty : !(up + down).contains { $0.y > 0 }
  }

  // While a finger scrubs or a slot is marked, the bars of every other slot fade, so that one stands out.
  private func shade(_ bar: MirrorBarValue) -> Double {
    guard let lit, Int(bar.x) != lit else { return 1 }
    return 0.3
  }

  // The chart grows up from zero, or mirrors about it once both halves carry bars.
  private var domain: ClosedRange<Double> {
    if up.isEmpty { return -1...0 }
    if down.isEmpty { return 0...1 }
    return -1...1
  }

  private func position(of x: CGFloat, proxy: ChartProxy, geo: GeometryProxy) -> Double? {
    guard let plot = proxy.plotFrame else { return nil }
    return proxy.value(atX: x - geo[plot].origin.x)
  }

  var body: some View {
    let upRaw = scaleOf(up)
    let downRaw = scaleOf(down)
    let upFit = upAxis
    let downFit = downAxis
    GeometryReader { bounds in
      let marks = marks(height: bounds.size.height - (ticks.isEmpty ? 0 : labelSpacing))
      // Adapt bar width to the slot density instead of relying on Swift Charts' sparse-data ratio.
      let barWidth = max(2, min(14, (max(bounds.size.width - 36, 40) / CGFloat(max(slots, 1))) * 0.62))
      Chart {
        ForEach(Array(up.enumerated()), id: \.offset) { index, bar in
          let y = plotY(bar, raw: upRaw, axis: upFit)
          if line {
            // Each missing slot starts a new series, leaving a gap in the line.
            AreaMark(x: .value("Time", bar.x), yStart: .value("Base", 0), yEnd: .value("Up", y), series: .value("Run", Int(bar.x) - index))
              .foregroundStyle(bar.color.opacity(0.12))
            LineMark(x: .value("Time", bar.x), y: .value("Up", y), series: .value("Run", Int(bar.x) - index))
              .foregroundStyle(bar.color)
              .lineStyle(StrokeStyle(lineWidth: 1.5, lineJoin: .round))
            if (index == 0 || up[index - 1].x < bar.x - 1) && (index + 1 == up.count || up[index + 1].x > bar.x + 1) {
              PointMark(x: .value("Time", bar.x), y: .value("Up", y))
                .foregroundStyle(bar.color)
                .symbolSize(12)
            }
          } else {
            BarMark(x: .value("Time", bar.x), y: .value("Up", y), width: .fixed(barWidth), stacking: .standard)
              .foregroundStyle(bar.color.opacity(shade(bar)))
              .cornerRadius(2)
          }
        }
        ForEach(Array(down.enumerated()), id: \.offset) { _, bar in
          BarMark(x: .value("Time", bar.x), y: .value("Down", -plotY(bar, raw: downRaw, axis: downFit)), width: .fixed(barWidth), stacking: .standard)
            .foregroundStyle(bar.color.opacity(shade(bar)))
            .cornerRadius(2)
        }
        if !up.isEmpty && !down.isEmpty {
          RuleMark(y: .value("Zero", 0)).foregroundStyle(.quaternary).lineStyle(StrokeStyle(lineWidth: 1))
        }
        if let slot {
          RuleMark(x: .value("Selected", Double(slot)))
            .foregroundStyle(.secondary)
            .lineStyle(StrokeStyle(lineWidth: 1))
            .annotation(position: .top, spacing: 2, overflowResolution: .init(x: .fit(to: .chart), y: .fit(to: .chart))) {
              if readouts.indices.contains(slot), !readouts[slot].isEmpty {
                ScrubReadout(text: readouts[slot])
              }
            }
        }
      }
      .chartYScale(domain: domain)
      .chartXScale(domain: -0.5...(Double(slots) - 0.5))
      .chartYAxis {
        AxisMarks(position: .trailing, values: marks.map(\.y)) { value in
          let y = value.as(Double.self) ?? 0
          AxisGridLine().foregroundStyle(.quaternary)
          AxisValueLabel {
            Text(marks.first { abs($0.y - y) < 0.0001 }?.label ?? "").foregroundStyle(Color.secondary)
          }
          .font(.caption2)
        }
      }
      .chartLegend(.hidden)
      .overlay {
        if isEmpty {
          Text("Nothing in this range").font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
        }
      }
      .chartXAxis {
        AxisMarks(values: ticks.map(\.x)) { value in
          let i = value.as(Int.self) ?? 0
          AxisValueLabel(centered: false, anchor: i == ticks.first?.x ? .topLeading : i == ticks.last?.x ? .topTrailing : .top) {
            Text(ticks.first { $0.x == i }?.label ?? "").foregroundStyle(Color.secondary)
          }
          .font(.caption2)
          .foregroundStyle(.secondary)
        }
      }
      .chartOverlay { proxy in
        if !readouts.isEmpty {
          GeometryReader { geo in
            Rectangle().fill(.clear).contentShape(Rectangle())
              // A tap is a finger down on its slot and up again.
              .onTapGesture { at in
                guard let x = position(of: at.x, proxy: proxy, geo: geo), slots > 0 else { return }
                scrubbing(min(slots - 1, max(0, Int(x.rounded()))))
                scrubbing(nil)
              }
              .gesture(
                AcrossPan(
                  moved: { x in scrub = position(of: x, proxy: proxy, geo: geo) },
                  ended: { scrub = nil }
                )
              )
          }
        }
      }
      // Swift Charts would otherwise announce the normalized drawing coordinates as data.
      .accessibilityHidden(true)
      .sensoryFeedback(.selection, trigger: slot)
      .onChange(of: slot) { _, slot in
        // Scrubbing beside the list chooses this detail even before a row was tapped.
        if beside, slot != nil, detailColumn?.wrappedValue != .detail {
          detailColumn?.wrappedValue = .detail
        }
        scrubbing(slot)
      }
      .onChange(of: span) {
        scrub = nil
      }
    }
    // One VoiceOver element: its name, the slot's readout or the span it covers, and the slots one swipe at a time.
    .accessibilityRepresentation {
      Text(label.isEmpty ? "Chart" : label)
        .accessibilityValue(spoken)
        .accessibilityAdjustableAction { direction in
          guard slots > 0, !readouts.isEmpty else { return }
          switch direction {
          case .increment: scrub = Double(min(slots - 1, (lit ?? -1) + 1))
          case .decrement: scrub = Double(max(0, (lit ?? slots) - 1))
          @unknown default: break
          }
        }
        // Activated on a slot, it is let go there as a finger would.
        .accessibilityAction { scrub = nil }
        // A marked slot stays in the light once let go, so there is no total to show.
        .accessibilityActions {
          if marked == nil { Button("Show total") { scrub = nil } }
        }
    }
  }

  // The slot's readout while one is read or marked; else the first and last readouts, or that the span is empty.
  private var spoken: String {
    if isEmpty { return "Nothing in this range" }
    if readouts.isEmpty { return "Updating" }
    if let slot = lit, readouts.indices.contains(slot) {
      let values = [up, down].compactMap { bars -> String? in
        guard bars.contains(where: { $0.value != nil }) else { return nil }
        let values = bars.filter { Int($0.x) == slot }.compactMap(\.value)
        if line && values.isEmpty { return "No reading" }
        let total = values.reduce(0, +)
        return unit.spoken(total)
      }
      return ([readouts[slot]] + values).joined(separator: ", ")
    }
    guard let first = readouts.first(where: { !$0.isEmpty }), let last = readouts.last(where: { !$0.isEmpty }) else { return "" }
    return first == last ? first : "\(first) to \(last)"
  }
}

// A floating Liquid Glass readout capsule over the scrubbed slot on iOS 26, falling back to regularMaterial earlier.
private struct ScrubReadout: View {
  let text: String

  var body: some View {
    let label = Text(text)
      .font(.caption2.monospacedDigit())
      .padding(.horizontal, 8)
      .padding(.vertical, 3)
    if #available(iOS 26.0, *) {
#if compiler(>=6.2)
      label.glassEffect(.regular, in: .capsule)
#else
      label.background(.regularMaterial, in: Capsule())
#endif
    } else {
      label.background(.regularMaterial, in: Capsule())
    }
  }
}

// A pan that starts only when the finger first moves across, so one that starts up or down is the list's scroll around the chart. SwiftUI's own drag inside a list holds the scroll whichever way it moves.
private struct AcrossPan: UIGestureRecognizerRepresentable {
  let moved: (CGFloat) -> Void
  let ended: () -> Void

  func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator {
    Coordinator()
  }

  func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
    let pan = UIPanGestureRecognizer()
    pan.delegate = context.coordinator
    return pan
  }

  func handleUIGestureRecognizerAction(_ recognizer: UIPanGestureRecognizer, context: Context) {
    switch recognizer.state {
    case .began, .changed: moved(context.converter.localLocation.x)
    default: ended()
    }
  }

  final class Coordinator: NSObject, UIGestureRecognizerDelegate {
    func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
      guard let pan = recognizer as? UIPanGestureRecognizer else { return true }
      let velocity = pan.velocity(in: pan.view)
      return abs(velocity.x) > abs(velocity.y)
    }
  }
}
