import DeslopComponents
import ExpoModulesCore
import ExpoUI
import SwiftUI
import UIKit

final class NotesProps: UIBaseViewProps {
  // A note is open: folded, it lies over the list.
  @Field var open = false
  // Counts the taps on the row of the note already open, which lead the note to its top.
  @Field var returns = 0
  var onOpen = EventDispatcher()
}

// The notes and the one being read: beside each other on the open Duo, and folded the note slides over its list, which a swipe brings back. Both stay as they are through a fold, so each keeps its place.
struct NotesView: ExpoSwiftUI.View {
  @ObservedObject var props: NotesProps
  @Environment(\.pagePose) private var pose
  @Environment(\.pageReturns) private var returns
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  // How far a finger has drawn the note aside.
  @State private var drawn: CGFloat = 0
  // Counts the taps on the tag shown that lead the list to its top.
  @State private var listReturns = 0
  // The list has drawn. Folded, the note's page waits for it, so the start shows the notes sooner.
  @State private var stands = false

  init(props: NotesProps) {
    self.props = props
  }

  // The list and the note, or the note's page alone while there is nothing to list.
  private var parts: [any View] { (props.children ?? []).map { $0.childView } }

  var body: some View {
    let parts = parts
    let listed = parts.count > 1
    let beside = pose?.open == true
    let covers = !listed || props.open
    GeometryReader { bounds in
      let room = bounds.size.width
      let side: CGFloat = !listed || !beside ? 0 : pose?.wide == true ? 350 : 280
      // Past the screen's own edge, under the bar beside it.
      let away = room + bounds.safeAreaInsets.trailing
      ZStack(alignment: .topLeading) {
        if listed, let list = parts.first {
          AnyView(list)
            .environment(\.pageReturns, listReturns)
            .frame(width: beside ? side : room)
            .offset(x: beside || !covers || reduceMotion ? 0 : (drawn - away) * 0.25)
            .accessibilityHidden(!beside && covers)
        }
        if beside || covers || stands, let note = parts.last {
          AnyView(note)
            .environment(\.pageReturns, props.returns)
            .frame(width: room - side)
            .gesture(BackSwipe(enabled: listed && covers && !beside, moved: { drawn = $0 }, ended: { release($0, speed: $1, away: away) }))
            .offset(x: beside ? side : covers ? drawn : reduceMotion ? 0 : away)
            .opacity(beside || covers || !reduceMotion ? 1 : 0)
            .allowsHitTesting(beside || covers)
            .accessibilityHidden(!beside && !covers)
            .accessibilityAction(.escape) { if listed, !beside { close() } }
        }
      }
      .animation(reduceMotion ? .easeInOut(duration: 0.2) : .smooth(duration: 0.35), value: covers)
    }
    .background(Color(uiColor: .systemBackground), ignoresSafeAreaEdges: .all)
    .onChange(of: props.open) { drawn = 0 }
    .task {
      try? await Task.sleep(for: .milliseconds(300))
      stands = true
    }
    // The tag already shown: folded it brings the list back, else the list goes to its top.
    .onChange(of: returns) {
      if listed, props.open, !beside { close() } else { listReturns += 1 }
    }
  }

  private func close() { props.onOpen(["selection": []]) }

  // A finger that lifts past a third of the way, or on a flick, leaves the note; any other brings it back.
  private func release(_ at: CGFloat, speed: CGFloat, away: CGFloat) {
    let leaves = speed > 500 || (at > away / 3 && speed > -200)
    withAnimation(reduceMotion ? nil : .smooth(duration: 0.25)) { drawn = leaves ? away : 0 }
    if leaves { close() }
  }
}

// A drag to the right from anywhere on the note, as the system's own back swipe: one that starts up, down or to the left scrolls, and so does one over code that was scrolled along.
private struct BackSwipe: UIGestureRecognizerRepresentable {
  let enabled: Bool
  let moved: (CGFloat) -> Void
  let ended: (CGFloat, CGFloat) -> Void

  // A picture or a link pressed first gives way once the finger moves on; a text selection does not.
  final class Pan: UIPanGestureRecognizer {
    // Where the finger came down: a slow drag has no translation yet when it is asked whether to begin.
    private(set) var start = CGPoint.zero

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
      if let touch = touches.first, state == .possible, numberOfTouches == 0 { start = touch.location(in: view) }
      super.touchesBegan(touches, with: event)
    }

    override func canBePrevented(by other: UIGestureRecognizer) -> Bool { other is UILongPressGestureRecognizer }
  }

  final class Coordinator: NSObject, UIGestureRecognizerDelegate {
    func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
      guard let pan = recognizer as? Pan, let view = pan.view else { return false }
      let at = pan.location(in: view)
      guard at.x - pan.start.x > abs(at.y - pan.start.y) else { return false }
      var under = view.hitTest(pan.start, with: nil)
      while let found = under {
        if let scroll = found as? UIScrollView, scroll.contentOffset.x > 1 { return false }
        under = found.superview
      }
      return true
    }

    func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
      other is UIPanGestureRecognizer
    }
  }

  func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

  func makeUIGestureRecognizer(context: Context) -> Pan {
    let pan = Pan()
    pan.delegate = context.coordinator
    pan.isEnabled = enabled
    return pan
  }

  // A fold mid-drag turns it off, which ends the drag.
  func updateUIGestureRecognizer(_ pan: Pan, context: Context) { pan.isEnabled = enabled }

  func handleUIGestureRecognizerAction(_ pan: Pan, context: Context) {
    // Measured on the window: the note moves under the finger.
    let at = max(pan.translation(in: pan.view?.window).x, 0)
    switch pan.state {
    case .began, .changed: moved(at)
    case .ended: ended(at, pan.velocity(in: pan.view?.window).x)
    case .cancelled, .failed: ended(0, 0)
    default: break
    }
  }
}
