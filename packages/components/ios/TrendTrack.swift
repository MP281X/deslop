import Charts
import ExpoModulesCore
import ExpoUI
import SwiftUI

struct TrendPoint: Record {
  @Field var x: Double = 0
  @Field var y: Double = 0
}

final class TrendTrackProps: UIBaseViewProps {
  // Readings one slot apart, `y` a fraction of the track's height; a slot left out breaks the line.
  @Field var points: [TrendPoint] = []
  @Field var color: Color?
  // The highest reading, at most one, marked with a dot only once it is in a state worth its ink.
  @Field var peaks: [TrendPoint] = []
  @Field var peakColor: Color?
  // A track of moments, such as restarts, in slot units: a dot each on a hairline that runs from `from`, where the reading of them starts.
  @Field var moments = false
  @Field var events: [Double] = []
  @Field var eventColor: Color?
  @Field var from: Double = -0.5
  // Where the hairline ends: now, which may fall inside the newest slot.
  @Field var to: Double = .greatestFiniteMagnitude
  @Field var slots: Int = 60
}

private struct TrendRun: Identifiable {
  let id: Int
  let points: [(x: Double, y: Double)]
}

// A resource over the span as one line over a flat fill on its fixed 0–100 % scale, or the moments something happened as dots on a hairline. Every track with the same slots lines up with the others, so a spike reads straight down to the restart under it.
struct TrendTrackView: ExpoSwiftUI.View {
  @ObservedObject var props: TrendTrackProps

  init(props: TrendTrackProps) {
    self.props = props
  }

  // Unbroken runs of slots: a slot not read breaks the line and its fill.
  private var runs: [TrendRun] {
    var runs: [TrendRun] = []
    var current: [(x: Double, y: Double)] = []
    for point in props.points.sorted(by: { $0.x < $1.x }) {
      if let last = current.last, point.x - last.x > 1.5 {
        runs.append(TrendRun(id: runs.count, points: current))
        current = []
      }
      current.append((x: point.x, y: min(1, max(0, point.y))))
    }
    if !current.isEmpty { runs.append(TrendRun(id: runs.count, points: current)) }
    return runs
  }

  var body: some View {
    let ink = props.color ?? .secondary
    let end = Double(props.slots) - 0.5
    let moments = props.moments
    Chart {
      // A line stands on its baseline, which holds the track's place before anything is read.
      if !moments {
        RuleMark(y: .value("Base", 0))
          .foregroundStyle(.quaternary)
          .lineStyle(StrokeStyle(lineWidth: 1))
      }
      ForEach(runs) { run in
        ForEach(Array(run.points.enumerated()), id: \.offset) { _, point in
          AreaMark(x: .value("Slot", point.x), yStart: .value("Base", 0), yEnd: .value("Value", point.y), series: .value("Run", run.id))
            .foregroundStyle(ink.opacity(0.12))
            .interpolationMethod(.monotone)
          LineMark(x: .value("Slot", point.x), y: .value("Value", point.y), series: .value("Run", run.id))
            .foregroundStyle(ink)
            .lineStyle(StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round))
            .interpolationMethod(.monotone)
        }
        // A lone reading has no line to draw, so it stands as a point.
        if run.points.count == 1, let point = run.points.first {
          PointMark(x: .value("Slot", point.x), y: .value("Value", point.y))
            .foregroundStyle(ink)
            .symbolSize(10)
        }
      }
      if let peak = props.peaks.first, let tone = props.peakColor {
        PointMark(x: .value("Slot", peak.x), y: .value("Value", min(1, max(0, peak.y))))
          .foregroundStyle(tone)
          .symbolSize(30)
      }
      if moments {
        let stop = min(end, props.to)
        RuleMark(xStart: .value("From", max(-0.5, props.from)), xEnd: .value("Now", stop), y: .value("Track", 0.5))
          .foregroundStyle(.tertiary)
          .lineStyle(StrokeStyle(lineWidth: 1, lineCap: .round))
        ForEach(Array(props.events.enumerated()), id: \.offset) { _, at in
          PointMark(x: .value("Slot", min(stop, max(-0.5, at))), y: .value("Track", 0.5))
            .foregroundStyle(props.eventColor ?? ink)
            .symbolSize(44)
        }
      }
    }
    .chartXScale(domain: -0.5...end)
    .chartYScale(domain: 0...1)
    .chartXAxis(.hidden)
    .chartYAxis(.hidden)
    .chartLegend(.hidden)
    // The words beside the track say what it shows; its drawing coordinates are no data to read. Swift Charts keeps announcing its own elements through accessibilityHidden, so the chart stands in as nothing at all.
    .accessibilityRepresentation { Color.clear.accessibilityHidden(true) }
  }
}
