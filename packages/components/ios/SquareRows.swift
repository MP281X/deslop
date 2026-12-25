import SwiftUI

// A wall as rows: a mark, and its last hours as squares, a quarter of an hour each and an hour to a column. The rows share the height and stay in place; as many whole days stand beside each other as leave a square its size.
struct SquareRows: View {
  let tiles: [WallTile]
  let opened: String
  let choose: (String) -> Void
  private let side: CGFloat = 40
  private let gap: CGFloat = 14
  private let edge: CGFloat = 14

  var body: some View {
    GeometryReader { room in
      let width = room.size.width - side - gap - edge * 2
      let hours = 24 * max(1, min(7, Int(width / 280)))
      // The largest text may need more than the screen.
      ViewThatFits(in: .vertical) {
        rows(hours: hours, width: width)
        ScrollView { rows(hours: hours, width: width) }.scrollIndicators(.hidden)
      }
      .frame(width: room.size.width, height: room.size.height)
    }
  }

  private func rows(hours: Int, width: CGFloat) -> some View {
    VStack(spacing: 0) {
      ForEach(tiles) { tile in
        Button { choose(tile.id) } label: { row(tile, hours: hours, width: width) }
          .buttonStyle(TilePress())
          .disabled(tile.dimmed)
          .accessibilityLabel(tile.spoken)
          .accessibilityAddTraits(tile.id == opened ? .isSelected : [])
      }
    }
    .padding(.vertical, 8)
  }

  private func row(_ tile: WallTile, hours: Int, width: CGFloat) -> some View {
    HStack(spacing: gap) {
      if let mark = tile.mark.flatMap(InlinePictures.picture) {
        Image(uiImage: mark).resizable().interpolation(.none).scaledToFit()
          .frame(width: side, height: side).opacity(tile.dimmed ? 0.4 : 1).accessibilityHidden(true)
      }
      VStack(alignment: .leading, spacing: 4) {
        if tile.health != .fine {
          Text("\(tile.figure) \(tile.words)").font(.headline).foregroundStyle(tile.tone).lineLimit(1).minimumScaleFactor(0.7)
        }
        // As large in every row: one with words takes its height from the others.
        Color.clear.frame(height: Squares.height(width, hours: hours))
          // More hours or fewer fade in over the others, each at its own size, in rows that stand already.
          .overlay(alignment: .topLeading) {
            ZStack(alignment: .topLeading) {
              Squares(cells: tile.cells ?? "", hours: hours, color: tile.color.flatMap(Color.init(token:)) ?? .primary, failing: tile.health == .broken)
                .frame(width: width)
                .id(hours)
                .transition(.opacity)
            }
            .fixedSize()
            .geometryGroup()
            .animation(Motion.swap, value: opened)
          }
      }
    }
    .padding(.horizontal, edge)
    .padding(.vertical, 4)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background {
      RoundedRectangle(cornerRadius: 20, style: .continuous).fill(ground(tile)).padding(.horizontal, 4)
    }
    .contentShape(.rect)
  }

  private func ground(_ tile: WallTile) -> Color {
    if tile.id == opened { return Color(uiColor: .secondarySystemGroupedBackground) }
    return tile.health == .broken ? tile.tone.opacity(0.16) : .clear
  }
}

// The newest hours of a week, a character to a square as `shared/squares.ts` writes them.
// Drawn as two static halves when wide so the second day slides in as a GPU layer without redrawing squares per hinge degree.
struct Squares: View {
  let cells: String
  let hours: Int
  let color: Color
  // What failed stands back once it is over, so an app failing now is seen first; less so in light, where it would turn as pink as Gateway's own squares.
  let failing: Bool
  @Environment(\.colorScheme) private var scheme
  @Environment(\.pagePose) private var pose

  static func height(_ width: CGFloat, hours: Int) -> CGFloat { width * 3.88 / (CGFloat(hours) - 0.12) }

  var body: some View {
    let drawn = Array(cells.utf8).dropFirst((168 - hours) * 4)
    let split = hours / 2
    let sliding = pose?.wide == true && hours > 24
    HStack(spacing: 0) {
      band(drawn, columns: 0..<split)
      band(drawn, columns: split..<hours)
        .hingeSlide(active: sliding)
    }
    .aspectRatio((CGFloat(hours) - 0.12) / 3.88, contentMode: .fit)
  }

  private func band(_ drawn: ArraySlice<UInt8>, columns: Range<Int>) -> some View {
    let count = columns.count
    return Canvas { context, size in
      let pitch = size.width / CGFloat(max(count, 1))
      let start = columns.lowerBound * 4
      let end = min(columns.upperBound * 4, drawn.count)
      guard start < end else { return }
      for at in start..<end {
        let cell = drawn[drawn.startIndex + at]
        let col = at / 4 - columns.lowerBound
        let square = CGRect(x: CGFloat(col) * pitch, y: CGFloat(at % 4) * pitch, width: pitch * 0.88, height: pitch * 0.88)
        switch cell {
        // Nobody measured then.
        case UInt8(ascii: "."): continue
        case UInt8(ascii: "!"): context.fill(Path(square), with: .color(.broken.opacity(failing ? 1 : scheme == .dark ? 0.55 : 0.75)))
        case let level: context.fill(Path(square), with: .color(color.opacity(level == 48 ? 0.13 : 0.2 + 0.1 * Double(level - 48))))
        }
      }
    }
  }
}
