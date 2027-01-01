import Foundation
import MetricKit
import os

// What this app cost the battery, as iOS counts it itself and says about once a day. Each report is kept in a file until Scope has it.
enum Battery {
  static let queue = DispatchQueue(label: "deslop.battery", qos: .utility)
  private static let folder = URL.documentsDirectory.appending(path: "battery", directoryHint: .isDirectory)

  // Two that listen would each get a part of the reports, so one does for as long as the app runs. A Simulator's are no phone's.
  static func watch() {
    #if !targetEnvironment(simulator)
      Task.detached(priority: .utility) {
        let manager = MetricManager()
        for await report in manager.metricReports { queue.async { keep(report) } }
      }
    #endif
  }

  // In milliseconds, and only what iOS counted.
  private struct Report: Encodable {
    let start: Double
    let end: Double
    var processor: Double?
    var graphics: Double?
    var background: Double?
  }

  private static func keep(_ report: MetricReport) {
    let span = report.timeRange
    var kept = Report(start: span.start.timeIntervalSince1970 * 1000, end: span.end.timeIntervalSince1970 * 1000)
    // Without states to tell apart there is one entry, the whole day.
    for result in report.intervalEntries.flatMap(\.values) {
      switch result {
      case let .cpuTime(metric): kept.processor = milliseconds(metric.value)
      case let .gpuTime(metric): kept.graphics = milliseconds(metric.value)
      case let .totalBackgroundTime(metric): kept.background = milliseconds(metric.value)
      default: break
      }
    }
    do {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      try folder.leaveOutOfBackup()
      // Nothing in it is private, and iOS may hand it over before the first unlock. Each has a file of its own, so one that comes while others are sent is never dropped with them, and Scope counts a day told twice once.
      try JSONEncoder().encode(kept).write(
        to: folder.appending(path: UUID().uuidString), options: [.atomic, .noFileProtection])
    } catch {
      Logger(subsystem: "Deslop", category: "battery").error("A battery report could not be kept: \(error)")
    }
  }

  private static func milliseconds(_ time: Measurement<UnitDuration>) -> Double { time.converted(to: .milliseconds).value }

  // Each report by its name.
  static func read() throws -> [String: String] {
    guard FileManager.default.fileExists(atPath: folder.path) else { return [:] }
    let files = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
    return try Dictionary(uniqueKeysWithValues: files.map { ($0.lastPathComponent, try String(contentsOf: $0, encoding: .utf8)) })
  }

  static func drop(_ names: [String]) throws {
    for name in names { try FileManager.default.removeItem(at: folder.appending(path: name)) }
  }
}
