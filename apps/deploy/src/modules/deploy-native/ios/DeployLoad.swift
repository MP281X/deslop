import Charts
internal import ExpoModulesCore
internal import ExpoUI
import SwiftUI

final class DeployLoad: Module {
  func definition() -> ModuleDefinition {
    ExpoUIView(LoadChartView.self)
  }
}

struct LoadPoint: Record {
  // Slots from the span's start.
  @Field var x: Double = 0
  // A share of the chart's scale, from 0 to 1.
  @Field var y: Double = 0
}

struct LoadTick: Record {
  @Field var x: Double = 0
  @Field var label = ""
}

final class LoadChartProps: UIBaseViewProps {
  @Field var title = ""
  // The use the chart is about.
  @Field var points: [LoadPoint] = []
  // The whole machine's, which stands behind an app's CPU.
  @Field var machine: [LoadPoint] = []
  // The scale's floor, middle and top.
  @Field var grid: [String] = []
  @Field var peak = ""
  // The leading reading of each slot and its time, as a finger across the chart reads them.
  @Field var figures: [String] = []
  @Field var times: [String] = []
  @Field var restarts: [Double] = []
  @Field var ticks: [LoadTick] = []
  @Field var slots = 60
  @Field var height = 128.0
  @Field var color: Color?
  @Field var restartColor: Color?
  // Why there is nothing to draw.
  @Field var note = ""
  @Field var spoken = ""
}

// The slot under the finger, one for every chart of the page, so a spike of CPU reads straight down to the memory of the same moment.
@MainActor @Observable
private final class Finger {
  static let shared = Finger()
  var slot: Double?
}

// One measure over the span on its scale: the machine in the text colour, or an app's CPU in its ink over the whole machine in grey, with a mark where it restarted.
struct LoadChartView: ExpoSwiftUI.View {
  @ObservedObject var props: LoadChartProps
  @State private var finger = Finger.shared
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  init(props: LoadChartProps) {
    self.props = props
  }

  // A slot is drawn at its middle, so the span ends half a slot after the last.
  private var end: Double { Double(max(props.slots, 1)) - 0.5 }

  private var slot: Int? {
    guard let at = finger.slot, !props.figures.isEmpty else { return nil }
    return min(max(Int(at.rounded()), 0), props.figures.count - 1)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      header
      chart.frame(height: props.height)
    }
    .padding(.vertical, 6)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(props.title)
    .accessibilityValue(spoken)
    .accessibilityAdjustableAction { direction in
      guard !props.figures.isEmpty else { return }
      let last = props.figures.count - 1
      switch direction {
      case .increment: finger.slot = Double(min((slot ?? -1) + 1, last))
      case .decrement: finger.slot = Double(max((slot ?? last + 1) - 1, 0))
      @unknown default: break
      }
    }
    .accessibilityAction(named: "Show peak") { finger.slot = nil }
  }

  private var spoken: String {
    guard let slot else { return props.note.isEmpty ? props.spoken : props.note }
    return "\(time(slot)), \(props.figures[slot])"
  }

  private func time(_ slot: Int) -> String { props.times.indices.contains(slot) ? props.times[slot] : "" }

  private var header: some View {
    HStack(alignment: .firstTextBaseline) {
      Text(props.title).font(.headline)
      Spacer()
      if let slot {
        Text("\(Text(time(slot)).font(.subheadline).foregroundStyle(.secondary))  \(Text(props.figures[slot]).font(.headline))")
      } else if !props.note.isEmpty {
        Text(props.note).font(.subheadline).foregroundStyle(.secondary)
      } else if !props.peak.isEmpty {
        Text("\(Text("peak").font(.subheadline).foregroundStyle(.secondary)) \(Text(props.peak).font(.headline))")
      }
    }
    .monospacedDigit()
    .lineLimit(1)
  }

  private var chart: some View {
    let ink = props.color ?? .primary
    return Chart {
      ForEach(LoadRun.runs(props.machine, "machine")) { run in
        ForEach(run.points) { point in
          AreaMark(x: .value("Time", point.x), y: .value("Machine", point.y), series: .value("Run", run.id), stacking: .unstacked)
            .foregroundStyle(.gray.opacity(0.2))
        }
      }
      ForEach(LoadRun.runs(props.points, "lead")) { run in
        ForEach(run.points) { point in
          AreaMark(x: .value("Time", point.x), y: .value("Use", point.y), series: .value("Run", run.id), stacking: .unstacked)
            .foregroundStyle(props.color?.opacity(0.25) ?? .gray.opacity(0.24))
          LineMark(x: .value("Time", point.x), y: .value("Use", point.y), series: .value("Run", "\(run.id) line"))
            .foregroundStyle(ink)
            .lineStyle(StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
        }
        // A lone reading has no line to draw.
        if run.points.count == 1, let point = run.points.first {
          PointMark(x: .value("Time", point.x), y: .value("Use", point.y)).foregroundStyle(ink).symbolSize(16)
        }
      }
      ForEach(Array(props.restarts.enumerated()), id: \.offset) { _, at in
        PointMark(x: .value("Time", at), y: .value("Restart", 0.03))
          .symbol {
            Image(systemName: "arrow.clockwise.circle.fill")
              .symbolRenderingMode(.palette)
              .foregroundStyle(.background, props.restartColor ?? Color.secondary)
              .font(.system(size: 15))
          }
      }
      if let slot {
        RuleMark(x: .value("Time", Double(slot))).foregroundStyle(Color.secondary).lineStyle(StrokeStyle(lineWidth: 1))
        if let point = props.points.first(where: { Int($0.x) == slot }) {
          PointMark(x: .value("Time", point.x), y: .value("Use", point.y)).foregroundStyle(ink).symbolSize(80)
        }
      }
    }
    .chartXSelection(value: $finger.slot)
    .chartXScale(domain: -0.5...end)
    .chartYScale(domain: 0...1)
    .chartLegend(.hidden)
    .chartXAxis {
      AxisMarks(values: props.ticks.map(\.x) + [end]) { value in
        AxisGridLine(stroke: StrokeStyle(lineWidth: 0.5, dash: [2, 2]))
        if props.ticks.indices.contains(value.index) {
          AxisValueLabel(anchor: .topLeading) { Text(props.ticks[value.index].label).monospacedDigit() }
        }
      }
    }
    .chartYAxis {
      AxisMarks(position: .trailing, values: [0, 0.5, 1]) { value in
        AxisGridLine()
        if props.grid.indices.contains(value.index) {
          AxisValueLabel { Text(props.grid[value.index]) }
        }
      }
    }
    .sensoryFeedback(.selection, trigger: slot)
    .animation(reduceMotion ? nil : .snappy, value: props.title + props.spoken)
  }
}

// Readings one slot after the other; a slot not read breaks the line.
private struct LoadRun: Identifiable {
  struct Point: Identifiable {
    let x: Double
    let y: Double
    var id: Double { x }
  }

  let id: String
  var points: [Point]

  static func runs(_ readings: [LoadPoint], _ name: String) -> [LoadRun] {
    var runs: [LoadRun] = []
    for reading in readings {
      let point = Point(x: reading.x, y: min(max(reading.y, 0), 1))
      if let last = runs.last?.points.last, point.x - last.x <= 1.5 {
        runs[runs.count - 1].points.append(point)
      } else {
        runs.append(LoadRun(id: "\(name) \(runs.count)", points: [point]))
      }
    }
    return runs
  }
}
