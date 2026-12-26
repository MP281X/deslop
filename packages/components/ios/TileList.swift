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
  var copyLink: String?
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
    // The middle of what shows between its slants, as shares of the box.
    let centre: Point
    // Clockwise from the top left, as shares of the box.
    let corners: [Point]
    // How far a mark stands from its right and top to clear the slants, as shares of it.
    let mark: Point

    // A panel without slants, its mark 8 clear of the corner.
    static func straight(_ size: CGSize) -> Panel {
      Panel(
        box: Box(x: 0, y: 0, width: 1, height: 1),
        centre: Point(x: 0.5, y: 0.5),
        corners: [Point(x: 0, y: 0), Point(x: 1, y: 0), Point(x: 1, y: 1), Point(x: 0, y: 1)],
        mark: Point(x: 8 / max(size.width, 1), y: 8 / max(size.height, 1)))
    }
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
  @Environment(\.tileShown) private var shown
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
    guard !reading.late, let nextShape = TileShape(prop: props.shape), let next = [TileContent](prop: props.tiles) else { return }
    // Tiles with no title only stand for those on their way: where they stood says nothing.
    let begins = tiles.first?.title.isEmpty != false && next.first?.title.isEmpty == false
    if begins { reading.begin() }
    let after = grid(of: next, in: nextShape)
    reading.place = reading.place.flatMap { place in
      if !begins, !stands(place), let grid, let after { grid.held(place, to: listed(next), in: after) } else { kept(place, in: next) }
    }
    // The others close up where the person deleted one.
    let deleted = !begins && tiles.contains { tile in tile.pending == true && !next.contains { $0.id == tile.id } }
    Motion.change(moves: deleted) {
      tiles = next
      shape = nextShape
      base = after.map(top) ?? 0
    }
    hold()
  }

  private static let stride: CGFloat = 200

  // Half open on a table the first stands above the hinge, and the list below it holds the others.
  private var tabletop: Bool { pose?.tabletop == true }
  private func listed(_ tiles: [TileContent]) -> [TileContent] { tabletop ? Array(tiles.dropFirst()) : tiles }

  // A place in the tile that stands above the hinge waits for it to come back, with the list below it at its start.
  private func kept(_ place: TileGrid.Place, in tiles: [TileContent]) -> TileGrid.Place {
    tabletop && place.id == tiles.first?.id ? place : place.kept(in: listed(tiles))
  }
  private func stands(_ place: TileGrid.Place) -> Bool { tabletop && place.id == tiles.first?.id }
  private func top(_ grid: TileGrid) -> CGFloat {
    reading.place.map { tabletop && $0.id == tiles.first?.id ? 0 : grid.top($0) } ?? 0
  }

  // A manga's page runs from edge to edge but for the strip beside it, and to the very top where the bar is beside it. A wall stands a little in from them.
  private func margins(_ shape: TileShape) -> EdgeInsets {
    let edge: CGFloat = shape.pages == nil ? 10 : 0
    return EdgeInsets(
      top: pose?.across == false ? edge : 0, leading: (pose?.insets.leading ?? 0) + edge, bottom: 20,
      trailing: (pose?.insets.trailing ?? 0) + edge)
  }

  private var grid: TileGrid? { shape.flatMap { grid(of: tiles, in: $0) } }

  private func grid(of tiles: [TileContent], in shape: TileShape) -> TileGrid? {
    guard let whole = whole(of: tiles, in: shape) else { return nil }
    return tabletop ? whole.rest(width: width(shape)) : whole
  }

  private func whole(of tiles: [TileContent], in shape: TileShape) -> TileGrid? {
    guard pose != nil, !tiles.isEmpty else { return nil }
    return TileGrid(shape, tiles: tiles.count, width: width(shape))
  }

  private func width(_ shape: TileShape) -> CGFloat {
    let margins = margins(shape)
    return (pose?.width ?? 0) - margins.leading - margins.trailing
  }

  // Back to where the reader left it.
  private func hold() {
    guard let grid else { return }
    let top = top(grid)
    base = top
    step = Int(top / Self.stride)
    if reading.place == nil { position.scrollTo(edge: .top) } else { position.scrollTo(y: top) }
  }

  // Brings the tile of the item shown over the list into sight.
  private func reveal() {
    guard let grid, let at = listed(tiles).firstIndex(where: { $0.id == shown }), at < grid.frames.count else { return }
    let tile = grid.frames[at]
    let screen = (pose?.height ?? 0) / (tabletop ? 2 : 1)
    let from = min(top(grid), max(grid.height - screen, 0))
    guard tile.maxY < from || tile.minY > from + screen else { return }
    reading.place = grid.place(max(tile.minY - 20, 0), in: listed(tiles))
    hold()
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
    return zip(listed(tiles), grid.frames).enumerated().compactMap { at, item in
      item.1.maxY > from && item.1.minY < to ? Drawn(tile: item.0, frame: item.1, panel: grid.panels.isEmpty ? nil : grid.panels[at], at: at) : nil
    }
  }

  var body: some View {
    HingeStage { lead } rest: { list } regular: { list }
      // A manga's page is dark in both appearances, as its reader is.
      .background(manga && tabletop ? Color.black : .clear)
      .environment(\.colorScheme, manga ? .dark : scheme)
      .environment(\.itemLost, ItemLost { [props] in props.onLost(["id": $0, "picture": $1, "gone": $2]) })
      .onChange(of: Feed(tiles: props.tiles, shape: props.shape), initial: true) { take() }
  }

  private var manga: Bool { shape?.pages != nil }

  // A picture stands whole where each has its own shape.
  @ViewBuilder
  private var lead: some View {
    if let shape, let first = tiles.first, let frame = whole(of: tiles, in: shape)?.frames.first {
      Group {
        let tile = view(Drawn(tile: first, frame: frame, panel: manga ? .straight(frame.size) : nil, at: 0))
        if manga {
          tile
        } else {
          tile.aspectRatio(frame.width / max(frame.height, 1), contentMode: .fit)
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .padding(.horizontal, 10)
      .padding(.vertical, 8)
    }
  }

  private var list: some View {
    ScrollView {
      if let grid {
        ZStack(alignment: .topLeading) {
          (manga ? Color.black : .clear).frame(height: grid.height).transaction { $0.animation = nil }
          // Each keeps its place in the page as it goes on and off screen, and as a fold moves it.
          ForEach(drawn(grid)) { item in
            view(item)
              .hingeSecondHalf(byMiddle: true)
              .modifier(TileStand(frame: item.frame.offsetBy(dx: 0, dy: -base), base: base))
              .accessibilitySortPriority(-Double(item.at))
          }
        }
        .background { TopTap(leads: pose?.across != false).allowsHitTesting(false) }
        // It takes the width it is given: asking for its own would push the page aside.
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
      }
    }
    .hingePage(fold: pose?.fold, leading: pose?.insets.leading ?? 0, trailing: pose?.insets.trailing ?? 0)
    .contentMargins(.all, shape.map(margins) ?? EdgeInsets(), for: .scrollContent)
    .ignoresSafeArea(.container, edges: pose?.across == false ? [.horizontal, .top] : .horizontal)
    // Among hundreds of numbers its handle finds one quickly.
    .scrollIndicators(manga ? .automatic : .hidden)
    .scrollPosition($position)
    // On and off the table it is a new list among other tiles, and one that went under a finger never said it came to rest.
    .onAppear {
      reading.phase = .idle
      reading.place = reading.place.map { kept($0, in: tiles) }
      hold()
      reveal()
      if reading.late { take() }
    }
    .onScrollPhaseChange { before, phase in
      reading.phase = phase
      defer { if phase == .idle, reading.late { take() } }
      // Something else than a finger moved it, such as a tap on the clock. One too short to reach its place still has it.
      guard before == .animating, phase == .idle, let grid else { return }
      let kept = min(top(grid), max(reading.stand.end, 0))
      if abs(kept - reading.stand.y) > 1 { reading.place = grid.place(reading.stand.y, in: listed(tiles)) }
    }
    .onScrollGeometryChange(for: Reading.Stand.self) {
      let above = $0.contentInsets.top
      return Reading.Stand(y: $0.contentOffset.y + above, end: $0.contentSize.height + above + $0.contentInsets.bottom - $0.containerSize.height)
    } action: { _, stand in
      reading.stand = stand
      if reading.moves { reading.place = grid?.place(stand.y, in: listed(tiles)) }
    }
    .onScrollGeometryChange(for: Int.self) { Int(($0.contentOffset.y + $0.contentInsets.top) / Self.stride) } action: { step = $1 }
    .onChange(of: grid) {
      // A fold ends a glide, but never pulls the grid from under a finger.
      if reading.held { return }
      reading.phase = .idle
      hold()
      reveal()
      if reading.late { take() }
    }
    .onChange(of: shown, reveal)
    .onChange(of: returns) {
      reading.place = nil
      // From far down it glides over the first lines alone, or it would rush past tiles whose pictures are not there yet.
      let near = pose?.height ?? 0
      if reading.stand.y > near { position.scrollTo(y: near) }
      DispatchQueue.main.async { Motion.change(moves: true) { position.scrollTo(edge: .top) } }
    }
  }

  private func view(_ item: Drawn) -> some View {
    // A manga's first stands in the round corner of the screen.
    let inset: CGFloat = item.at == 0 && manga && !tabletop ? 16 : 8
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

  nonisolated var animatableData: CGRect.AnimatableData {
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

public struct CopyLinkButton: View {
  let link: String?

  public init(_ link: String?) { self.link = link }

  public var body: some View {
    if let link {
      Button("Copy link", systemImage: "link") { UIPasteboard.general.string = link }
    }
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

extension EnvironmentValues {
  // Where the page around a list opens an item out of its tile, by the item's id.
  @Entry public var tileZoom: Namespace.ID? = nil
  // The item it shows, whose tile the list keeps in sight for the way back.
  @Entry public var tileShown = ""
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
      .contextMenu {
        CopyLinkButton(tile.copyLink)
        ActButtons(acts: tile.acts ?? [], send: send.act)
      }
      .accessibilityLabel(tile.label ?? tile.title)
      .disabled(tile.pending == true)
      .accessibilityHidden(tile.title.isEmpty && tile.label == nil)
      .modifier(TileSource(id: tile.id))
      .modifier(Late(waits: tile.title.isEmpty))
  }

  nonisolated static func == (one: TileView, other: TileView) -> Bool { one.tile == other.tile && one.accent == other.accent && one.outline == other.outline && one.mark == other.mark }
}

// What stands for something on its way shows after a moment, as on the web, so an answer already here comes without it.
public struct Late: ViewModifier {
  let waits: Bool
  @State private var due = false

  public init(waits: Bool) {
    self.waits = waits
  }

  public func body(content: Content) -> some View {
    content.opacity(waits && !due ? 0 : 1).task(id: waits) {
      guard waits else { return }
      try? await Task.sleep(for: .milliseconds(150))
      due = true
    }
  }
}

private struct TileSource: ViewModifier {
  let id: String
  @Environment(\.tileZoom) private var space

  func body(content: Content) -> some View {
    if let space { content.matchedTransitionSource(id: id, in: space) { $0.clipShape(.tile) } } else { content }
  }
}

// A picture over its whole tile, or what it is where there is none, with what stands on it.
private struct PictureFace: View {
  let content: TileContent
  let tint: Color
  let outline: TileOutline
  let mark: CGPoint

  private var faded: Bool { content.dimmed == true || content.pending == true }

  // What stands on a picture brings its own ground, as the picture may be of any colour.
  private var badge: (ink: Color, ground: AnyShapeStyle) {
    if content.tone == "error" { return (.white, AnyShapeStyle(Color.broken)) }
    return content.fresh == true ? (Color(uiColor: .systemBackground), AnyShapeStyle(tint)) : (.primary, AnyShapeStyle(.thickMaterial))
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
          .padding(.horizontal, outline.isSlanted ? 10 : 7).padding(.vertical, outline.isSlanted ? 4 : 2)
          .foregroundStyle(badge.ink)
          .background(badge.ground, in: .capsule)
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
    if let mark = content.mark, mark.kind == .picture, mark.source != nil {
      MarkPicture(mark: mark, fill: true, upright: outline.isSlanted, strength: faded ? 0.3 : 1) {
        if $0 { words } else { centred(ProgressView().tint(.secondary)) }
      }
    } else if outline.isSlanted {
      // Its number says which it is.
      centred(Image(systemName: content.mark?.symbol ?? "photo").font(.title2).foregroundStyle(.secondary))
    } else {
      words
    }
  }

  // In the middle of what the slants leave of it.
  private func centred(_ sign: some View) -> some View {
    sign.frame(maxWidth: .infinity, maxHeight: .infinity).visualEffect { [centre = outline.centre] in
      $0.offset(x: (centre.x - 0.5) * $1.size.width, y: (centre.y - 0.5) * $1.size.height)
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
