import ActivityKit
import SwiftUI

// Scratch: shows one Live Activity from a file on the Mac, and changes the one that runs as the server's push does.
@main struct IslandApp: App {
  var body: some Scene { WindowGroup { Color.gray.task { await go() } } }
  func go() async {
    let path = ProcessInfo.processInfo.environment["PROPS"] ?? ""
    let out = path + ".log"
    do {
      let props = try String(contentsOfFile: path, encoding: .utf8)
      let state = LiveActivityAttributes.ContentState(channel: "scratch", name: "JourneyActivity", props: props)
      let content = ActivityContent(state: state, staleDate: nil)
      let id: String
      if let running = Activity<LiveActivityAttributes>.activities.first { await running.update(content); id = "updated " + running.id }
      else { id = "started " + (try Activity<LiveActivityAttributes>.request(attributes: LiveActivityAttributes(startedAt: 0, url: "trips:///"), content: content)).id }
      try "\(id) legs \(state.journey?.legs.count ?? -1)".write(toFile: out, atomically: true, encoding: .utf8)
    } catch { try? "\(error)".write(toFile: out, atomically: true, encoding: .utf8) }
  }
}
