import SwiftUI

// The last 24 hours of a tile as squares, a character to a quarter of an hour as `shared/squares.ts` writes them: an hour to a column, the newest at the end.
struct Squares: View {
  let cells: String
  let color: String?
  let onRed: Bool

  private func fill(_ cell: UInt8) -> Color? {
    switch cell {
    // Nobody measured then.
    case UInt8(ascii: "."): return nil
    case UInt8(ascii: "!"): return onRed ? .white : .broken
    case let level:
      let bright = level == 48 ? 0.13 : 0.2 + 0.1 * Double(level - 48)
      // On red what failed is the brightest.
      return onRed ? .white.opacity(bright * 0.6) : (color.flatMap(Color.init(token:)) ?? .primary).opacity(bright)
    }
  }

  var body: some View {
    Canvas { context, size in
      let pitch = size.width / 23.88
      for (at, cell) in cells.utf8.enumerated() {
        guard let fill = fill(cell) else { continue }
        let square = CGRect(x: CGFloat(at / 4) * pitch, y: CGFloat(at % 4) * pitch, width: pitch * 0.88, height: pitch * 0.88)
        context.fill(RoundedRectangle.icon(square.width).path(in: square), with: .color(fill))
      }
    }
    .aspectRatio(23.88 / 3.88, contentMode: .fit)
    .accessibilityHidden(true)
  }
}
