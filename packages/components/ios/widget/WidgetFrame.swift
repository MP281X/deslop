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
    let family = context.family
    Task {
      var kept = try? WidgetKept<Scene>.read()
      if kept == nil { kept = try? await WidgetKept<Scene>.refresh(family) }
      completion(WidgetEntry(date: .now, shown: kept.map { .kept($0) } ?? .sample))
    }
  }

  func getTimeline(in context: Context, completion: @escaping @Sendable (Timeline<WidgetEntry<Scene>>) -> Void) {
    let family = context.family
    Task {
      let now = Date.now
      var entries = [WidgetEntry<Scene>(date: now, shown: .nothing)]
      if let kept = try? await WidgetKept<Scene>.refresh(family) {
        // Drawn again once it is no longer to be trusted, as iOS may not have asked by then.
        entries = ([now, kept.at.addingTimeInterval(trusted)] + kept.answer.scene.turns).filter { $0 >= now }.sorted().map { WidgetEntry(date: $0, shown: .kept(kept)) }
      }
      completion(Timeline(entries: entries, policy: .after(now.addingTimeInterval(refreshes))))
    }
  }
}

// The one widget every app has, in every size an iPhone takes: its scene, honest about its age, empty for whoever isn't let in.
// `draw` is for the Home Screen and reads the size from the environment. The Lock Screen is drawn here, from the scene's glance.
@MainActor func homeWidget<Scene: WidgetScene, Drawn: View>(
  _ about: String, @ViewBuilder draw: @escaping (Scene, [String: Data]) -> Drawn
) -> some WidgetConfiguration {
  StaticConfiguration(kind: "Home", provider: WidgetProvider<Scene>()) { entry in
    WidgetFrame(entry: entry, draw: draw)
  }
  .configurationDisplayName(WidgetApp.name)
  .description(about)
  .supportedFamilies([
    .systemSmall, .systemMedium, .systemLarge, .systemExtraLargePortrait, .accessoryCircular, .accessoryRectangular, .accessoryInline,
  ])
  .contentMarginsDisabled()
}

private struct WidgetFrame<Scene: WidgetScene, Drawn: View>: View {
  let entry: WidgetEntry<Scene>
  let draw: (Scene, [String: Data]) -> Drawn
  @Environment(\.widgetFamily) private var family
  @Environment(\.redactionReasons) private var redacted

  private var isGlance: Bool { [.accessoryCircular, .accessoryRectangular, .accessoryInline].contains(family) }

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
      let scene = kept.answer.scene.at(entry.date)
      // Anyone may hear the Lock Screen, so it reads out only what it shows.
      let spoken = isGlance ? [scene.glance.title, scene.glance.detail].compactMap(\.self).joined(separator: ", ") : kept.answer.spoken
      Group {
        if isGlance { GlanceView(glance: scene.glance, since: old ? kept.at : nil) } else { home(scene, kept, old: old) }
      }
      .privacySensitive()
      // A larger one has a place to tap for each thing it draws, which VoiceOver goes through.
      .accessibilityElement(children: isGlance || family == .systemSmall ? .ignore : .contain)
      .accessibilityLabel(redacted.contains(.privacy) ? WidgetApp.name : "\(WidgetApp.name), \(spoken)\(old ? ", \(WidgetStamp.text(kept.at))" : "")")
      .widgetURL(WidgetApp.link(kept.answer.link))
    case .sample:
      if isGlance { GlanceView(glance: Scene.sample.glance, since: nil) } else { draw(Scene.sample, [:]) }
    case .nothing:
      Group {
        if isGlance { GlanceView(glance: nil, since: nil) } else { WidgetNotice(text: "Open \(WidgetApp.name)") }
      }
      .widgetURL(WidgetApp.link("/"))
    }
  }

  private func home(_ scene: Scene, _ kept: WidgetKept<Scene>, old: Bool) -> some View {
    GeometryReader { space in
      let free = scene.free(family, in: space.size)
      draw(scene, kept.pictures)
        .environment(\.stamped, old ? CGRect(x: free.maxX - 82, y: free.minY, width: 82, height: 30) : nil)
        .coordinateSpace(.named("widget"))
        .frame(width: space.size.width, height: space.size.height)
        .opacity(old ? 0.5 : 1)
        .overlay(alignment: .topLeading) {
          if old { WidgetStamp(at: kept.at).frame(width: free.width, height: free.height, alignment: .topTrailing).offset(x: free.minX, y: free.minY) }
        }
    }
  }
}

// MARK: On the Lock Screen

