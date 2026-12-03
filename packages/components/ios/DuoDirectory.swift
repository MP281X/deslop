import ExpoModulesCore
import SwiftUI
import UIKit

// SwiftUI's searchable drawer lives at the top. On the unfolded Duo the field stays below the directory.
struct DirectorySearch: ViewModifier, Record {
  @Field var prompt: String = ""
  @Field var query: String = ""
  var dispatch: EventDispatcher?
  @FocusState private var focused: Bool
  @State private var text = ""
  // Don't replace a newer keystroke with a prop that acknowledges an older one.
  @State private var edits: [String] = []

  func body(content: Content) -> some View {
    content
      .safeAreaInset(edge: .bottom, spacing: 0) {
        HStack(spacing: 8) {
          Image(systemName: "magnifyingglass").foregroundStyle(.secondary).accessibilityHidden(true)
          TextField(prompt, text: Binding(get: { text }, set: edit))
            .font(.subheadline)
            .accessibilityAddTraits(.isSearchField)
            .focused($focused)
            .submitLabel(.search)
            .onSubmit { focused = false }
          if !text.isEmpty {
            Button {
              edit("")
            } label: {
              Image(systemName: "xmark.circle.fill")
                .foregroundStyle(.secondary)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Clear search")
          }
        }
        .padding(.horizontal, 12)
        .frame(minHeight: 44)
        .glassEffect(.regular, in: .capsule)
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
      }
      .onChange(of: query, initial: true) { _, value in
        if let entered = edits.firstIndex(of: value) {
          edits.removeFirst(entered + 1)
        } else {
          edits.removeAll()
          text = value
        }
      }
  }

  private func edit(_ value: String) {
    guard value != text else { return }
    text = value
    edits.append(value)
    dispatch?(["directorySearch": ["text": value]])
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

private func decodeToolbarArtwork(_ source: String) -> UIImage? {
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
