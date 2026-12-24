import ExpoModulesCore
import ExpoUI
import SwiftUI
import UIKit

// One tile, decoded from its own JSON only when it is drawn. Every word, state and action is data, so thousands cost nothing until they are on screen.
struct TileContent: Decodable, Equatable {
  struct Act: Decodable, Equatable, Identifiable {
    let id: String
    let label: String
    let symbol: String
    var destructive: Bool?
    var disabled: Bool?
  }

  let title: String
  var mark: ItemMark?
  // A few letters small on its corner, after their symbol.
  var value: String?
  var symbol: String?
  // How far it was read.
  var progress: Double?
  // What VoiceOver reads in place of the title.
  var label: String?
  // Behind a long press.
  var acts: [Act]?
  // New to the person: its value in the app's tint.
  var fresh: Bool?
  var dimmed: Bool?
  // A write on it is in flight.
  var pending: Bool?
  // Its trouble in the place of its picture.
  var trouble: WallTile?
}

// A tile by its id and its JSON, which stays the same text while nothing on it changed.
struct TileRef: Equatable, Identifiable {
  let id: String
  // Its part of the list's one text, never a copy.
  let source: Substring

  // Every tile as one text, a line each: the id, a tab and the tile's JSON, which holds neither. Thousands cross from JavaScript as one value, and the same text means nothing changed.
  static func tiles(_ feed: String) -> [TileRef] {
    var text = feed
    text.makeContiguousUTF8()
    let ends = text.utf8.withContiguousStorageIfAvailable { bytes -> [(start: Int, tab: Int, end: Int)] in
      guard let base = bytes.baseAddress else { return [] }
      var found: [(start: Int, tab: Int, end: Int)] = []
      var start = 0
      while start < bytes.count {
        let line = memchr(base + start, 0x0A, bytes.count - start).map { base.distance(to: $0.assumingMemoryBound(to: UInt8.self)) }
        let end = line ?? bytes.count
        if let tab = memchr(base + start, 0x09, end - start) {
          found.append((start, base.distance(to: tab.assumingMemoryBound(to: UInt8.self)), end))
        }
        start = end + 1
      }
      return found
    }
    let utf8 = text.utf8
    return (ends ?? []).map { row in
      let tab = utf8.index(utf8.startIndex, offsetBy: row.tab)
      return TileRef(
        id: String(text[utf8.index(utf8.startIndex, offsetBy: row.start)..<tab]),
        source: text[utf8.index(after: tab)..<utf8.index(utf8.startIndex, offsetBy: row.end)])
    }
  }
}

extension TileRef {
  // The pictures many tiles share, sent once: a line each, its name and where it is.
  static func pictures(_ feed: String) -> [String: String] {
    Dictionary(tiles(feed).map { ($0.id, String($0.source)) }, uniquingKeysWith: { first, _ in first })
  }
}

// How the tiles stand.
struct TileShape: Decodable, Equatable {
  // How many to a line, where the page has one column and where the open Duo lies wide.
  let narrow: Int
  let wide: Int
  // Width over height.
  let shape: Double
  // The first stands two columns wide beside three lines of the others, such as the chapter being read.
  let leads: Bool
}

final class TileListProps: UIBaseViewProps {
  @Field var tiles = ""
  @Field var pictures = ""
  @Field var shape = ""
  @Field var title = ""
  @Field var accent = ""
  var onOpen = EventDispatcher()
  var onAct = EventDispatcher()
  var onWants = EventDispatcher()
  var onLost = EventDispatcher()
}

// A grid of pictures fed with data: only the lines on screen are decoded and drawn, and a change redraws only the tiles whose data changed.
struct TileListView: ExpoSwiftUI.View {
  @ObservedObject var props: TileListProps
  @State private var tiles: [TileRef] = []
  @State private var shape: TileShape?
  @State private var title = ""
  @State private var pictures: [String: String] = [:]
  @State private var wants: ItemWants?
  @State private var position = ReadingPosition()
  @Environment(\.pagePose) private var pose
  @Environment(\.pageReturns) private var returns
  @Environment(\.sharedPlace) private var shared
  @Environment(\.horizontalSizeClass) private var width
  @Environment(\.dynamicTypeSize) private var text
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  init(props: TileListProps) {
    self.props = props
  }

  private struct Feed: Equatable {
    let tiles: String
    let shape: String
    let title: String
  }

