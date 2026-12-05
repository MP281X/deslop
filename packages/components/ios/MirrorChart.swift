import Charts
import SwiftUI

struct MirrorBarValue {
  let x: Double
  let y: Double
  let color: Color
  let opacity: Double
}

struct MirrorTickValue {
  let x: Int
  let label: String
}

// Two stacked bar charts back to back: the upper half stacks up from the centre line, the lower half stacks down, with `gap` between them. Bars are 0...1 of their half's height, one slot apart; a tap names the slot. A finger dragging across moves a rule and the readout of its slot, here and not in JavaScript, so the bars stay as they were; `whole` lets a chart of one half fill the height; `scrubs` leaves a tap to the row around the chart.
struct MirrorChart: View {
  let up: [MirrorBarValue]
  let down: [MirrorBarValue]
  let slots: Int
  let ticks: [MirrorTickValue]
  let readouts: [String]
  let restarts: [Int]
  let whole: Bool
  let scrubs: Bool
  let gap: Color
  let select: (Int) -> Void
  @State private var taps = 0
  @State private var scrub: Double?
  @State private var dragged = false

  private var slot: Int? {
    scrub.map { min(slots - 1, max(0, Int($0.rounded()))) }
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
          .foregroundStyle(bar.color.opacity(bar.opacity))
      }
      ForEach(Array(down.enumerated()), id: \.offset) { _, bar in
        BarMark(x: .value("Time", bar.x), y: .value("Down", -bar.y), width: .fixed(4), stacking: .standard)
          .foregroundStyle(bar.color.opacity(bar.opacity))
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
    .chartYAxis(.hidden)
    .chartLegend(.hidden)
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
          .simultaneousGesture(
            DragGesture(minimumDistance: scrubs ? 6 : 0)
              .onChanged { drag in
                if !dragged, abs(drag.translation.width) > 6, abs(drag.translation.width) > abs(drag.translation.height) {
                  dragged = true
                }
                if dragged { scrub = position(of: drag.location.x, proxy: proxy, geo: geo) }
              }
              .onEnded { drag in
                if !scrubs, !dragged, abs(drag.translation.width) < 6, abs(drag.translation.height) < 6, let at = position(of: drag.location.x, proxy: proxy, geo: geo) {
                  taps += 1
                  select(min(slots - 1, max(0, Int(at.rounded()))))
                }
                dragged = false
                scrub = nil
              }
          )
      }
    }
    .sensoryFeedback(.selection, trigger: taps)
    .sensoryFeedback(.selection, trigger: slot)
  }
}
