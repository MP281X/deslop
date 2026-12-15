import ExpoModulesCore
import SwiftUI
import UIKit

private func lowerKeyboard() {
  UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
}

private func editedField(in view: UIView) -> UIView? {
  if view.isFirstResponder, view is UITextField || view is UITextView { return view }
  return view.subviews.lazy.compactMap(editedField(in:)).first
}

// A tap on the window lowers the keyboard wherever it lands, beside the list, on a state drawn over it or on a row, and still reaches what it landed on; one on a field keeps the keyboard.
private final class TapAway: NSObject, UIGestureRecognizerDelegate {
  static let shared = TapAway()

  @objc func tapped() { lowerKeyboard() }

  func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    var view = touch.view
    while let current = view {
      // Let the toolbar finish its action before a change of keyboard height moves the sheet.
      if current is UINavigationBar || current is UIToolbar || current is UITextField || current is UITextView { return false }
      view = current.superview
    }
    return true
  }

  func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
    true
  }
}

private struct TapAwayInstaller: UIViewRepresentable {
  func makeUIView(context: Context) -> Installer { Installer() }
  func updateUIView(_ view: Installer, context: Context) {}

  final class Installer: UIView {
    override func didMoveToWindow() {
      super.didMoveToWindow()
      isUserInteractionEnabled = false
      guard let window, !(window.gestureRecognizers ?? []).contains(where: { $0.delegate === TapAway.shared }) else { return }
      let tap = UITapGestureRecognizer(target: TapAway.shared, action: #selector(TapAway.tapped))
      tap.cancelsTouchesInView = false
      tap.delaysTouchesEnded = false
      tap.delegate = TapAway.shared
      window.addGestureRecognizer(tap)
    }
  }
}

private var keyboardWidth: CGFloat = 0

// A button above a writing field's keyboard that lowers it, and a scroll or a tap anywhere but a field that lowers it too: the field keeps its text, and a tapped row still opens. A search field has no button, as in Apple's apps: SwiftUI gives it no keyboard toolbar, so the bottom field sits right on the keyboard. Always applied, so the list keeps its state when a field gains focus.
struct KeyboardDismiss: ViewModifier, Record {
  func body(content: Content) -> some View {
    content
      .scrollDismissesKeyboard(.interactively)
      .background(TapAwayInstaller().accessibilityHidden(true))
      .toolbar {
        ToolbarItemGroup(placement: .keyboard) {
          Spacer()
          Button(action: lowerKeyboard) {
            Image(systemName: "keyboard.chevron.compact.down")
          }
          .tint(.primary)
          .accessibilityLabel("Dismiss keyboard")
        }
      }
      // A fold changes the keyboard's width under the button laid out for the old one: the keyboard builds its accessory again.
      .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidChangeFrameNotification)) { note in
        guard let frame = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue else { return }
        defer { keyboardWidth = frame.width }
        guard keyboardWidth != 0, frame.width != keyboardWidth else { return }
        let windows = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows }.joined()
        windows.lazy.compactMap(editedField(in:)).first?.reloadInputViews()
      }
  }
}