// None for whoever isn't let in. An old answer says when it was so in place of the least it can do without.
private struct GlanceView: View {
  let glance: WidgetGlance?
  let since: Date?
  @Environment(\.widgetFamily) private var family

  private var title: String { glance?.title ?? "Open \(WidgetApp.name)" }

  var body: some View {
    switch family {
    case .accessoryInline:
      // The last one is short enough for any.
      let detail = glance?.detail
      let lines = since.map { at in [title, glance?.briefs.last ?? ""].map { "\($0) · \(WidgetStamp.text(at))" } }
      ViewThatFits(in: .horizontal) {
        // Two of them can read the same.
        ForEach(Array((lines ?? [detail.map { "\(title) · \($0)" }, title, detail].compactMap(\.self)).enumerated()), id: \.offset) { Text($1) }
      }
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        VStack(spacing: 1) {
          if let since {
            Text(WidgetStamp.text(since)).font(.system(size: 9, weight: .medium)).lineLimit(1).minimumScaleFactor(0.45)
          } else {
            WidgetIcon().frame(maxHeight: glance == nil ? 34 : 26)
          }
          if let briefs = glance?.briefs {
            ViewThatFits(in: .horizontal) {
              ForEach(Array(briefs.enumerated()), id: \.offset) { Text($1).fixedSize() }
              Text(briefs.last ?? "").minimumScaleFactor(0.5)
            }
            .font(.system(size: 13, weight: .semibold))
            .lineLimit(1)
          }
        }
        .padding(.horizontal, 7)
      }
      .dynamicTypeSize(.large)
    default:
      VStack(alignment: .leading, spacing: 2) {
        // A save's own title goes on under itself.
        Text(title).font(.headline).lineLimit(2).minimumScaleFactor(0.45).widgetAccentable()
        if let since {
          Label(WidgetStamp.text(since), systemImage: "clock").font(.subheadline)
        } else if let detail = glance?.detail {
          Text(detail).font(.subheadline).foregroundStyle(.secondary).minimumScaleFactor(0.45)
        } else if let beats = glance?.beats, !beats.isEmpty {
          BeatsView(beats: beats, ink: .primary).frame(maxHeight: 22)
        }
      }
      .lineLimit(1)
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
      .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    }
  }
}

// Hours as bars around one middle line, a dot for a quiet one.
struct BeatsView: View {
  let beats: [WidgetBeat]
  let ink: Color

  var body: some View {
    Canvas { context, size in
      let step = size.width / CGFloat(max(1, beats.count))
      let thick = min(3, step * 0.6)
      for (at, beat) in beats.enumerated() {
        let tall = max(thick, size.height * beat.much)
        let bar = CGRect(x: step * (CGFloat(at) + 0.5) - thick / 2, y: (size.height - tall) / 2, width: thick, height: tall)
        context.fill(Path(bar), with: .color(Color(health: beat.health, else: ink)))
      }
    }
    .accessibilityHidden(true)
  }
}

private extension EnvironmentValues {
  // Where the stamp of an old answer stands.
  @Entry var stamped: CGRect? = nil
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
      .minimumScaleFactor(0.45)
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
      // No larger than in the small one, whose pixels are large enough.
      WidgetIcon().frame(maxWidth: 160, maxHeight: 160).frame(maxWidth: .infinity, maxHeight: .infinity)
      Text(text).font(.footnote.weight(.medium)).foregroundStyle(.secondary).minimumScaleFactor(0.45)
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

// Opens one thing a larger widget draws. A small one opens one address whatever is tapped.
struct WidgetLink<Label: View>: View {
  let path: String
  let spoken: String
  @ViewBuilder let label: Label

  var body: some View {
    // On top, as a picture keeps a tap from a link around it.
    label.accessibilityHidden(true).overlay {
      if let url = WidgetApp.link(path) { Link(destination: url) { Color.clear.contentShape(.rect) }.accessibilityLabel(spoken) }
    }
  }
}

// A number under the app's icon, which moves with the beats, and in the larger sizes the tiles behind it.
struct FigureScene: WidgetScene {
  struct Tile: Codable {
    struct Tint: Codable { let dark: String; let light: String }
    let beats: [WidgetBeat]
    let health: String
    let link: String
    let name: String
    var picture: Data?
    var symbol: String?
    var tint: Tint?
    let value: String
  }
  let beats: [WidgetBeat]
  let figure: String
  let health: String
  let tiles: [Tile]
  let words: String

  // What needs a look says why. An ordinary day stands with its hours, or what comes first where the beats are none.
  var glance: WidgetGlance {
    if health != "fine" { return WidgetGlance(briefs: [figure], title: figure, detail: words) }
    let hours = beats.count == 24 ? beats : []
    return WidgetGlance(
      briefs: ["\(figure) \(words)", figure], title: "\(figure) \(words)", detail: hours.isEmpty ? tiles.first?.spoken : nil, beats: hours)
  }

