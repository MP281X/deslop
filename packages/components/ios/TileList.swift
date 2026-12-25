import ExpoModulesCore
import ExpoUI
import SwiftUI
import UIKit

// One tile. Every word, state and action is data.
struct TileContent: Decodable, Equatable, Identifiable {
  struct Act: Decodable, Equatable, Identifiable {
    let id: String
    let label: String
    let symbol: String
    var destructive: Bool?
    var disabled: Bool?
  }

  let id: String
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
  // `error` puts its value on red.
  var tone: String?
  var dimmed: Bool?
  // A write on it is in flight.
  var pending: Bool?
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
  @Field var shape = ""
  @Field var accent = ""
  var onOpen = EventDispatcher()
  var onAct = EventDispatcher()
  var onLost = EventDispatcher()
}

// Where the reader last left the grid, none at its start. Nothing draws it, so scrolling draws nothing anew.
@MainActor
final class Reading {
  private static weak var shown: Reading?
  // A newer version starts in the same process, so its first grid finds the place here.
  private static var left: TileGrid.Place?

  // How far it is scrolled, and how far it could be.
  struct Stand: Equatable {
    var y: CGFloat = 0
    var end: CGFloat = 0
  }

  var place: TileGrid.Place?
  var stand = Stand()
  var phase = ScrollPhase.idle
  // When the grid last took another shape: iOS moves it by itself for a moment after.
  var folded = -Double.infinity

  var folding: Bool { CACurrentMediaTime() - folded < 1 }
  var held: Bool { phase == .tracking || phase == .interacting }
  // By a finger or its glide.
  var moves: Bool { held || phase == .decelerating }

  static func leave() { left = shown?.place }

  func begin() {
    (place, Self.left) = (Self.left, nil)
    Self.shown = self
  }
}

// A grid of pictures fed with data: only the tiles on screen are drawn, a change redraws only those whose data changed, and a fold moves the ones it has.
struct TileListView: ExpoSwiftUI.View {
  @ObservedObject var props: TileListProps
  @State private var tiles: [TileContent] = []
  @State private var shape: TileShape?
  @State private var position = ScrollPosition()
  @State private var reading = Reading()
  @Environment(\.pagePose) private var pose
  @Environment(\.pageReturns) private var returns
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  init(props: TileListProps) {
    self.props = props
  }

  private struct Feed: Equatable {
    let tiles: String
    let shape: String
  }

  private func take(_ feed: Feed) {
    guard let nextShape = try? JSONDecoder().decode(TileShape.self, from: Data(feed.shape.utf8)),
      let next = try? JSONDecoder().decode([TileContent].self, from: Data(feed.tiles.utf8))
    else { return }
    if shape == nil { reading.begin() }
    let before = grid
    settle(before)
    reading.place = reading.place?.kept(in: next)
    // A tile or a few that come or go move; another list altogether stands there at once.
    let few = !tiles.isEmpty && !next.isEmpty && abs(tiles.count - next.count) <= 12
    withAnimation(few && !reduceMotion ? .smooth(duration: 0.3) : nil) {
      tiles = next
      shape = nextShape
    }
    if grid != before { reading.folded = CACurrentMediaTime() }
    if !reading.moves, reading.phase != .animating { hold() }
  }

  // The strip beside the page is margin enough.
  private var margins: EdgeInsets {
    EdgeInsets(top: 0, leading: max(10, pose?.insets.leading ?? 0), bottom: 20, trailing: max(10, pose?.insets.trailing ?? 0))
  }

  private var grid: TileGrid? {
    guard let shape, let pose, !tiles.isEmpty else { return nil }
    return TileGrid(shape, tiles: tiles.count, wide: pose.wide, width: pose.width - margins.leading - margins.trailing)
  }

  // Where the grid stands, however it was scrolled there. One too short to reach its place still has it.
  private func settle(_ grid: TileGrid?) {
    guard let grid, !reading.moves, !reading.folding else { return }
    // What moves it without a finger is a way to its start.
    if reading.phase == .animating { return reading.place = nil }
    if let place = reading.place, abs(min(grid.top(place), max(reading.stand.end, 0)) - reading.stand.y) < 1 { return }
    reading.place = grid.place(reading.stand.y, in: tiles)
  }

