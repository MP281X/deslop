import ExpoModulesCore
import SwiftUI
import UIKit

private func lowerKeyboard() {
  UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
}

// A search field gets no keyboard toolbar from SwiftUI, so the same glass button rides on the field's own keyboard.
private final class LowerKeyboardBar: UIView {
  init() {
    super.init(frame: CGRect(x: 0, y: 0, width: 0, height: 56))
    autoresizingMask = .flexibleWidth
    var configuration = UIButton.Configuration.glass()
    configuration.image = UIImage(systemName: "keyboard.chevron.compact.down")
    configuration.baseForegroundColor = .label
    let button = UIButton(configuration: configuration, primaryAction: UIAction { _ in lowerKeyboard() })
    button.accessibilityLabel = "Dismiss keyboard"
    button.translatesAutoresizingMaskIntoConstraints = false
    addSubview(button)
    // The bar is clear over the content beside its button: a tap there is a tap away, as on the content.
    addGestureRecognizer(UITapGestureRecognizer(target: TapAway.shared, action: #selector(TapAway.tapped)))
    NSLayoutConstraint.activate([
      button.trailingAnchor.constraint(equalTo: layoutMarginsGuide.trailingAnchor),
      button.centerYAnchor.constraint(equalTo: centerYAnchor)
    ])
  }

  required init?(coder: NSCoder) { nil }
}

private func searchField(in view: UIView) -> UISearchTextField? {
  if let field = view as? UISearchTextField, field.isFirstResponder { return field }
  return view.subviews.lazy.compactMap(searchField(in:)).first
}

private func editedField(in view: UIView) -> UIView? {
  if view.isFirstResponder, view is UITextField || view is UITextView { return view }
  return view.subviews.lazy.compactMap(editedField(in:)).first
}

// A field in a host of its own beside the sheet's list is out of the list's toolbar: the same glass button rides on its keyboard.
struct KeyboardAccessory: ViewModifier, Record {
  func body(content: Content) -> some View {
    // After the keyboard shows, when the field that asked for it has become the first responder.
    content.onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in
      let windows = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows }.joined()
      guard let field = windows.lazy.compactMap(editedField(in:)).first else { return }
      if let text = field as? UITextView, !(text.inputAccessoryView is LowerKeyboardBar) {
        text.inputAccessoryView = LowerKeyboardBar()
        text.reloadInputViews()
      } else if let text = field as? UITextField, !(text.inputAccessoryView is LowerKeyboardBar) {
        text.inputAccessoryView = LowerKeyboardBar()
        text.reloadInputViews()
      }
    }
  }
}

// A tap on the window lowers the keyboard wherever it lands, beside the list, on a state drawn over it or on a row, and still reaches what it landed on; one on a field keeps the keyboard.
private final class TapAway: NSObject, UIGestureRecognizerDelegate {
  static let shared = TapAway()

  @objc func tapped() { lowerKeyboard() }

  func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    var view = touch.view
    while let current = view {
      if current is UITextField || current is UITextView { return false }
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

// A button above the keyboard that lowers it, and a scroll or a tap anywhere but a field that lowers it too: the field keeps its text, and a tapped row still opens. Always applied, so the list keeps its state when a field gains focus.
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
      .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
        let windows = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows }.joined()
        guard let field = windows.lazy.compactMap(searchField(in:)).first, field.inputAccessoryView == nil else { return }
        field.inputAccessoryView = LowerKeyboardBar()
        field.reloadInputViews()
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

struct DuoArtwork: ViewModifier, Record {
  @Field var source: String = ""

  @ViewBuilder
  func body(content: Content) -> some View {
    if #available(iOS 27.1, *) {
      content.modifier(VerticalArtwork(source: source))
    } else {
      content
    }
  }
}

@available(iOS 27.1, *)
private struct VerticalArtwork: ViewModifier {
  let source: String
  @Environment(\.toolbarVerticalEdge) private var edge
  @State private var artwork: UIImage?

  func body(content: Content) -> some View {
    content
      .onChange(of: source, initial: true) { artwork = decodeToolbarArtwork(source) }
      .toolbar {
        if edge != nil, let artwork {
          ToolbarItem(placement: .topBarPinnedTrailing) {
            toolbarArtwork(artwork)
              .allowsHitTesting(false)
              .accessibilityHidden(true)
          }
          .axisBehavior(.verticalPreferred)
          .sharedBackgroundVisibility(.hidden)
        }
      }
  }
}

func decodeToolbarArtwork(_ source: String) -> UIImage? {
  source.split(separator: ",", maxSplits: 1).last
    .flatMap { Data(base64Encoded: String($0)) }
    .flatMap { UIImage(data: $0) }
}

private func toolbarArtwork(_ image: UIImage) -> some View {
  Image(uiImage: image)
    .renderingMode(.original)
    .resizable()
    .scaledToFit()
    .frame(width: 26, height: 26)
}

private struct ToolbarArtwork: View {
  let source: String
  @State private var image: UIImage?

  var body: some View {
    Group {
      if let image { toolbarArtwork(image) }
    }
    .frame(width: 26, height: 26)
    .onChange(of: source, initial: true) { image = decodeToolbarArtwork(source) }
  }
}

struct NativeToolbarChoice: Record {
  @Field var id: String = ""
  @Field var text: String?
  @Field var image: String?
  @Field var label: String = ""
  @Field var selected: Bool = false
  @Field var disabled: Bool = false
}

// Expo exposes placement and priority, not the preferred axis for a custom action.
struct ToolbarChoices: ViewModifier, Record {
  @Field var items: [NativeToolbarChoice] = []
  var dispatch: EventDispatcher?

  @ViewBuilder
  func body(content: Content) -> some View {
    if #available(iOS 27.1, *) {
      content.toolbar {
        ForEach(items, id: \.id) { item in
          ToolbarItem(placement: .bottomBar) {
            button(item)
          }
          .axisBehavior(.verticalPreferred)
          .visibilityPriority(.high)
        }
      }
    } else {
      content.toolbar {
        ForEach(items, id: \.id) { item in
          ToolbarItem(placement: .bottomBar) {
            button(item)
          }
        }
      }
    }
  }

  @ViewBuilder
  private func button(_ item: NativeToolbarChoice) -> some View {
    let control = Button {
      dispatch?(["toolbarChoice": item.id])
    } label: {
      Group {
        if let source = item.image {
          ToolbarArtwork(source: source)
        } else if let text = item.text {
          Text(text).font(.footnote.weight(.medium))
        }
      }
      .frame(minWidth: 44, minHeight: 44)
    }
    .accessibilityLabel(item.label)
    .accessibilityAddTraits(item.selected ? .isSelected : [])
    .disabled(item.disabled)
    .tint(Color.primary)

    if item.selected {
      control.buttonStyle(.glassProminent)
    } else {
      control
    }
  }
}
