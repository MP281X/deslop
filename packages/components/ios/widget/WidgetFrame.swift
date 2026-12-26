import SwiftUI
import WidgetKit

// iOS grants a widget some 40 to 70 reads a day, so every twenty minutes is as often as it can be asked for.
private let refreshes: TimeInterval = 20 * 60
// An answer older than this is no longer how things stand, and says when it was so.
private let trusted: TimeInterval = 2 * 60 * 60

struct WidgetEntry<Scene: WidgetScene>: TimelineEntry {
  enum Shown {
    case kept(WidgetKept<Scene>)
    case sample
    // Not let in, or never answered: nothing of the person's stands there.
    case nothing
  }

  let date: Date
  let shown: Shown
}

struct WidgetProvider<Scene: WidgetScene>: TimelineProvider {
  func placeholder(in context: Context) -> WidgetEntry<Scene> { WidgetEntry(date: .now, shown: .sample) }

  func getSnapshot(in context: Context, completion: @escaping @Sendable (WidgetEntry<Scene>) -> Void) {
    Task {
      var kept = try? WidgetKept<Scene>.read()
      if kept == nil { kept = try? await WidgetKept<Scene>.refresh() }
      completion(WidgetEntry(date: .now, shown: kept.map { .kept($0) } ?? .sample))
    }
  }

  func getTimeline(in context: Context, completion: @escaping @Sendable (Timeline<WidgetEntry<Scene>>) -> Void) {
    Task {
      let now = Date.now
      var entries = [WidgetEntry<Scene>(date: now, shown: .nothing)]
      if let kept = try? await WidgetKept<Scene>.refresh() {
        // Drawn again once it is no longer to be trusted, as iOS may not have asked by then.
        entries = [now, kept.at.addingTimeInterval(trusted)].filter { $0 >= now }.map { WidgetEntry(date: $0, shown: .kept(kept)) }
      }
      completion(Timeline(entries: entries, policy: .after(now.addingTimeInterval(refreshes))))
    }
  }
}

// The one small widget every app has: its scene, honest about its age, empty for whoever isn't let in.
@MainActor func homeWidget<Scene: WidgetScene, Drawn: View>(
  _ about: String, @ViewBuilder draw: @escaping (Scene, [String: Data]) -> Drawn
) -> some WidgetConfiguration {
  StaticConfiguration(kind: "Home", provider: WidgetProvider<Scene>()) { entry in
    WidgetFrame(entry: entry, draw: draw)
  }
  .configurationDisplayName(WidgetApp.name)
  .description(about)
  .supportedFamilies([.systemSmall])
  .contentMarginsDisabled()
}

private struct WidgetFrame<Scene: WidgetScene, Drawn: View>: View {
  let entry: WidgetEntry<Scene>
  let draw: (Scene, [String: Data]) -> Drawn
  @Environment(\.redactionReasons) private var redacted

  var body: some View {
    drawn
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .containerBackground(Color(light: "#ffffff", dark: "#1c1c1e"), for: .widget)
      .dynamicTypeSize(...DynamicTypeSize.accessibility1)
  }

  @ViewBuilder private var drawn: some View {
    switch entry.shown {
    case .kept(let kept):
      let old = entry.date.timeIntervalSince(kept.at) >= trusted
      draw(kept.answer.scene, kept.pictures)
        .environment(\.stamped, old)
        .coordinateSpace(.named("widget"))
        .opacity(old ? 0.5 : 1)
        .overlay {
          GeometryReader { space in
            let free = kept.answer.scene.free.applying(CGAffineTransform(scaleX: space.size.width, y: space.size.height))
            if old { WidgetStamp(at: kept.at).frame(width: free.width, height: free.height, alignment: .topTrailing).offset(x: free.minX, y: free.minY) }
          }
        }
        .privacySensitive()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(redacted.contains(.privacy) ? WidgetApp.name : "\(WidgetApp.name), \(kept.answer.spoken)\(old ? ", \(WidgetStamp.text(kept.at))" : "")")
        .widgetURL(WidgetApp.link(kept.answer.link))
    case .sample:
      draw(Scene.sample, [:])
    case .nothing:
      WidgetNotice(text: "Open \(WidgetApp.name)").widgetURL(WidgetApp.link("/"))
    }
  }
}

private extension EnvironmentValues {
  @Entry var stamped = false
}

// When an old answer was so: a time that stays true however long it stands there.
private struct WidgetStamp: View {
  let at: Date
  @Environment(\.widgetRenderingMode) private var mode

  static func text(_ at: Date) -> String {
    let week = Date.now.timeIntervalSince(at) < 6 * 24 * 60 * 60
    return at.formatted(week ? .dateTime.weekday().hour().minute() : .dateTime.day().month())
  }

