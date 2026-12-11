import ExpoModulesCore
import ExpoUI
import SwiftUI
import UIKit

final class PaneSplitProps: UIBaseViewProps {
  // Whether the detail is drawn beside the list, so the screen reads what it shows before a tap.
  var onBeside = EventDispatcher()
}

// A screen's one split, its first child the list and its second the detail. Folded, the system's split collapses to a stack: the list, the detail pushed over it. Open or half open, the system's arrangement gives the list and the detail a half each, on either side of the fold, where the split would hide the list behind a button.
struct PaneSplitView: ExpoSwiftUI.View {
  @ObservedObject var props: PaneSplitProps
  // Seeded from the screen, as the JavaScript side is, so a cold launch on the open Duo arranges both columns before the hinge reports.
  @State private var unfolded = PaneSplitView.screenUnfolded
  @Environment(\.horizontalSizeClass) private var sizeClass

  init(props: PaneSplitProps) {
    self.props = props
  }

  var body: some View {
    arranged
      .background(HingeWatch(unfolded: $unfolded))
      .onChange(of: unfolded || sizeClass == .regular, initial: true) { _, beside in
        props.onBeside(["beside": beside])
      }
  }

  @ViewBuilder
  private var arranged: some View {
#if canImport(SwiftUICore, _version: 8.0.85)
    if #available(iOS 27.1, *), unfolded {
      ArrangementView {
        NavigationStack { column(0) }
      } secondary: {
        NavigationStack { column(1) }
      }
      .arrangementViewStyle(.split)
    } else {
      columns
    }
#else
    columns
#endif
  }

  // The Duo open is 669 points across its shorter side and folded 466.
  private static var screenUnfolded: Bool {
    let size = UIScreen.main.bounds.size
    return min(size.width, size.height) >= 600
  }

  private var columns: some View {
    NavigationSplitView {
      column(0)
    } detail: {
      column(1)
    }
    .navigationSplitViewStyle(.balanced)
  }

  @ViewBuilder
  private func column(_ index: Int) -> some View {
    if let children = props.children, index < children.count {
      let view: any View = children[index].childView
      AnyView(view)
    }
  }
}

// Whether the Duo stands open or half open, from the system's hinge. A hinge interaction delivers the state it finds when it joins the hierarchy, where `onHingeChange` only tells a change: an app opened on an open Duo would otherwise draw its list alone until he folded it.
private struct HingeWatch: UIViewRepresentable {
  @Binding var unfolded: Bool

  func makeUIView(context: Context) -> UIView {
    let view = UIView()
    view.isUserInteractionEnabled = false
    if #available(iOS 27.1, *) {
      view.addInteraction(
        UIHingeInteraction { _, update in
          let open = update.hinge.map { $0.status == .fullyOpen || $0.status == .partiallyOpen } ?? false
          unfolded = open
        }
      )
    }
    return view
  }

  func updateUIView(_ view: UIView, context: Context) {}
}