  func free(_ family: WidgetFamily, in size: CGSize) -> CGRect {
    CGRect(x: 0, y: 0, width: family == .systemMedium && !tiles.isEmpty ? size.height : size.width, height: size.height)
  }

  static let sample: FigureScene = {
    let beats = (0..<24).map { WidgetBeat(health: "fine", much: [0.3, 0.4, 0.4, 0.9, 0.4, 0.2, 0.6, 0.4][$0 % 8]) }
    let tile = Tile(beats: beats, health: "fine", link: "/", name: "", value: "8")
    return FigureScene(beats: beats, figure: "8", health: "fine", tiles: Array(repeating: tile, count: 9), words: "")
  }()
}

struct FigureView<Icon: View>: View {
  let scene: FigureScene
  @ViewBuilder let icon: Icon
  @Environment(\.widgetFamily) private var family
  @ScaledMetric(relativeTo: .title2) private var large = 24
  @ScaledMetric(relativeTo: .caption2) private var small = 11

  var body: some View {
    switch family {
    case .systemMedium where !scene.tiles.isEmpty:
      GeometryReader { space in
        HStack(spacing: 0) {
          lead.frame(width: space.size.height)
          VStack(spacing: 0) {
            ForEach(Array(rest.prefix(4).enumerated()), id: \.offset) { TileLine(tile: $1, named: false) }
          }
          .padding(.vertical, 10)
          .padding(.trailing, 16)
        }
      }
    // Few leave the app itself the room of many.
    case .systemLarge where !rest.isEmpty && rest.count < 4, .systemExtraLargePortrait where !rest.isEmpty && rest.count < 7:
      VStack(spacing: 0) {
        lead
        VStack(spacing: 0) {
          ForEach(Array(rest.enumerated()), id: \.offset) { TileLine(tile: $1, named: true).frame(height: 44) }
        }
        .padding([.horizontal, .bottom], 16)
      }
    case .systemLarge where !scene.tiles.isEmpty:
      VStack(spacing: 6) {
        header
        Grid(horizontalSpacing: 14, verticalSpacing: 10) {
          ForEach(0..<min(3, (rest.count + 2) / 3), id: \.self) { row in
            GridRow {
              ForEach(0..<3, id: \.self) { column in
                let place = row * 3 + column
                if place < rest.count { TileSquare(tile: rest[rest.startIndex + place]) } else { Color.clear }
              }
            }
          }
        }
      }
      .padding(16)
    case .systemExtraLargePortrait where !scene.tiles.isEmpty:
      VStack(spacing: 4) {
        header
        ForEach(Array(rest.prefix(12).enumerated()), id: \.offset) { TileLine(tile: $1, named: true) }
      }
      .padding(16)
    default: lead
    }
  }

