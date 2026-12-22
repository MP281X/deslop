import Charts
import SwiftUI
import UIKit

struct MirrorBarValue {
  let x: Double
  let y: Double
  let color: Color
  // How long the bar stands for in milliseconds, when known; the axis is read from it.
  let value: Double?
}

// What the full height stands for, from any bar that knows its value.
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

// Stacked bars growing up from the ground, each 0...1 of the height, one slot apart. A finger dragging across moves a rule and the readout of its slot, and names each slot it reaches and its lift, so figures beside the chart follow it; the chart fills the height; a new `span`, such as another range, starts with no slot marked.
struct MirrorChart: View {
  let up: [MirrorBarValue]
  let slots: Int
  let ticks: [MirrorTickValue]
  let readouts: [String]
  let span: String
  // What VoiceOver names the chart; swiping up or down moves the slot as a finger would, and reads its readout.
  let label: String
  // The slot that stays lit while no finger reads another, such as the one whose run is shown.
  var marked: Int?
  // The slot under the finger, nil when it lifts.
  let scrubbing: (Int?) -> Void
  @State private var scrub: Double?

  private var slot: Int? {
    scrub.map { min(slots - 1, max(0, Int($0.rounded()))) }
  }

  // The slot in the light: the one under the finger, else the marked one.
  private var lit: Int? { slot ?? marked }

  private var counted: Bool {
    up.allSatisfy { $0.value.map { $0 == $0.rounded() } ?? true }
  }

  private var upAxis: (scale: Double, marks: [(y: Double, count: Double)])? {
    axisOf(up, whole: counted)
  }

  private func plotY(_ bar: MirrorBarValue, raw: Double?, axis: (scale: Double, marks: [(y: Double, count: Double)])?) -> Double {
    guard let axis, axis.scale > 0 else { return bar.y }
    if let value = bar.value { return value / axis.scale }
    if let raw { return (bar.y * raw) / axis.scale }
    return bar.y
  }

  @ScaledMetric(relativeTo: .caption2) private var labelSpacing: CGFloat = 17

  private func marks(height: CGFloat) -> [(y: Double, label: String)] {
    let marks = upAxis?.marks ?? []
    // A short plot keeps its outer value alone.
    return (height < labelSpacing * CGFloat(marks.count) ? marks.suffix(1) : marks[...]).map { (y: $0.y, label: MirrorTime.label($0.count)) }
  }

  private var isEmpty: Bool { !up.contains { $0.y > 0 } }

  // While a finger scrubs or a slot is marked, the bars of every other slot fade, so that one stands out.
  private func shade(_ bar: MirrorBarValue) -> Double {
    guard let lit, Int(bar.x) != lit else { return 1 }
    return 0.3
  }

  private func position(of x: CGFloat, proxy: ChartProxy, geo: GeometryProxy) -> Double? {
    guard let plot = proxy.plotFrame else { return nil }
    return proxy.value(atX: x - geo[plot].origin.x)
  }

  var body: some View {
    let upRaw = scaleOf(up)
    let upFit = upAxis
    GeometryReader { bounds in
      let marks = marks(height: bounds.size.height - (ticks.isEmpty ? 0 : labelSpacing))
      // Adapt bar width to the slot density instead of relying on Swift Charts' sparse-data ratio.
      let barWidth = max(2, min(14, (max(bounds.size.width - 36, 40) / CGFloat(max(slots, 1))) * 0.62))
      Chart {
        ForEach(Array(up.enumerated()), id: \.offset) { _, bar in
          BarMark(x: .value("Time", bar.x), y: .value("Up", plotY(bar, raw: upRaw, axis: upFit)), width: .fixed(barWidth), stacking: .standard)
            .foregroundStyle(bar.color.opacity(shade(bar)))
            .cornerRadius(2)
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
      .chartYScale(domain: 0...1)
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
      guard up.contains(where: { $0.value != nil }) else { return readouts[slot] }
      return "\(readouts[slot]), \(MirrorTime.spoken(up.filter { Int($0.x) == slot }.compactMap(\.value).reduce(0, +)))"
    }
    guard let first = readouts.first(where: { !$0.isEmpty }), let last = readouts.last(where: { !$0.isEmpty }) else { return "" }
    return first == last ? first : "\(first) to \(last)"
  }
}

// A floating Liquid Glass readout capsule over the scrubbed slot.
private struct ScrubReadout: View {
  let text: String

  var body: some View {
    Text(text)
      .font(.caption2.monospacedDigit())
      .padding(.horizontal, 8)
      .padding(.vertical, 3)
      .glassEffect(.regular, in: .capsule)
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