  var body: some View {
    Label(Self.text(at), systemImage: "clock")
      .labelStyle(.titleAndIcon)
      .font(.caption2.weight(.semibold))
      .lineLimit(1)
      .minimumScaleFactor(0.6)
      .padding(.horizontal, 7)
      .padding(.vertical, 3)
      // A tinted Home Screen paints both in one colour.
      .background { if mode == .fullColor { Capsule().fill(.background) } }
      .padding(10)
      // Larger text would cover what the widget is for.
      .dynamicTypeSize(...DynamicTypeSize.large)
  }
}

// The app's icon with nothing to come alive for.
struct WidgetNotice: View {
  let text: String

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      WidgetIcon().frame(maxWidth: .infinity)
      Text(text).font(.footnote.weight(.medium)).foregroundStyle(.secondary).minimumScaleFactor(0.7)
    }
    .padding(14)
  }
}

// The app's icon, 64 by 64 pixels, with what comes alive drawn into them. Its own colours stand on dark glass, on a light Home Screen too.
struct WidgetIcon: View {
  var floors = 1
  var step = 0
  var over: (CGContext, Int, (Color) -> CGColor) -> Void = { _, _, _ in }
  @Environment(\.self) private var environment

  var body: some View {
    var dark = environment
    dark.colorScheme = .dark
    return Image(uiImage: WidgetApp.icon(floors: floors, step: step) { over($0, $1) { $0.resolve(in: dark).cgColor } })
      .interpolation(.none)
      .resizable()
      .widgetAccentedRenderingMode(.accentedDesaturated)
      .scaledToFit()
  }
}

extension Color {
  init(health: String, else ordinary: Color) {
    self = health == "broken" ? .broken : health == "odd" ? .odd : ordinary
  }
}

// MARK: Scenes more than one app draws

// A number under the app's icon, which moves with the beats.
struct FigureScene: WidgetScene {
  struct Beat: Codable { let health: String; let much: Double }
  let beats: [Beat]
  let figure: String
  let health: String
  let words: String

  static let sample = FigureScene(
    beats: (0..<24).map { Beat(health: "fine", much: [0.3, 0.4, 0.4, 0.9, 0.4, 0.2, 0.6, 0.4][$0 % 8]) }, figure: "8", health: "fine", words: "")
}

struct FigureView<Icon: View>: View {
  let scene: FigureScene
  @ViewBuilder let icon: Icon
  @ScaledMetric(relativeTo: .title2) private var large = 24
  @ScaledMetric(relativeTo: .caption2) private var small = 11

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      icon.frame(maxWidth: .infinity, maxHeight: .infinity)
      // Beside each other, or the words under a long figure.
      ViewThatFits(in: .horizontal) {
        HStack(alignment: .firstTextBaseline, spacing: 4) { readout }.fixedSize()
        VStack(alignment: .leading, spacing: 0) { readout }
      }
    }
    .foregroundStyle(Color(health: scene.health, else: .primary))
    .padding([.horizontal, .bottom], 14)
    .padding(.top, 10)
  }

  @ViewBuilder private var readout: some View {
    Text(scene.figure).font(.system(size: large, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.6)
    Text(scene.words).font(.system(size: small, weight: .medium)).opacity(0.75).lineLimit(1).minimumScaleFactor(0.7)
  }
}

// Pictures side by side. One without a picture shows its name.
struct PicturesScene: WidgetScene {
  struct Picture: Codable { let name: String; let path: String? }
  let pictures: [Picture]

  var paths: [String] { pictures.compactMap(\.path) }
  static let sample = PicturesScene(pictures: Array(repeating: Picture(name: "", path: nil), count: 4))
}

// Fills whatever frame it is given.
struct PictureView: View {
  let picture: PicturesScene.Picture
  let data: Data?
  // Where the sign of a missing picture stands instead of the name, as shares of the frame.
  var centre: UnitPoint?
  @Environment(\.stamped) private var stamped

  var body: some View {
    Color.gray.opacity(0.25)
      .overlay {
        if let image = data.flatMap(UIImage.init(data:)) {
          Image(uiImage: image).resizable().widgetAccentedRenderingMode(.fullColor).scaledToFill()
        } else if let centre {
          GeometryReader { room in
            Image(systemName: "photo.slash").foregroundStyle(.secondary)
              .position(x: centre.x * room.size.width, y: centre.y * room.size.height)
          }
        } else {
          GeometryReader { room in
            let place = room.frame(in: .named("widget"))
            // Clear of the stamp in the top right corner.
            Text(picture.name).font(.caption.weight(.semibold)).minimumScaleFactor(0.6).padding(4)
              .padding(.top, stamped && place.maxX > 76 ? max(0, 30 - place.minY) : 0)
              .frame(width: room.size.width, height: room.size.height)
          }
        }
      }
      .clipped()
  }
}
