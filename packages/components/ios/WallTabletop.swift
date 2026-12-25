import SwiftUI

// Tabletop layout helpers for `WallView`, kept in their own file to stay separate from `OpenedTile` and sheet work.
struct TabletopWallGrid<TileContent: View>: View {
  let tiles: [WallTile]
  @ViewBuilder let tileView: (WallTile) -> TileContent

  var body: some View {
    let rows = Self.splitRows(tiles)
    VStack(spacing: 8) {
      ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
        HStack(spacing: 8) {
          ForEach(row) { tile in
            tileView(tile)
          }
        }
      }
    }
    .padding(.horizontal, 10)
    .padding(.vertical, 8)
  }

  // Balanced rows filling the lower half below the hinge (e.g. 3 + 2 for five tiles, matching 423 A).
  static func splitRows(_ shown: [WallTile]) -> [[WallTile]] {
    let count = shown.count
    let rowCount = count <= 3 ? 1 : count <= 6 ? 2 : Int(ceil(Double(count) / 4))
    var result: [[WallTile]] = []
    var start = 0
    for row in 0..<rowCount {
      let left = count - start
      let rowsLeft = rowCount - row
      let take = (left + rowsLeft - 1) / rowsLeft
      result.append(Array(shown[start..<(start + take)]))
      start += take
    }
    return result
  }
}

// The leading tile large above the hinge: its name, its number and its last hours, as the wall below draws them.
struct TabletopLead: View {
  let tile: WallTile
  let open: () -> Void
  private var red: Bool { tile.health == .broken }

  var body: some View {
    Button(action: open) {
      Group {
        if tile.held.isEmpty, !tile.waits { GeometryReader { face($0.size) } } else { TileFace(tile: tile, leads: true) }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(red ? tile.tone : Color(uiColor: .secondarySystemGroupedBackground))
      .clipShape(.rect(cornerRadius: 28, style: .continuous))
    }
    .buttonStyle(TilePress())
    .disabled(tile.waits || tile.cells != nil && tile.dimmed)
    .accessibilityLabel(tile.waits ? "Loading" : tile.spoken)
    .modifier(Late(waits: tile.waits))
    .padding(.horizontal, 10)
    .padding(.vertical, 8)
  }

  private func face(_ room: CGSize) -> some View {
    let size = min(room.height * 0.34, 84)
    return VStack(spacing: 0) {
      HStack(spacing: 10) {
        if let mark = tile.mark.flatMap(InlinePictures.picture) {
          Image(uiImage: mark).resizable().interpolation(.none).scaledToFit()
            .frame(width: 32, height: 32).opacity(tile.dimmed ? 0.4 : 1).accessibilityHidden(true)
        } else {
          TileIcon(icon: tile.icon, side: 32).opacity(tile.dimmed ? 0.35 : 1)
        }
        Text(tile.name).font(.title3.weight(.semibold)).lineLimit(1)
        Spacer(minLength: 0)
      }
      Spacer(minLength: 0)
      if !tile.figure.isEmpty {
        VStack(spacing: 2) {
          Text(tile.figure).font(.system(size: size, weight: .semibold)).tracking(-size * 0.02)
            .foregroundStyle(red ? .white : tile.tone)
          if !tile.words.isEmpty {
            Text(tile.words).font(.title3.weight(.medium)).foregroundStyle(red ? .white.opacity(0.9) : .secondary)
          }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.4)
      }
      Spacer(minLength: 0)
      if let cells = tile.cells {
        Squares(cells: cells, hours: 24 * max(1, min(7, Int((room.width - 40) / 360))), color: tile.color.flatMap(Color.init(token:)) ?? .primary, failing: tile.health == .broken)
      } else {
        TileDay(hours: tile.hours, color: tile.color, bins: 24, onRed: red).frame(height: min(room.height * 0.22, 56))
      }
    }
    .foregroundStyle(red ? .white : .primary)
    .padding(20)
    .frame(width: room.width, height: room.height)
  }
}
