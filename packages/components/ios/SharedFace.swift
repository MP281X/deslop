import SwiftUI

// A tile on the wall that also shows its first further number and who shares it: under its mark, or beside it where the tile is wide.
struct SharedFace: View {
  let tile: WallTile

  var body: some View {
    GeometryReader { room in
      let size = room.size
      let wide = size.width > size.height * 1.5
      let pad = min(size.width * 0.09, size.height * 0.11, 22)
      let layout = wide ? AnyLayout(HStackLayout(spacing: pad)) : AnyLayout(VStackLayout(spacing: pad * 0.75))
      layout {
        use(tall: size.height > 180)
        // Few of them leave the rest of the height to what stands over them.
        TileShares(tile: tile).frame(maxHeight: wide ? .infinity : 40 * CGFloat(tile.parts?.count ?? 0))
      }
      .padding(pad)
      .frame(width: size.width, height: size.height)
    }
  }

  // Its day stands over its days where there is height for both.
  private func use(tall: Bool) -> some View {
    GeometryReader { room in
      let size = room.size
      VStack(spacing: 0) {
        TileIcon(icon: tile.icon, side: min(size.width * 0.4, size.height * (tall ? 0.42 : 0.5), 72)).hourValue(tile)
        Spacer(minLength: 0)
        if tall {
          TileDay(hours: tile.hours, color: tile.color, bins: size.width < 140 ? 12 : 24, onRed: false).frame(height: size.height * 0.16).hourTrack(tile)
          Spacer(minLength: 0)
        }
        if let measure = tile.measures.first {
          TileDay(hours: measure.hours, color: tile.color, bins: size.width < 100 ? 15 : 30, onRed: false)
            .frame(height: size.height * (tall ? 0.28 : 0.36))
        }
      }
      .frame(width: size.width, height: size.height)
    }
  }
}

// Who shares what a tile counts, each a mark and a bar, the most first: as many as there is height for.
struct TileShares: View {
  let tile: WallTile

  var body: some View {
    GeometryReader { room in
      let parts = tile.parts ?? []
      let count = min(parts.count, max(2, Int(room.size.height / 15)))
      let row = min(room.size.height / CGFloat(max(1, count)), 40)
      VStack(spacing: 0) {
        ForEach(Array(parts.prefix(count).enumerated()), id: \.offset) { _, part in
          HStack(spacing: row * 0.25) {
            if let icon = part.icon { TileIcon(icon: icon, side: row * 0.7) }
            ShareBar(share: part.share, color: part.color ?? tile.color).frame(height: min(row * 0.22, 8))
          }
          .frame(height: row)
        }
      }
      .frame(width: room.size.width, height: room.size.height)
    }
    .accessibilityHidden(true)
  }
}

// How much of a whole one of them took.
struct ShareBar: View {
  let share: Double
  let color: String?

  var body: some View {
    Capsule().fill(Color(uiColor: .tertiarySystemFill))
      .overlay {
        GeometryReader { room in
          Capsule().fill(color.flatMap(Color.init(token:)) ?? .primary)
            .frame(width: share > 0 ? max(room.size.height, room.size.width * share) : 0)
        }
      }
  }
}

// A symbol on the corner of a mark, cut out of what stands around it.
struct TileBadge: View {
  let symbol: String
  let side: CGFloat

  var body: some View {
    Image(systemName: symbol).font(.beside(side * 0.28)).foregroundStyle(.white)
      .frame(width: side * 0.56, height: side * 0.56)
      .background(Color(white: 0.27), in: .circle)
      .overlay { Circle().strokeBorder(Color(uiColor: .secondarySystemGroupedBackground), lineWidth: 1.5) }
      .offset(x: side * 0.24, y: side * 0.2)
      .accessibilityHidden(true)
  }
}
