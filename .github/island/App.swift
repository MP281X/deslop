import ActivityKit
import SwiftUI

// Scratch: starts one Live Activity from a file on the Mac.
@main struct IslandApp: App {
  @Environment(\.scenePhase) private var phase
  var body: some Scene { WindowGroup { Color.gray.task { await go() } } }
  func go() async {
    for old in Activity<LiveActivityAttributes>.activities { await old.end(nil, dismissalPolicy: .immediate) }
    let path = ProcessInfo.processInfo.environment["PROPS"] ?? ""
    let out = path + ".log"
    do {
      let props = try String(contentsOfFile: path, encoding: .utf8)
      let state = LiveActivityAttributes.ContentState(channel: "scratch", name: "JourneyActivity", props: props)
      let a = try Activity<LiveActivityAttributes>.request(
        attributes: LiveActivityAttributes(startedAt: 0, url: "trips:///"), content: ActivityContent(state: state, staleDate: state.journey?.freshUntil))
      try "started \(a.id) legs \(state.journey?.legs.count ?? -1)".write(toFile: out, atomically: true, encoding: .utf8)
    } catch { try? "\(error)".write(toFile: out, atomically: true, encoding: .utf8) }
  }
}