  private func take(_ feed: Feed) {
    guard let nextShape = try? JSONDecoder().decode(TileShape.self, from: Data(feed.shape.utf8)) else { return }
    let next = TileRef.tiles(feed.tiles)
    // A tile or a few that come or go move; another list altogether stands there at once.
    let few = !tiles.isEmpty && !next.isEmpty && abs(tiles.count - next.count) <= 12
    let held = position.held()
    withAnimation(few && !reduceMotion ? .smooth(duration: 0.3) : nil) {
      tiles = next
      shape = nextShape
      title = feed.title
    }
    noteLines()
    position.keep(held)
    position.shared = shared
    if !tiles.isEmpty { position.meet() }
  }

  // Every shape the page takes, also the ones iOS gives it for its own pictures while the app is away, such as without the strip beside it: any of them, as another text size, measures the lines anew.
  private struct Pose: Equatable {
    let room: CGFloat?
    let text: DynamicTypeSize
    let wide: Bool
    let width: UserInterfaceSizeClass?
    let window: String?
  }

  private var wide: Bool { pose?.wide ?? false }

  private var lines: [TileLine] { shape.map { TileLine.lines(tiles, shape: $0, wide: wide) } ?? [] }

  // Tells whoever keeps the reading place which tiles each line holds now.
  private func noteLines() {
    guard let shape, !tiles.isEmpty else { return position.rows = RowPlaces { [] } }
    // The edge's row comes first.
    position.rows = RowPlaces { [tiles, wide] in
      [(id: "", lines: [[]] + TileLine.lines(tiles, shape: shape, wide: wide).map { $0.tiles.map(\.id) })]
    }
  }

  var body: some View {
    List {
      if let shape, !tiles.isEmpty {
        Section {
          // iOS rounds a section's first and last rows, which would cut the outer tiles' corners.
          TilesEdge()
          ForEach(lines) { line in
            TileLineView(line: line, shape: shape.shape, accent: accent, send: send).equatable()
              .padding(.bottom, TileLineView.gap).bareRow()
          }
          TilesEdge()
        } header: {
          if !title.isEmpty { Text(title) }
        }
      }
    }
    // The edges are lower than a row.
    .environment(\.defaultMinListRowHeight, 1)
    .listStyle(.insetGrouped)
    .contentMargins(.top, 0, for: .scrollContent)
    // Clear of the screen's foot.
    .contentMargins(.bottom, 20, for: .scrollContent)
    .contentMargins(.horizontal, 10, for: .scrollContent)
    .scrollIndicators(.hidden)
    .onChange(of: returns) { position.start(animated: !reduceMotion) }
    .background { ListPlace(position: position, leads: pose?.across != false) }
    .onChange(of: Pose(room: pose?.room, text: text, wide: wide, width: width, window: pose?.window)) {
      position.save()
      noteLines()
      position.follow()
    }
    .environment(\.itemPictures, pictures)
    .onChange(of: props.pictures, initial: true) { pictures = TileRef.pictures($1) }
    .environment(\.itemWants, wants)
    .environment(\.itemLost, ItemLost { [props] in props.onLost(["id": $0, "picture": $1]) })
    .onChange(of: Feed(tiles: props.tiles, shape: props.shape, title: props.title), initial: true) { take($1) }
    .onAppear { if wants == nil { wants = ItemWants { [props] keys in props.onWants(["keys": keys]) } } }
  }

  private var accent: Color { Color(token: props.accent) ?? .primary }

  private var send: TileSend {
    TileSend(open: { [props] in props.onOpen(["selection": [$0]]) }, act: { [props] in props.onAct(["act": $0]) })
  }
}

// What a tile asks of the screen; never a reason to redraw it.
struct TileSend {
  let open: (String) -> Void
  let act: (String) -> Void
}

extension View {
  // A row with no card of its own, on the page's margin.
  func bareRow() -> some View {
    listRowBackground(Color.clear).listRowInsets(EdgeInsets()).listRowSeparator(.hidden)
  }
}

// Tiles already decoded, by their JSON, so scrolling back decodes nothing.
@MainActor
private enum TileDecoder {
  private final class Kept {
    let tile: TileContent?
    init(_ tile: TileContent?) { self.tile = tile }
  }

  private static let cache: NSCache<NSString, Kept> = {
    let cache = NSCache<NSString, Kept>()
    cache.countLimit = 400
    return cache
  }()
  private static let decoder = JSONDecoder()

  static func tile(_ ref: TileRef) -> TileContent? {
    let key = String(ref.source) as NSString
    if let kept = cache.object(forKey: key) { return kept.tile }
    let tile = try? decoder.decode(TileContent.self, from: Data(ref.source.utf8))
    cache.setObject(Kept(tile), forKey: key)
    return tile
  }
}

