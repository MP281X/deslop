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

// Where the tiles stand, for each width there may be.
struct TileShape: Decodable, Equatable {
  // A manga page of slanted panels, in shares of its width.
  var pages: [Page]?
  // Each picture in its own shape.
  var walls: [Wall]?

  struct Page: Decodable, Equatable {
    // How many phones wide.
    let slabs: Int
    let panels: [Panel]
  }

  struct Panel: Decodable, Equatable {
    struct Box: Decodable, Equatable {
      let x: Double
      let y: Double
      let width: Double
      let height: Double
    }

    struct Point: Decodable, Equatable {
      let x: Double
      let y: Double
    }

    let box: Box
    // Clockwise from the top left, as shares of the box.
    let corners: [Point]
    // How far a mark stands from its right and top to clear the slants, as shares of it.
    let mark: Point
  }

  struct Wall: Decodable, Equatable {
    let columns: Int
    // Between two tiles, in column widths as its boxes are.
    let gap: Double
    let boxes: [Box]
  }

  // In columns across and column widths down.
  struct Box: Decodable, Equatable {
    let column: Int
    let height: Double
    let span: Int
    let top: Double
  }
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

  var place: TileGrid.Place?
  // Data came while the grid moved, and waits until it stands.
  var late = false
  // How far it is scrolled, and how far it could be.
  var stand = Stand()
  var phase = ScrollPhase.idle
  var held: Bool { phase == .tracking || phase == .interacting }
  // By a finger or its glide.
  var moves: Bool { held || phase == .decelerating }

  struct Stand: Equatable {
    var y: CGFloat = 0
    var end: CGFloat = 0
  }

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
  // How far it is scrolled, in steps: only the tiles about there are drawn.
  @State private var step = 0
  // Where it was last put back to, which the tiles stand from: what a tap moves then moves on the screen, however far the page jumps under it.
  @State private var base: CGFloat = 0
  @Environment(\.pagePose) private var pose
  @Environment(\.pageReturns) private var returns
  @Environment(\.colorScheme) private var scheme

  init(props: TileListProps) {
    self.props = props
  }

  private struct Feed: Equatable {
    let tiles: String
    let shape: String
  }

  private func take() {
    // Tiles that come or go would move the page under a finger.
    reading.late = reading.phase != .idle
    guard !reading.late, let nextShape = try? JSONDecoder().decode(TileShape.self, from: Data(props.shape.utf8)),
      let next = try? JSONDecoder().decode([TileContent].self, from: Data(props.tiles.utf8))
    else { return }
    // Tiles with no title only stand for those on their way: where they stood says nothing.
    let begins = tiles.first?.title.isEmpty != false && next.first?.title.isEmpty == false
    if begins { reading.begin() }
    let after = grid(of: next, in: nextShape)
    reading.place = reading.place.flatMap { place in
      if !begins, nextShape.walls != nil, let grid, let after { grid.held(place, to: next, in: after) } else { place.kept(in: next) }
    }
    // The others close up where the person deleted one.
    let deleted = !begins && tiles.contains { tile in tile.pending == true && !next.contains { $0.id == tile.id } }
    Motion.change(moves: deleted) {
      tiles = next
      shape = nextShape
      base = after.flatMap { reading.place.map($0.top) } ?? 0
    }
    hold()
  }

  private static let stride: CGFloat = 200

  // From edge to edge but for the strip beside the page, and to the very top where the bar is beside it.
  private var margins: EdgeInsets {
    EdgeInsets(top: 0, leading: pose?.insets.leading ?? 0, bottom: 20, trailing: pose?.insets.trailing ?? 0)
  }

  private var grid: TileGrid? { shape.flatMap { grid(of: tiles, in: $0) } }

  private func grid(of tiles: [TileContent], in shape: TileShape) -> TileGrid? {
    guard let pose, !tiles.isEmpty else { return nil }
    return TileGrid(shape, tiles: tiles.count, width: pose.width - margins.leading - margins.trailing)
  }

