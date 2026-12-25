import SwiftUI
import WidgetKit

// iOS grants a widget some 40 to 70 reads a day, so every twenty minutes is as often as it can be asked for.
private let refreshes: TimeInterval = 20 * 60
// An answer older than this is no longer how things stand, and says its age.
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
      var kept = WidgetKept<Scene>.read()
      if kept == nil { kept = await WidgetKept<Scene>.refresh() }
      completion(WidgetEntry(date: .now, shown: kept.map { .kept($0) } ?? .sample))
    }
  }

  func getTimeline(in context: Context, completion: @escaping @Sendable (Timeline<WidgetEntry<Scene>>) -> Void) {
    Task {
      let kept = await WidgetKept<Scene>.refresh()
      let now = Date.now
      let shown = kept.map { WidgetEntry<Scene>.Shown.kept($0) } ?? .nothing
      // Drawn again when it is no longer to be trusted, and each hour after, as iOS may not ask by then.
      let later = kept.map { kept in (0..<24).map { kept.at.addingTimeInterval(trusted + Double($0) * 3600) }.filter { $0 > now } } ?? []
      completion(Timeline(entries: ([now] + later).map { WidgetEntry(date: $0, shown: shown) }, policy: .after(now.addingTimeInterval(refreshes))))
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

  var body: some View {
    drawn
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .containerBackground(Color(light: "#ffffff", dark: "#1c1c1e"), for: .widget)
      .dynamicTypeSize(...DynamicTypeSize.accessibility1)
  }

  @ViewBuilder private var drawn: some View {
    switch entry.shown {
    case .kept(let kept):
      let age = entry.date.timeIntervalSince(kept.at)
      draw(kept.answer.scene, kept.pictures)
        .opacity(age < trusted ? 1 : 0.5)
        .overlay(alignment: .topTrailing) { if age >= trusted { WidgetAge(hours: Int(age / 3600)) } }
        .privacySensitive()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(WidgetApp.name), \(kept.answer.spoken)\(age < trusted ? "" : ", \(Int(age / 3600)) hours ago")")
        .widgetURL(WidgetApp.link(kept.answer.link))
    case .sample:
      draw(Scene.sample, [:])
    case .nothing:
      WidgetNotice(text: "Open to sign in").widgetURL(WidgetApp.link("/"))
    }
  }
}

private struct WidgetAge: View {
  let hours: Int

  var body: some View {
    Label("\(hours)h", systemImage: "clock")
      .labelStyle(.titleAndIcon)
      .font(.caption2.weight(.semibold))
      .padding(.horizontal, 7)
      .padding(.vertical, 3)
      .background(.background, in: .capsule)
      .padding(10)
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

// The app's icon, 64 by 64 pixels, with what comes alive drawn over it in the same pixels.
struct WidgetIcon: View {
  var over: (inout GraphicsContext) -> Void = { _ in }

  var body: some View {
    Image(uiImage: WidgetApp.icon)
      .interpolation(.none)
      .resizable()
      .widgetAccentedRenderingMode(.fullColor)
      .scaledToFit()
      .overlay {
        Canvas { context, size in
          context.scaleBy(x: size.width / 64, y: size.height / 64)
          over(&context)
        }
      }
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

// Pictures side by side. A marked one is new or needs a look; one without a picture shows its name.
struct PicturesScene: WidgetScene {
  struct Picture: Codable { let marked: Bool; let name: String; let path: String? }
  let pictures: [Picture]

  var paths: [String] { pictures.compactMap(\.path) }
  static let sample = PicturesScene(pictures: Array(repeating: Picture(marked: false, name: "", path: nil), count: 4))
}

// Fills whatever frame it is given.
struct PictureView: View {
  let picture: PicturesScene.Picture
  let data: Data?

  var body: some View {
    Color.gray.opacity(0.25)
      .overlay {
        if let image = data.flatMap(UIImage.init(data:)) {
          Image(uiImage: image).resizable().widgetAccentedRenderingMode(.fullColor).scaledToFill()
        } else {
          Text(picture.name).font(.caption.weight(.semibold)).minimumScaleFactor(0.6).padding(4)
        }
      }
      .clipped()
  }
}