private struct ActButtons: View {
  let acts: [TileContent.Act]
  let send: (String) -> Void

  var body: some View {
    ForEach(acts) { act in
      Button(act.label, systemImage: act.symbol, role: act.destructive == true ? .destructive : nil) { send(act.id) }
        .tint(act.destructive == true ? .red : nil)
        .disabled(act.disabled == true)
    }
  }
}

// The first or the last row of a section of tiles, as good as no height.
private struct TilesEdge: View {
  var body: some View {
    Color.clear.frame(height: 1).bareRow().accessibilityHidden(true)
  }
}

// One line of a grid as one row of the list, so a grid of thousands draws only the lines on screen. The first may hold the leading tile beside three lines of single ones.
private struct TileLine: Identifiable, Equatable {
  // Its place, not its first tile: one tile more or another number of columns moves every tile after it, and the list would throw all its lines away.
  let id: Int
  let columns: Int
  let leads: Bool
  let tiles: [TileRef]

  static func lines(_ tiles: [TileRef], shape: TileShape, wide: Bool) -> [TileLine] {
    let columns = max(wide ? shape.wide : shape.narrow, 1)
    let first = shape.leads && columns > 2 && tiles.count > 1 ? min(1 + (columns - 2) * TileLayout.leadLines, tiles.count) : 0
    let top = first == 0 ? [] : [TileLine(id: 0, columns: columns, leads: true, tiles: Array(tiles[0..<first]))]
    return top + stride(from: first, to: tiles.count, by: columns).enumerated().map { at, from in
      TileLine(id: top.count + at, columns: columns, leads: false, tiles: Array(tiles[from..<min(from + columns, tiles.count)]))
    }
  }
}

private struct TileLineView: View, Equatable {
  let line: TileLine
  let shape: Double
  let accent: Color
  let send: TileSend

  static let gap: CGFloat = 8

  static func == (one: TileLineView, other: TileLineView) -> Bool {
    one.line == other.line && one.shape == other.shape && one.accent == other.accent
  }

  var body: some View {
    TileLayout(columns: line.columns, leads: line.leads, shape: shape, gap: Self.gap) {
      ForEach(line.tiles) { tile in
        TileView(tile: tile, leads: line.leads && tile.id == line.tiles.first?.id, accent: accent, send: send).environment(\.itemId, tile.id)
      }
    }
  }
}

private struct TileLayout: Layout {
  static let leadLines = 3

  let columns: Int
  let leads: Bool
  let shape: Double
  let gap: CGFloat

  private func tile(_ width: CGFloat) -> CGSize {
    let side = (width - gap * CGFloat(columns - 1)) / CGFloat(columns)
    return CGSize(width: side, height: side / shape)
  }

  // The leading tile, as high as the lines beside it.
  private func tall(_ one: CGFloat) -> CGFloat { (one + gap) * CGFloat(Self.leadLines) - gap }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = proposal.replacingUnspecifiedDimensions().width
    let one = tile(width).height
    return CGSize(width: width, height: leads ? tall(one) : one)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let one = tile(bounds.width)
    for (at, view) in subviews.enumerated() {
      if leads, at == 0 {
        let big = CGSize(width: one.width * 2 + gap, height: tall(one.height))
        view.place(at: bounds.origin, proposal: ProposedViewSize(big))
        continue
      }
      let column = leads ? 2 + (at - 1) % (columns - 2) : at
      let line = leads ? (at - 1) / (columns - 2) : 0
      view.place(
        at: CGPoint(x: bounds.minX + CGFloat(column) * (one.width + gap), y: bounds.minY + CGFloat(line) * (one.height + gap)),
        proposal: ProposedViewSize(one))
    }
  }
}

extension EnvironmentValues {
  // Where the page around a list opens an item out of its tile, by the item's id.
  @Entry public var tileZoom: Namespace.ID? = nil
}

private struct TileView: View {
  let tile: TileRef
  let leads: Bool
  let accent: Color
  let send: TileSend
  @State private var pressed = false

  private static let shape = RoundedRectangle(cornerRadius: 20, style: .continuous)

  var body: some View {
    if let content = TileDecoder.tile(tile) {
      press(content)
        .buttonStyle(TilePress())
        .disabled(content.pending == true)
        .modifier(TileSource(id: tile.id, shape: Self.shape))
    }
  }

