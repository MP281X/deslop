import SwiftUI

// The house's few movements; sheets, zooms, pushes, paging and scrolling are the system's own. None of them runs for whoever asked for less motion, and under a finger nothing runs at all: what it drags is where it is.
@MainActor
public enum Motion {
  // A finger goes down, comes up or lets go.
  static var press: Animation? { still ? nil : .snappy(duration: 0.2) }
  // One thing for another in the same place.
  public static var swap: Animation? { still ? nil : .smooth(duration: 0.2) }
  // What a tap opened, closed or deleted takes its new place.
  private static var move: Animation? { still ? nil : .smooth(duration: 0.35) }

  public static var still: Bool { UIAccessibility.isReduceMotionEnabled }

  // Changes what is on screen. Only what a tap asked for moves there; data that arrived and a fold stand there at once.
  public static func change(moves: Bool, _ change: () -> Void) {
    withTransaction(moves ? .seen(move) : .still, change)
  }
}

public extension Transaction {
  // At once, whatever a view inside would do by itself.
  static var still: Transaction {
    var change = Transaction(animation: nil)
    change.disablesAnimations = true
    return change
  }
}
