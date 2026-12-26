import SwiftUI

// iOS's own paging counts a flick from where the row would coast to, so a page brought back at normal speed goes one too far. This counts from where the finger left it: on to the page a flick points to, else to the nearest.
private struct FingerPaging: ScrollTargetBehavior {
  // In pages: where the row is, where the finger took it, and the farthest it went from there. Nothing is drawn from them.
  final class Row {
    var at: CGFloat = 0
    var from: CGFloat = 0
    var farthest: CGFloat = 0
  }

  let row: Row

  func updateTarget(_ target: inout ScrollTarget, context: TargetContext) {
    let width = context.containerSize.width
    // Read from right to left the flick alone is told mirrored.
    let flick = context.velocity.dx * (context.layoutDirection == .rightToLeft ? -1 : 1)
    // Still, or sent by the app, it is already told where to stand.
    guard width > 0, flick != 0 else { return PagingScrollTargetBehavior().updateTarget(&target, context: context) }
    // Brought back past where it began, only half a page more is meant for the next.
    let past = (row.farthest - row.from) * (row.at - row.from) < 0
    let page = row.at.rounded(past || abs(flick) < 0.2 ? .toNearestOrAwayFromZero : flick > 0 ? .up : .down)
    target.rect.origin.x = min(max(page * width, 0), context.contentSize.width - width)
  }
}

private struct PagesByFinger: ViewModifier {
  @State private var row = FingerPaging.Row()

  func body(content: Content) -> some View {
    content
      .scrollTargetBehavior(FingerPaging(row: row))
      .onScrollPhaseChange { _, phase in if phase == .interacting { (row.from, row.farthest) = (row.at, row.at) } }
      .onScrollGeometryChange(for: CGFloat.self) { $0.contentOffset.x / max($0.containerSize.width, 1) } action: { _, at in
        row.at = at
        if abs(at - row.from) > abs(row.farthest - row.from) { row.farthest = at }
      }
  }
}

extension View {
  // A row of pages as wide as itself, landing where the finger left them.
  public func pagesByFinger() -> some View { modifier(PagesByFinger()) }
}