  // Its acts are a menu of its own: a list gives a whole line of tiles one context menu, the first tile's. A menu grows out of its label, so the label is clear and the tile stays in sight under it.
  @ViewBuilder
  private func press(_ content: TileContent) -> some View {
    let label = face(content).clipShape(Self.shape).contentShape([.interaction, .accessibility], Self.shape)
    if let acts = content.acts, !acts.isEmpty {
      label.accessibilityHidden(true).modifier(TilePressed(pressed: pressed)).overlay {
        Menu { ActButtons(acts: acts, send: send.act) } label: {
          Color.clear.contentShape(Self.shape)
        } primaryAction: { send.open(tile.id) }
        .menuStyle(.button)
        .buttonStyle(PressSeen(pressed: $pressed))
        .onDisappear { pressed = false }
        .accessibilityLabel(content.label ?? content.title)
      }
    } else {
      Button { send.open(tile.id) } label: { label }.accessibilityLabel(content.label ?? content.title)
    }
  }

  @ViewBuilder
  private func face(_ content: TileContent) -> some View {
    if let trouble = content.trouble {
      TileFace(tile: trouble, leads: leads, picture: content.mark)
        .opacity(content.pending == true ? 0.3 : 1)
        .background(trouble.tone)
    } else {
      PictureFace(content: content, tint: accent)
    }
  }
}

// Tells of a press on a button drawn by another view.
private struct PressSeen: ButtonStyle {
  @Binding var pressed: Bool

  func makeBody(configuration: Configuration) -> some View {
    configuration.label.onChange(of: configuration.isPressed) { pressed = $1 }
  }
}

private struct TileSource: ViewModifier {
  let id: String
  let shape: RoundedRectangle
  @Environment(\.tileZoom) private var space

  func body(content: Content) -> some View {
    if let space { content.matchedTransitionSource(id: id, in: space) { $0.clipShape(shape) } } else { content }
  }
}

// A picture over its whole tile, or what it is where there is none, with what stands on it.
private struct PictureFace: View {
  let content: TileContent
  let tint: Color

  // What stands on a picture brings its own ground, as the picture may be of any colour.
  private static let ground = Color(uiColor: .systemBackground).opacity(0.92)

  private var faded: Bool { content.dimmed == true || content.pending == true }

  var body: some View {
    picture
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(Color(uiColor: .secondarySystemGroupedBackground))
      .overlay(alignment: .topLeading) {
        if let value = content.value {
          HStack(spacing: 4) {
            if let symbol = content.symbol { Image(systemName: symbol) }
            Text(value).monospacedDigit().lineLimit(1).minimumScaleFactor(0.5)
          }
          .font(.caption.weight(.semibold))
          // Past this size a symbol and three digits no longer fit a tile.
          .dynamicTypeSize(...DynamicTypeSize.accessibility2)
          .padding(.horizontal, 7).padding(.vertical, 2)
          .foregroundStyle(content.fresh == true ? Color(uiColor: .systemBackground) : .primary)
          .background(content.fresh == true ? tint : Self.ground, in: .capsule)
          .padding(8)
        }
      }
      .overlay(alignment: .bottom) {
        if let progress = content.progress {
          GeometryReader { room in
            Capsule().fill(tint).frame(width: room.size.width * min(max(progress, 0), 1))
          }
          .frame(height: 7)
          // A grey, which shows how far there is to go on a white page and on a black one.
          .background(Color(uiColor: .systemGray4), in: .capsule)
          .clipShape(.capsule)
          .padding(14)
        }
      }
      .foregroundStyle(.primary)
  }

  @ViewBuilder
  private var picture: some View {
    if let mark = content.mark {
      Group {
        if mark.kind == .logo || mark.source == nil && mark.wants == nil {
          words
        } else {
          // Plain while its picture is on its way, so only one without a picture says its title.
          MarkPicture(mark: mark, fill: true, strength: faded ? 0.3 : 1) { Color.clear }
        }
      }
      .modifier(Wanted(mark: mark))
    } else {
      words
    }
  }

  private var words: some View {
    VStack(spacing: 8) {
      if let mark = content.mark {
        if mark.kind == .logo {
          ItemMarkView(mark: mark, size: 32)
        } else if let symbol = mark.symbol {
          Image(systemName: symbol).font(.title3)
        }
      }
      // Any larger and a tile holds only the start of one word.
      Text(content.title).font(.footnote.weight(.medium)).dynamicTypeSize(...DynamicTypeSize.accessibility1).lineLimit(3)
    }
    .foregroundStyle(faded ? .secondary : .primary)
    .multilineTextAlignment(.center)
    .padding(10)
    // Under what stands in the corner.
    .padding(.top, content.value == nil ? 0 : 20)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}
