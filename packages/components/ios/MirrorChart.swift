import Charts
import SwiftUI
import UIKit

struct MirrorBarValue {
  let x: Double
  let y: Double
  let color: Color
  let opacity: Double
  // What the bar counts, when known; the count scale is read from it.
  let value: Double?
}

// Up to three round counts under `scale`, the count the full height stands for, as heights 0...1.
private func scaleMarks(_ scale: Double, whole: Bool) -> [(y: Double, count: Double)] {
  guard scale > 0, scale.isFinite else { return [] }
  let rough = scale / 3
  let power = pow(10, floor(log10(rough)))
  let round = [1.0, 2, 2.5, 5, 10].map { $0 * power }.first { $0 >= rough } ?? 10 * power
  // Whole things counted step by whole numbers.
  let step = whole ? max(1, round.rounded(.up)) : round
  return stride(from: step, through: scale, by: step).map { (y: $0 / scale, count: $0) }
}

// The count the full height of a half stands for, from any bar that knows its count and was not cut off at the top.
private func scaleOf(_ bars: [MirrorBarValue]) -> Double? {
  bars.lazy.compactMap { bar in bar.value.flatMap { bar.y > 0 && bar.y < 1 ? $0 / bar.y : nil } }.first
}

struct MirrorTickValue {
  let x: Int
  let label: String
}

// Two stacked bar charts back to back: the upper half stacks up from the centre line, the lower half stacks down, with `gap` between them. Bars are 0...1 of their half's height, one slot apart; a tap names the slot. A finger dragging across moves a rule and the readout of its slot, and names each slot it reaches and its lift, so figures beside the chart follow it; `whole` lets a chart of one half fill the height; `scrubs` leaves a tap to the row around the chart; a new `span`, such as another range, starts with no slot marked and names slot -1.
struct MirrorChart: View {
  let up: [MirrorBarValue]
  let down: [MirrorBarValue]
  let slots: Int
  let ticks: [MirrorTickValue]
  let readouts: [String]
  let restarts: [Int]
  let whole: Bool
  let scrubs: Bool
  let span: String
  // What the chart says when no bar has a height.
  let empty: String
  let gap: Color
  let select: (Int) -> Void
  // The slot under the finger, nil when it lifts.
  let scrubbing: (Int?) -> Void
  @State private var taps = 0
  @State private var scrub: Double?

  // The slot a tap chose, which the figures beside the chart read until a second tap on it; the app's board keeps the same choice.
  @State private var chosen: Int?

  private var scrubbed: Int? {
    scrub.map { min(slots - 1, max(0, Int($0.rounded()))) }
  }

  // The slot the finger is on, else the one tapped.
  private var slot: Int? {
    scrubbed ?? chosen
  }

  private var marks: [(y: Double, label: String)] {
    let counted = (up + down).allSatisfy { $0.value.map { $0 == $0.rounded() } ?? true }
    let up = scaleOf(up).map { scaleMarks($0, whole: counted) } ?? []
    let down = scaleOf(down).map { scaleMarks($0, whole: counted) } ?? []
    let label = { (count: Double) in count.formatted(.number.notation(.compactName).precision(.significantDigits(1...2))) }
    return up.map { (y: $0.y, label: label($0.count)) }
      + down.map { (y: -$0.y, label: label($0.count)) }
  }

  private var isEmpty: Bool {
    !(up + down).contains { $0.y > 0 }
  }

  // While a finger scrubs, the bars of every other slot fade, so the one it reads stands out.
  private func shade(_ bar: MirrorBarValue) -> Double {
    guard let slot, Int(bar.x) != slot else { return bar.opacity }
    return bar.opacity * 0.3
  }

  private var domain: ClosedRange<Double> {
    guard whole else { return -1...1 }
    return down.isEmpty ? 0...1 : -1...0
  }

  private func position(of x: CGFloat, proxy: ChartProxy, geo: GeometryProxy) -> Double? {
    guard let plot = proxy.plotFrame else { return nil }
    return proxy.value(atX: x - geo[plot].origin.x)
  }

  var body: some View {
    Chart {
      ForEach(Array(up.enumerated()), id: \.offset) { _, bar in
        BarMark(x: .value("Time", bar.x), y: .value("Up", bar.y), width: .fixed(4), stacking: .standard)
          .foregroundStyle(bar.color.opacity(shade(bar)))
      }
      ForEach(Array(down.enumerated()), id: \.offset) { _, bar in
        BarMark(x: .value("Time", bar.x), y: .value("Down", -bar.y), width: .fixed(4), stacking: .standard)
          .foregroundStyle(bar.color.opacity(shade(bar)))
      }
      if !whole {
        RuleMark(y: .value("Centre", 0)).foregroundStyle(gap).lineStyle(StrokeStyle(lineWidth: 3))
      }
      ForEach(restarts, id: \.self) { restart in
        RuleMark(x: .value("Restart", Double(restart))).foregroundStyle(.red).lineStyle(StrokeStyle(lineWidth: 1))
      }
      if let slot {
        RuleMark(x: .value("Selected", Double(slot)))
          .foregroundStyle(.secondary)
          .lineStyle(StrokeStyle(lineWidth: 1))
          .annotation(position: .top, spacing: 2, overflowResolution: .init(x: .fit(to: .chart), y: .fit(to: .chart))) {
            if readouts.indices.contains(slot), !readouts[slot].isEmpty {
              Text(readouts[slot])
                .font(.caption2.monospacedDigit())
                .padding(.horizontal, 6)
                .padding(.vertical, 2)
                .background(.regularMaterial, in: Capsule())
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
        Text(empty).font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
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
      GeometryReader { geo in
        Rectangle().fill(.clear).contentShape(Rectangle())
          .gesture(
            AcrossPan(
              moved: { x in scrub = position(of: x, proxy: proxy, geo: geo) },
              ended: { scrub = nil }
            )
          )
          .simultaneousGesture(
            SpatialTapGesture().onEnded { tap in
              guard let at = position(of: tap.location.x, proxy: proxy, geo: geo) else { return }
              taps += 1
              let tapped = min(slots - 1, max(0, Int(at.rounded())))
              chosen = chosen == tapped ? nil : tapped
              select(tapped)
            },
            including: scrubs ? .none : .all
          )
      }
    }
    .sensoryFeedback(.selection, trigger: taps)
    .sensoryFeedback(.selection, trigger: scrubbed)
    .onChange(of: scrubbed) { _, slot in scrubbing(slot) }
    .onChange(of: span) {
      // The board beside the chart forgets the tapped slot with it.
      if chosen != nil { select(-1) }
      chosen = nil
      scrub = nil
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
