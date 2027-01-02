import SwiftUI
import WidgetKit
// Scratch: the Live Activity's card and the home widget, drawn by their own views.
@main struct SheetApp: App { var body: some Scene { WindowGroup { Sheet().ignoresSafeArea().preferredColorScheme(.dark) } } }
private struct Sheet: View {
  let env = ProcessInfo.processInfo.environment
  func read(_ path: String) -> [(String, Data)] {
    path.split(separator: ",").compactMap { p in FileManager.default.contents(atPath: String(p)).map { (String(p.split(separator: "/").last!), $0) } }
  }
  var body: some View {
    ZStack(alignment: .topLeading) {
      Color(red: 0.16, green: 0.24, blue: 0.34)
      VStack(alignment: .leading, spacing: 10) {
        ForEach(read(env["CARDS"] ?? ""), id: \.0) { name, data in
          let state = LiveActivityAttributes.ContentState(channel: "x", name: "JourneyActivity", props: String(decoding: data, as: UTF8.self))
          Day(state, stale: name.contains("stale"))?.card.padding(16).frame(width: 364).background(.black.opacity(0.55), in: .rect(cornerRadius: 24))
        }
        ForEach(read(env["WIDGETS"] ?? ""), id: \.0) { _, data in
          if let answer = try? JSONDecoder().decode(WidgetAnswer<RideScene>.self, from: data) {
            HStack(alignment: .top, spacing: 10) {
              widget(answer.scene, .systemSmall, 158, 158)
              widget(answer.scene, .systemMedium, 338, 158)
              if env["LARGE"] != nil { widget(answer.scene, .systemLarge, 338, 354) }
            }
          }
        }
      }.padding(12).environment(\.dynamicTypeSize, env["BIG"] != nil ? .accessibility5 : .large)
    }
  }
  @ViewBuilder func widget(_ scene: RideScene, _ family: WidgetFamily, _ w: CGFloat, _ h: CGFloat) -> some View {
    Group { if let ride = scene.rides.first { Journey(ride: ride, later: Array(scene.rides.dropFirst())).dynamicTypeSize(...DynamicTypeSize.xLarge) } else { Text("No trips") } }
      .environment(\.widgetFamily, family).frame(width: w, height: h).background(Color(light: "#ffffff", dark: "#1c1c1e")).clipShape(.rect(cornerRadius: 24))
  }
}
