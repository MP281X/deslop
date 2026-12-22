import SwiftUI
import UIKit

// Takes a queued share back.
typealias ShareUndo = @MainActor () async throws -> Void

// What the card shows of the shared item: its picture once read, its title and where it came from.
struct SharePreview: Equatable {
  var title: String
  var source: String
  var picture: UIImage?
  // Drawn while there is no picture.
  let symbol: String
}

extension AppInks {
  static let stash = AppInks(accent: Color(light: "#4b5a32", dark: "#9fae84"))
}

// One share from the sheet's opening until Stash has it.
@MainActor @Observable
final class SharedPost {
  private(set) var phase = SharePhase.reading(slow: false)
  private(set) var preview: SharePreview
  // Closed while the share was still being copied out of the app that shared it: the sheet leaves once it is queued.
  private var leaving: Date?
  private var undoing: ShareUndo?
  private var undone = false
  private var copying: Task<ShareUndo, Error>?
  private let detail: (@escaping @MainActor (SharePreview) -> Void) async -> Void
  private let queue: () async throws -> ShareUndo

  init(
    preview: SharePreview, detail: @escaping (@escaping @MainActor (SharePreview) -> Void) async -> Void,
    queue: @escaping () async throws -> ShareUndo
  ) {
    self.preview = preview
    self.detail = detail
    self.queue = queue
  }

  // The card fills in as more of the item is read: its address first, then its title and its picture.
  func show() async { await detail { self.preview = $0 } }

  func save() async {
    let waiting = Task {
      try await Task.sleep(for: .seconds(6))
      if case .reading = phase { phase = .reading(slow: true) }
    }
    defer { waiting.cancel() }
    let copying = Task { try await queue() }
    self.copying = copying
    do {
      let undo = try await withTaskCancellationHandler { try await copying.value } onCancel: { copying.cancel() }
      undoing = undo
      // Undone while it was still being copied, but queued before the copy could stop.
      if undone { await giveBack(undo) } else { phase = .added("Saved", tone: nil) }
    } catch {
      if undone {
        // It never left the app that shared it.
        phase = .undone(kept: nil)
      } else if !(error is CancellationError) {
        phase = .failed(error.localizedDescription, again: false)
      }
    }
  }

  func takeBack() async {
    undone = true
    phase = .undoing
    // While it is still being copied, `save` says how that ended.
    if let undoing { await giveBack(undoing) } else { copying?.cancel() }
  }

  // Undone is said only once Stash no longer has the share.
  private func giveBack(_ undo: ShareUndo) async {
    do {
      try await undo()
      phase = .undone(kept: nil)
    } catch {
      // Stash still has it, so the app that shared hears of a success, and the card stays to say so even when it was asked to close.
      undone = false
      leaving = nil
      phase = .failed(error.localizedDescription, again: false)
    }
  }

  // Whether Stash has the share or will, so the app that shared hears of a success.
  var kept: Bool { undoing != nil && !undone }

  // Whether the sheet may go now. One still copying the share stays until it is queued, unless that takes too long.
  func close() -> Bool {
    if case .reading = phase {
      let asked = leaving ?? .now
      leaving = asked
      return asked.timeIntervalSinceNow < -5
    }
    return true
  }

  var left: Bool { leaving != nil && kept }
}

// What Stash shows in the share sheet: the post itself, and one line that says where it stands.
struct ShareSheet: View {
  @State var post: SharedPost
  let finish: (Bool) -> Void
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    ShareCard(
      phase: post.phase, reading: "Saving", inks: .stash, undo: { await post.takeBack() }, again: {},
      close: {
        if post.close() { finish(post.kept) }
      }
    ) {
      item(post.preview)
    }
    .animation(reduceMotion ? nil : .smooth(duration: 0.3), value: post.preview)
    .onChange(of: post.left) { finish(true) }
    .task { await post.show() }
    .task { await post.save() }
  }

  private func item(_ preview: SharePreview) -> some View {
    VStack(alignment: .leading, spacing: 14) {
      if let picture = preview.picture {
        // Its place has the shape and the picture fills it, so no picture pushes the card wider.
        Color.clear
          .aspectRatio(min(max(picture.size.width / max(picture.size.height, 1), 1.2), 1.9), contentMode: .fit)
          .overlay { Image(uiImage: picture).resizable().scaledToFill() }
          .clipShape(.rect(cornerRadius: 24))
          .padding([.horizontal, .top], -10)
          // Shown once the card has made its room: sooner, it would slide over the words.
          .transition(.asymmetric(insertion: .opacity.animation(.easeOut(duration: 0.2).delay(0.25)), removal: .opacity))
          .accessibilityHidden(true)
      }
      HStack(alignment: .firstTextBaseline, spacing: 10) {
        if preview.picture == nil {
          Image(systemName: preview.symbol).font(.title3).foregroundStyle(.secondary).accessibilityHidden(true)
            // Gone at once: fading, it would hang over the picture that takes its place.
            .transition(.identity)
        }
        VStack(alignment: .leading, spacing: 4) {
          Text(preview.title)
            .font(.system(.title2, design: .serif, weight: .bold))
            .lineLimit(typeSize.isAccessibilitySize ? 5 : 3)
          if !preview.source.isEmpty {
            Text(preview.source).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
          }
        }
      }
      .accessibilityElement(children: .combine)
      // Its words wrap anew at once, and move as one while the picture makes room.
      .transaction { $0.animation = nil }
      .geometryGroup()
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}
