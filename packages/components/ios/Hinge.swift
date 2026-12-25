import SwiftUI

// Where the active horizontal hinge divides a view when the Duo stands half open on a table: the room above it, the crease itself and the room below.
// Uses UIKit/SwiftUI's active `.division` reserved region directly (never raw hinge angles), so vertical folds and devices without a hinge never trigger a split.
public struct Crease: Equatable, Sendable {
  public let top: CGFloat
  public let gap: CGFloat
  public let bottom: CGFloat

  // Clear of the crease, only while the inner screen is open and the system reports an active horizontal division across the view.
  public static func horizontal(in room: GeometryProxy, open: Bool = true) -> Crease? {
    guard open, room.size.height > 200 else { return nil }
    guard let region = room.reservedRegions(kind: .division).first,
      region.frame.width > region.frame.height
    else { return nil }
    let band = max(region.frame.height, 12)
    let top = max(min(region.frame.minY, region.frame.midY - band / 2), 0)
    let foot = min(max(region.frame.maxY, region.frame.midY + band / 2), room.size.height)
    let bottom = max(room.size.height - foot, 0)
    guard top >= 100, bottom >= 100 else { return nil }
    return Crease(top: top, gap: max(room.size.height - top - bottom, 0), bottom: bottom)
  }
}

// Cuts a half only at the hinge, so a list still runs under the bars at the screen's own edges.
private struct CreaseClip: Shape {
  let edge: VerticalEdge

  func path(in rect: CGRect) -> Path {
    Path(CGRect(x: rect.minX - 1000, y: edge == .top ? rect.minY : rect.minY - 1000, width: rect.width + 2000, height: rect.height + 1000))
  }
}

// One shared tabletop layout: half open on a table, one big thing stands above the hinge and the rest below it, with nothing across the crease.
// Always uses one GeometryReader so vertical folds keep view identity and never rebuild the page.
public struct HingeStage<Stage: View, Rest: View, Regular: View>: View {
  @ViewBuilder let stage: () -> Stage
  @ViewBuilder let rest: () -> Rest
  @ViewBuilder let regular: () -> Regular
  @Environment(\.horizontalSizeClass) private var width

  public init(
    @ViewBuilder stage: @escaping () -> Stage,
    @ViewBuilder rest: @escaping () -> Rest,
    @ViewBuilder regular: @escaping () -> Regular
  ) {
    self.stage = stage
    self.rest = rest
    self.regular = regular
  }

  public var body: some View {
    GeometryReader { room in
      if let crease = Crease.horizontal(in: room, open: width == .regular) {
        VStack(spacing: 0) {
          stage()
            .frame(width: room.size.width, height: crease.top)
            .clipShape(CreaseClip(edge: .bottom))
          Color.clear
            .frame(height: crease.gap)
          rest()
            .frame(width: room.size.width, height: crease.bottom)
            .clipShape(CreaseClip(edge: .top))
        }
        .frame(width: room.size.width, height: room.size.height)
      } else {
        regular()
          .frame(width: room.size.width, height: room.size.height)
      }
    }
  }
}