  // Back to where the reader left it.
  private func hold() {
    guard let grid else { return }
    let top = reading.place.map(grid.top) ?? 0
    base = top
    step = Int(top / Self.stride)
    if reading.place == nil { position.scrollTo(edge: .top) } else { position.scrollTo(y: top) }
  }

  private struct Drawn: Identifiable {
    let tile: TileContent
    let frame: CGRect
    let panel: TileShape.Panel?
    let at: Int
    var id: String { tile.id }
  }

  // The tiles in view and about half a screen around it.
  private func drawn(_ grid: TileGrid) -> [Drawn] {
    let screen = pose?.height ?? 0
    let from = CGFloat(step) * Self.stride - screen / 2
    let to = CGFloat(step + 1) * Self.stride + screen * 1.5
    return zip(tiles, grid.frames).enumerated().compactMap { at, item in
      item.1.maxY > from && item.1.minY < to ? Drawn(tile: item.0, frame: item.1, panel: grid.panels.isEmpty ? nil : grid.panels[at], at: at) : nil
    }
  }

  var body: some View {
    ScrollView {
      if let grid {
        ZStack(alignment: .topLeading) {
          (grid.panels.isEmpty ? Color.clear : Color.black).frame(height: grid.height).transaction { $0.animation = nil }
          // Each keeps its place in the page as it goes on and off screen, and as a fold moves it.
          ForEach(drawn(grid)) { item in
            view(item)
              .modifier(TileStand(frame: item.frame.offsetBy(dx: 0, dy: -base), base: base))
              .accessibilitySortPriority(-Double(item.at))
          }
        }
        // A manga's page is dark in both appearances, as its reader is.
        .environment(\.colorScheme, grid.panels.isEmpty ? scheme : .dark)
        .background { TopTap(leads: pose?.across != false).allowsHitTesting(false) }
        // It takes the width it is given: asking for its own would push the page aside.
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
      }
    }
    .contentMargins(.all, margins, for: .scrollContent)
    .ignoresSafeArea(.container, edges: pose?.across == false ? [.horizontal, .top] : .horizontal)
    // Among hundreds of numbers its handle finds one quickly.
    .scrollIndicators(shape?.pages == nil ? .hidden : .automatic)
    .scrollPosition($position)
    .onScrollPhaseChange { before, phase in
      reading.phase = phase
      defer { if phase == .idle, reading.late { take() } }
      // Something else than a finger moved it, such as a tap on the clock. One too short to reach its place still has it.
      guard before == .animating, phase == .idle, let grid else { return }
      let kept = min(reading.place.map(grid.top) ?? 0, max(reading.stand.end, 0))
      if abs(kept - reading.stand.y) > 1 { reading.place = grid.place(reading.stand.y, in: tiles) }
    }
    .onScrollGeometryChange(for: Reading.Stand.self) {
      let above = $0.contentInsets.top
      return Reading.Stand(y: $0.contentOffset.y + above, end: $0.contentSize.height + above + $0.contentInsets.bottom - $0.containerSize.height)
    } action: { _, stand in
      reading.stand = stand
      if reading.moves { reading.place = grid?.place(stand.y, in: tiles) }
    }
    .onScrollGeometryChange(for: Int.self) { Int(($0.contentOffset.y + $0.contentInsets.top) / Self.stride) } action: { step = $1 }
    .onChange(of: grid) {
      // A fold ends a glide, but never pulls the grid from under a finger.
      if reading.held { return }
      reading.phase = .idle
      hold()
      if reading.late { take() }
    }
    .onChange(of: returns) {
      reading.place = nil
      // From far down it glides over the first lines alone, or it would rush past tiles whose pictures are not there yet.
      let near = pose?.height ?? 0
      if reading.stand.y > near { position.scrollTo(y: near) }
      DispatchQueue.main.async { withAnimation(Motion.still ? nil : .default) { position.scrollTo(edge: .top) } }
    }
    .environment(\.itemLost, ItemLost { [props] in props.onLost(["id": $0, "picture": $1]) })
    .onChange(of: Feed(tiles: props.tiles, shape: props.shape), initial: true) { take() }
  }