  // Back to where the reader left it, but never from under a finger.
  private func hold() {
    guard let grid, !reading.held else { return }
    if let place = reading.place { position.scrollTo(y: grid.top(place)) } else { position.scrollTo(edge: .top) }
  }

  var body: some View {
    ScrollView {
      if let grid {
        LazyVGrid(columns: Array(repeating: GridItem(.fixed(grid.tile.width), spacing: TileGrid.gap), count: grid.columns), spacing: TileGrid.gap) {
          ForEach(grid.cells(tiles)) { cell in
            Group { if let tile = cell.tile { view(tile) } else { Color.clear } }
              .frame(width: grid.tile.width, height: grid.tile.height)
          }
        }
        .overlay(alignment: .topLeading) { if let lead = grid.lead { view(tiles[0]).frame(width: lead.width, height: lead.height).accessibilitySortPriority(1) } }
        .background { TopTap(leads: pose?.across != false).allowsHitTesting(false) }
        // It takes the width it is given: asking for its own would push the page aside.
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
      }
    }
    .contentMargins(.all, margins, for: .scrollContent)
    .ignoresSafeArea(.container, edges: .horizontal)
    .scrollIndicators(.hidden)
    .scrollPosition($position)
    .onScrollPhaseChange { reading.phase = $1 }
    .onScrollGeometryChange(for: Reading.Stand.self) {
      let above = $0.contentInsets.top
      return Reading.Stand(y: $0.contentOffset.y + above, end: $0.contentSize.height + above + $0.contentInsets.bottom - $0.containerSize.height)
    } action: { _, stand in
      reading.stand = stand
      if reading.moves { reading.place = grid?.place(stand.y, in: tiles) }
    }
    .onChange(of: grid) { before, _ in
      settle(before)
      reading.folded = CACurrentMediaTime()
      // A fold ends a glide.
      if !reading.held { reading.phase = .idle }
      hold()
    }
    .onChange(of: returns) {
      reading.place = nil
      withAnimation(reduceMotion ? nil : .default) { position.scrollTo(edge: .top) }
    }
    .environment(\.itemLost, ItemLost { [props] in props.onLost(["id": $0, "picture": $1]) })
    .onChange(of: Feed(tiles: props.tiles, shape: props.shape), initial: true) { take($1) }
  }

  private func view(_ tile: TileContent) -> some View {
    TileView(tile: tile, accent: accent, send: send).equatable().environment(\.itemId, tile.id)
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

extension EnvironmentValues {
  // Where the page around a list opens an item out of its tile, by the item's id.
  @Entry public var tileZoom: Namespace.ID? = nil
}

private struct TileView: View, Equatable {
  let tile: TileContent
  let accent: Color
  let send: TileSend

  private static let shape = RoundedRectangle(cornerRadius: 20, style: .continuous)

  var body: some View {
    Button { send.open(tile.id) } label: { PictureFace(content: tile, tint: accent).clipShape(Self.shape) }
      .buttonStyle(TilePress())
      .contentShape([.interaction, .accessibility, .contextMenuPreview], Self.shape)
      .contextMenu { ActButtons(acts: tile.acts ?? [], send: send.act) }
      .accessibilityLabel(tile.label ?? tile.title)
      .disabled(tile.pending == true)
      .modifier(TileSource(id: tile.id, shape: Self.shape))
  }

  static func == (one: TileView, other: TileView) -> Bool { one.tile == other.tile && one.accent == other.accent }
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

  private var badge: (ink: Color, ground: Color) {
    if content.tone == "error" { return (.white, .broken) }
    return content.fresh == true ? (Color(uiColor: .systemBackground), tint) : (.primary, Self.ground)
  }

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
          .foregroundStyle(badge.ink)
          .background(badge.ground, in: .capsule)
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
      if mark.kind == .logo || mark.source == nil {
        words
      } else {
        // Plain while its picture is on its way, so only one without a picture says its title.
        MarkPicture(mark: mark, fill: true, strength: faded ? 0.3 : 1) { if $0 { words } }
      }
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