  private var lead: some View {
    VStack(alignment: .leading, spacing: 2) {
      icon.frame(maxWidth: 160, maxHeight: 160).frame(maxWidth: .infinity, maxHeight: .infinity)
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

  // The tile that needs a look comes first and leads, so it isn't drawn again.
  private var rest: ArraySlice<FigureScene.Tile> { scene.tiles.dropFirst(scene.health == "fine" ? 0 : 1) }

  @ViewBuilder private var header: some View {
    if scene.health != "fine", let first = scene.tiles.first {
      TileLine(tile: first, named: true).frame(height: 38)
    } else {
      HStack(alignment: .firstTextBaseline, spacing: 4) { readout }.frame(maxWidth: .infinity, alignment: .leading)
    }
  }

  @ViewBuilder private var readout: some View {
    Text(scene.figure).font(.system(size: large, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.45)
    Text(scene.words).font(.system(size: small, weight: .medium)).opacity(0.75).lineLimit(1).minimumScaleFactor(0.45)
  }
}

extension FigureScene.Tile {
  var ink: Color { tint.map { Color(light: $0.light, dark: $0.dark) } ?? .primary }
  var spoken: String { "\(name), \(value)" }
}

// What stands for a tile, its 32 pixels drawn whole.
private struct TileFace: View {
  let tile: FigureScene.Tile
  let size: CGFloat

  var body: some View {
    Group {
      if let image = tile.picture.flatMap(UIImage.init(data:)) {
        Image(uiImage: image).interpolation(image.size.width > 32 ? .high : .none).resizable().widgetAccentedRenderingMode(.accentedDesaturated).scaledToFit()
      } else if let symbol = tile.symbol {
        Image(systemName: symbol).font(.system(size: size * 0.6, weight: .medium)).foregroundStyle(.secondary)
      } else {
        WidgetIcon()
      }
    }
    .frame(width: size, height: size)
  }
}

private struct TileLine: View {
  let tile: FigureScene.Tile
  let named: Bool
  @Environment(\.stamped) private var stamped
  @ScaledMetric(relativeTo: .footnote) private var text = 13

  var body: some View {
    WidgetLink(path: tile.link, spoken: tile.spoken) {
      HStack(spacing: 10) {
        TileFace(tile: tile, size: named ? 32 : 64 / 3)
        if named {
          VStack(alignment: .leading, spacing: 0) {
            Text(tile.name).font(.system(size: text, weight: .semibold))
            value.opacity(0.75)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        GeometryReader { room in
          let place = room.frame(in: .named("widget"))
          // The stamp of an old answer takes its place in the first line.
          if stamped.map({ !named || !$0.intersects(place) }) ?? true { BeatsView(beats: tile.beats, ink: tile.ink) }
        }
        .frame(maxWidth: .infinity, maxHeight: 22)
        if !named { value.lineLimit(2).multilineTextAlignment(.trailing).frame(width: 74, alignment: .trailing) }
      }
      .lineLimit(1)
      .minimumScaleFactor(0.45)
      .frame(maxHeight: .infinity)
    }
  }

  private var value: some View {
    Text(tile.value).font(.system(size: named || tile.health != "fine" ? text - 2 : text, weight: .medium)).foregroundStyle(Color(health: tile.health, else: .primary))
  }
}

private struct TileSquare: View {
  let tile: FigureScene.Tile
  @ScaledMetric(relativeTo: .caption2) private var text = 11

  var body: some View {
    WidgetLink(path: tile.link, spoken: tile.spoken) {
      VStack(spacing: 4) {
        TileFace(tile: tile, size: 32)
        Text(tile.value).font(.system(size: text, weight: .medium)).lineLimit(1).minimumScaleFactor(0.45)
          .foregroundStyle(Color(health: tile.health, else: .primary))
        BeatsView(beats: tile.beats, ink: tile.ink).frame(maxHeight: 20)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
  }
}

// Pictures side by side, more of them in a larger size. One without a picture shows its name.
struct PicturesScene: WidgetScene {
  struct Glance: Codable { let brief: String; var detail: String?; let title: String }
  struct Picture: Codable { let link: String; let name: String; let path: String? }
  let pictures: [Picture]
  private let glanced: Glance

  private enum CodingKeys: String, CodingKey {
    case pictures
    case glanced = "glance"
  }

  var glance: WidgetGlance { WidgetGlance(briefs: [glanced.brief], title: glanced.title, detail: glanced.detail) }

  func shown(_ family: WidgetFamily) -> [Picture] {
    let most = [WidgetFamily.systemSmall: 4, .systemMedium: 6, .systemLarge: 9, .systemExtraLargePortrait: 12][family] ?? 0
    return Array(pictures.prefix(most))
  }

  func paths(_ family: WidgetFamily) -> [String] { shown(family).compactMap(\.path) }

  static let sample = PicturesScene(
    pictures: Array(repeating: Picture(link: "/", name: "", path: nil), count: 12), glanced: Glance(brief: "8", detail: nil, title: WidgetApp.name))
}

// Fills whatever frame it is given.
struct PictureView: View {
  let picture: PicturesScene.Picture
  let data: Data?
  // Where the sign of a missing picture stands instead of the name.
  var centre: CGPoint?
  @Environment(\.stamped) private var stamped

  var body: some View {
    WidgetLink(path: picture.link, spoken: picture.name) {
      Color.gray.opacity(0.25)
        .overlay {
          if let image = data.flatMap(UIImage.init(data:)) {
            // Grey on a tinted Home Screen, as every app's icon is.
            Image(uiImage: image).resizable().widgetAccentedRenderingMode(.accentedDesaturated).scaledToFill()
          } else if let centre {
            Image(systemName: "photo.slash").foregroundStyle(.secondary).position(centre)
          } else {
            GeometryReader { room in
              let place = room.frame(in: .named("widget"))
              // Clear of the stamp in the top right corner.
              Text(picture.name).font(.caption.weight(.semibold)).minimumScaleFactor(0.45).padding(4)
                .padding(.top, stamped.map { place.maxX > $0.minX ? max(0, $0.maxY - place.minY) : 0 } ?? 0)
                .frame(width: room.size.width, height: room.size.height)
            }
          }
        }
        .clipped()
    }
  }
}
