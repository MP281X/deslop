import SwiftUI
import UIKit

public extension View {
  // iOS's own way back from what a zoom opened gives up on a swipe down that starts fast, and only follows a slower one. This closes on the fast one.
  func closes(onFlick enabled: Bool = true, _ close: @escaping () -> Void) -> some View {
    gesture(FlickDown(enabled: enabled, close: close))
  }
}

private struct FlickDown: UIGestureRecognizerRepresentable {
  let enabled: Bool
  let close: () -> Void

  final class Coordinator: NSObject, UIGestureRecognizerDelegate {
    // A page read further down scrolls back up first.
    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
      sequence(first: touch.view, next: { $0?.superview }).allSatisfy {
        guard let scroll = $0 as? UIScrollView else { return true }
        return scroll.contentOffset.y <= 1 - scroll.adjustedContentInset.top
      }
    }

    // It may start on a button, and a page at its top gives under it meanwhile. Pages turned sideways and iOS's own way back, once under way, keep the swipe.
    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
      guard other is UIPanGestureRecognizer else { return true }
      return (other.view as? UIScrollView).map { $0.contentSize.width <= $0.bounds.width } ?? false
    }
  }

  func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

  func makeUIGestureRecognizer(context: Context) -> UISwipeGestureRecognizer {
    let swipe = UISwipeGestureRecognizer()
    swipe.direction = .down
    swipe.delegate = context.coordinator
    return swipe
  }

  func updateUIGestureRecognizer(_ swipe: UISwipeGestureRecognizer, context: Context) { swipe.isEnabled = enabled }

  func handleUIGestureRecognizerAction(_ swipe: UISwipeGestureRecognizer, context: Context) { close() }
}
