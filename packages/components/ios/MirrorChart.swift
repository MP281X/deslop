import Charts
import SwiftUI

struct MirrorBarValue {
  let x: Int
  let y: Double
  let color: Color
  let opacity: Double
}

struct MirrorTickValue {
  let x: Int
  let label: String
}

// Two stacked bar charts back to back: the upper half stacks up from the centre line, the lower half stacks down, with `gap` between them. Bars are 0...1 of their half's height, one slot apart; a tap names the slot.
struct MirrorChart: View {
  let up: [MirrorBarValue]
  let down: [MirrorBarValue]
  let slots: Int
  let ticks: [MirrorTickValue]
  let gap: Color
  let select: (Int) -> Void
  @State private var taps = 0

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
      RuleMark(y: .value("Centre", 0)).foregroundStyle(gap).lineStyle(StrokeStyle(lineWidth: 3))
    }
    .chartYScale(domain: -1...1)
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
          .onTapGesture { point in
            guard let plot = proxy.plotFrame else { return }
            let x = point.x - geo[plot].origin.x
            if let i: Double = proxy.value(atX: x) {
              taps += 1
              select(min(slots - 1, max(0, Int(i.rounded()))))
            }
          }
      }
    }
    .sensoryFeedback(.selection, trigger: taps)
  }
}