  private func view(_ item: Drawn) -> some View {
    // The first stands in the round corner of the screen.
    let inset: CGFloat = item.at == 0 ? 16 : 8
    let mark = item.panel.map {
      CGPoint(x: max($0.mark.x * item.frame.width, item.at == 0 ? inset : 0), y: max($0.mark.y * item.frame.height, item.at == 0 ? inset : 0))
    }
    return TileView(tile: item.tile, accent: accent, outline: TileOutline(item.panel), mark: mark ?? CGPoint(x: inset, y: inset), send: send)
      .equatable().environment(\.itemId, item.id)
  }

  private var accent: Color { Color(token: props.accent) ?? .primary }

  private var send: TileSend {
    TileSend(open: { [props] in props.onOpen(["selection": [$0]]) }, act: { [props] in props.onAct(["act": $0]) })
  }
}

// Puts a tile at its place, and moves it there from where it stood on the screen.
private struct TileStand: ViewModifier, Animatable {
  var frame: CGRect
  let base: CGFloat

  var animatableData: CGRect.AnimatableData {
    get { frame.animatableData }
    set { frame.animatableData = newValue }
  }

  func body(content: Content) -> some View {
    content.frame(width: frame.width, height: frame.height)
      .offset(x: frame.minX, y: base + frame.minY)
      .transaction { $0.animation = nil }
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
  let outline: TileOutline
  // Where what stands in its top corner is, from the side and the top.
  let mark: CGPoint
  let send: TileSend

  var body: some View {
    Button { send.open(tile.id) } label: { PictureFace(content: tile, tint: accent, outline: outline, mark: mark).clipShape(outline) }
      .buttonStyle(TilePress())
      .contentShape([.interaction, .accessibility, .contextMenuPreview], outline)
      .contextMenu { ActButtons(acts: tile.acts ?? [], send: send.act) }
      .accessibilityLabel(tile.label ?? tile.title)
      .disabled(tile.pending == true)
      .accessibilityHidden(tile.title.isEmpty && tile.label == nil)
      .modifier(TileSource(id: tile.id))
  }

  static func == (one: TileView, other: TileView) -> Bool { one.tile == other.tile && one.accent == other.accent && one.outline == other.outline && one.mark == other.mark }
}

private struct TileSource: ViewModifier {
  let id: String
  @Environment(\.tileZoom) private var space

  func body(content: Content) -> some View {
    if let space { content.matchedTransitionSource(id: id, in: space) } else { content }
  }
}

// A picture over its whole tile, or what it is where there is none, with what stands on it.
private struct PictureFace: View {
  let content: TileContent
  let tint: Color
  let outline: TileOutline
  let mark: CGPoint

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
      .overlay(alignment: outline.isSlanted ? .topTrailing : .topLeading) {
        if let value = content.value {
          HStack(spacing: 4) {
            if let symbol = content.symbol { Image(systemName: symbol) }
            Text(value).monospacedDigit().lineLimit(1).minimumScaleFactor(0.5)
          }
          .font(outline.isSlanted ? .subheadline.weight(.bold) : .caption.weight(.semibold))
          // Past this size a symbol and three digits no longer fit a tile.
          .dynamicTypeSize(...DynamicTypeSize.accessibility2)
          .padding(.horizontal, 7).padding(.vertical, 2)
          .foregroundStyle(badge.ink)
          .background(badge.ground, in: .rect(cornerRadius: outline.isSlanted ? 0 : 100))
          .padding(.top, mark.y).padding(outline.isSlanted ? .trailing : .leading, mark.x)
        }
      }
      .overlay {
        if let progress = content.progress {
          // A grey, which shows how far there is to go on a white page and on a black one.
          outline.foot(2, height: 7).fill(Color(uiColor: .systemGray4))
          outline.foot(min(max(progress, 0), 1), height: 7).fill(tint)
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
        MarkPicture(mark: mark, fill: true, upright: outline.isSlanted, strength: faded ? 0.3 : 1) { if $0 { words } }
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
    .padding(.top, content.value == nil ? 0 : 20 + (outline.isSlanted ? self.mark.y / 2 : 0))
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}
