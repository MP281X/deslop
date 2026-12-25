import SwiftUI

// The corners and weights drawn by hand, once for every app; sheets, bars, buttons and what glass stands on keep the system's own.
public extension Shape where Self == RoundedRectangle {
  static var tile: Self { rounded(20) }
  // The tile that leads the others.
  static var lead: Self { rounded(26) }
  // What stands above the hinge of a half-open Duo.
  static var stage: Self { rounded(28) }
  // A tile opened, or a card over the page.
  static var opened: Self { rounded(32) }
  // A picture shown whole on its page.
  static var picture: Self { rounded(14) }
  // A small picture, or the line of words that will come.
  static var small: Self { rounded(6) }
  // As iOS rounds an app's icon, by its side.
  static func icon(_ side: CGFloat) -> Self { rounded(side * 0.235) }

  private static func rounded(_ radius: CGFloat) -> Self { RoundedRectangle(cornerRadius: radius, style: .continuous) }
}

public extension Font {
  // A number that is what the page is about, as large as its place lets it be.
  static func figure(_ size: CGFloat) -> Font { .system(size: size, weight: .semibold) }
  // A symbol or a word that goes with one.
  static func beside(_ size: CGFloat) -> Font { .system(size: size, weight: .medium) }
}
