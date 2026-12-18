import ImageIO
import PDFKit
import SwiftUI
import UIKit
import UniformTypeIdentifiers

// What the card shows of the shared item from its first frame: its picture once read, its title and where it came from.
struct SharePreview: Equatable {
  var title: String
  var source: String
  var thumbnail: UIImage?
  // Drawn while there is no picture.
  var symbol: String
}

// The card's words for one app: `Saving to Stash`, `Saved to Stash`.
struct ShareWords {
  let saving: String
  let saved: String
}

// Takes a queued share back. Nil when nothing of it stays; otherwise what stays, which the card shows with Close.
typealias ShareUndo = @MainActor () async throws -> String?

// Share hosts choose the presentation. TikTok and other hosts on an open Duo draw the extension at its preferred size,
// so the card fills that size from the first frame; on the cover display the host can use the full screen, and the
// card sits within thumb reach at the bottom.
class ShareHostController: UIViewController {
  override init(nibName: String?, bundle: Bundle?) {
    super.init(nibName: nibName, bundle: bundle)
    modalPresentationStyle = .overFullScreen
  }

  required init?(coder: NSCoder) {
    super.init(coder: coder)
    modalPresentationStyle = .overFullScreen
  }

  var words: ShareWords { ShareWords(saving: "Saving", saved: "Saved") }

  // What the item says of itself, before anything is read.
  func preview(_ context: NSExtensionContext) -> SharePreview {
    SharePreview(title: "Shared item", source: "", thumbnail: nil, symbol: "square.and.arrow.down")
  }

  // The item once read: its picture and a fuller title. Nil keeps the first preview.
  func detail(_ context: NSExtensionContext) async -> SharePreview? { nil }

  // Reads and queues the share; a thrown error's description is the cause shown.
  func queue(_ context: NSExtensionContext) async throws -> ShareUndo { { nil } }

  private func sizeForCard() {
    // The header, two lines of title and the source line, at the reader's text size.
    func line(_ style: UIFont.TextStyle) -> CGFloat {
      UIFont.preferredFont(forTextStyle: style, compatibleWith: traitCollection).lineHeight
    }
    // The lines here are the card's own line limits, so nothing it draws is pushed above the host's frame.
    let lines = ShareCard.Lines(accessibility: traitCollection.preferredContentSizeCategory.isAccessibilityCategory)
    let header = max(44, ceil(CGFloat(lines.headline) * line(.headline)))
    let content = max(56, ceil(CGFloat(lines.title) * line(.body) + 4 + CGFloat(lines.source) * line(.subheadline)))
    // Large accessibility sizes put the buttons on their own row, as tall as their text and the glass around it.
    let actions: CGFloat = lines.accessibility ? 12 + max(44, ceil(line(.body)) + 14) : 0
    preferredContentSize = CGSize(width: 390, height: 16 + header + actions + 12 + content + 16 + 12)
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    sizeForCard()
    registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (controller: ShareHostController, _) in
      controller.sizeForCard()
    }
    view.backgroundColor = .clear
    guard let context = extensionContext else { return }
    let host = UIHostingController(
      rootView: ShareFlow(
        context: context, words: words, preview: preview(context),
        detail: { [unowned self] in await self.detail(context) },
        send: { [unowned self] in try await self.queue(context) }))
    host.view.backgroundColor = .clear
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addChild(host)
    view.addSubview(host.view)
    host.didMove(toParent: self)
  }
}

// How long a saved card stays before it closes by itself.
private let savedLinger: TimeInterval = 2

private struct ShareFlow: View {
  let context: NSExtensionContext
  let words: ShareWords
  @State var preview: SharePreview
  let detail: @MainActor () async -> SharePreview?
  let send: @MainActor () async throws -> ShareUndo
  @State private var phase = ShareCard.Phase.saving
  @State private var undo: ShareUndo?
  // When the saved card closes by itself; none once touched, and under VoiceOver, where it waits for Done.
  @State private var closesAt: Date?
  // Cancel while the share was still being queued: a queue that finishes anyway is dropped.
  @State private var cancelled = false
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver

  var body: some View {
    ShareCard(
      phase: phase, preview: preview, words: words, closesAt: closesAt,
      cancel: {
        cancelled = true
        finish(saved: false)
      },
      undo: takeBack,
      done: { finish(saved: phase == .saved) },
      hold: { closesAt = nil }
    )
    .task {
      if let read = await detail() { preview = read }
    }
    .task {
      do {
        let queued = try await send()
        if cancelled {
          _ = try? await queued()
          return
        }
        undo = queued
        phase = .saved
        // VoiceOver needs longer than two seconds to reach Undo.
        if !voiceOver { closesAt = Date().addingTimeInterval(savedLinger) }
        AccessibilityNotification.Announcement(words.saved).post()
      } catch is CancellationError {
        return
      } catch {
        phase = .failed(title: "Couldn’t save it", reason: error.localizedDescription, note: "Nothing was saved")
        AccessibilityNotification.Announcement(error.localizedDescription).post()
      }
    }
    .task(id: closesAt) {
      guard let closesAt else { return }
      try? await Task.sleep(for: .seconds(max(0, closesAt.timeIntervalSinceNow)))
      if !Task.isCancelled, phase == .saved, self.closesAt != nil { finish(saved: true) }
    }
  }

  private func takeBack() {
    guard let undo else { return }
    closesAt = nil
    phase = .undoing
    Task { @MainActor in
      do {
        if let kept = try await undo() {
          phase = .kept(kept)
          AccessibilityNotification.Announcement(kept).post()
        } else {
          phase = .undone
          AccessibilityNotification.Announcement("Undone").post()
          try? await Task.sleep(for: .milliseconds(800))
          finish(saved: false)
        }
      } catch {
        phase = .failed(title: "Couldn’t undo", reason: error.localizedDescription, note: "It may still be saved")
        AccessibilityNotification.Announcement(error.localizedDescription).post()
      }
    }
  }

  // A share that did not happen, or was undone, reaches the app that shared as a cancel, never a success.
  private func finish(saved: Bool) {
    if saved {
      context.completeRequest(returningItems: nil)
    } else {
      context.cancelRequest(withError: CocoaError(.userCancelled))
    }
  }
}

// The card the share sheet shows: the item from the first frame with a spinner, then Saved with Undo, or why not with
// Close.
struct ShareCard: View {
  enum Phase: Equatable {
    case saving
    case saved
    case undoing
    case undone
    // Undone, except for what stays.
    case kept(String)
    case failed(title: String, reason: String, note: String)
  }

  // How many lines each text may take, which the host's preferred size reserves.
  struct Lines {
    let accessibility: Bool
    var headline: Int { accessibility ? 2 : 1 }
    var title: Int { accessibility ? 3 : 2 }
    var source: Int { 2 }
  }

  let phase: Phase
  let preview: SharePreview
  let words: ShareWords
  let closesAt: Date?
  let cancel: () -> Void
  let undo: () -> Void
  let done: () -> Void
  let hold: () -> Void
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.dynamicTypeSize) private var typeSize

  private var lines: Lines { Lines(accessibility: typeSize.isAccessibilitySize) }

  var body: some View {
    ZStack(alignment: .bottom) {
      // Outside the card, a tap closes it once nothing is underway, as a sheet's background would.
      Color.clear
        .contentShape(Rectangle())
        .onTapGesture { outside() }
        .accessibilityHidden(true)
      card
        .padding(.horizontal, 12)
        .padding(.bottom, 12)
    }
    .ignoresSafeArea(.keyboard)
    .animation(reduceMotion ? nil : .smooth, value: phase)
    .sensoryFeedback(trigger: phase) { _, next in
      switch next {
      case .saved: .success
      case .failed: .error
      default: nil
      }
    }
  }

  private var card: some View {
    VStack(alignment: .leading, spacing: 12) {
      if typeSize.isAccessibilitySize {
        headline
        actions.frame(maxWidth: .infinity, alignment: .trailing)
      } else {
        HStack(spacing: 10) {
          headline
          Spacer(minLength: 8)
          actions
        }
      }
      HStack(alignment: .top, spacing: 12) {
        thumbnail
        VStack(alignment: .leading, spacing: 4) {
          Text(content.title)
            .font(.body)
            .lineLimit(lines.title)
          if !content.source.isEmpty {
            Text(content.source)
              .font(.subheadline)
              .foregroundStyle(.secondary)
              .lineLimit(lines.source)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
      }
    }
    .padding(16)
    .frame(maxWidth: .infinity, alignment: .leading)
    .overlay(alignment: .bottom) { countdown }
    .glassEffect(.regular, in: .rect(cornerRadius: 28))
    .contentShape(.rect(cornerRadius: 28))
    // Touching the saved card keeps it open.
    .simultaneousGesture(DragGesture(minimumDistance: 0).onChanged { _ in hold() })
  }

  private var headline: some View {
    HStack(spacing: 10) {
      status.frame(width: 22, height: 22)
      Text(title)
        .font(.headline)
        .lineLimit(lines.headline)
        .minimumScaleFactor(0.8)
        .accessibilityAddTraits(.isHeader)
    }
  }

  @ViewBuilder
  private var status: some View {
    switch phase {
    case .saving, .undoing:
      ProgressView().accessibilityHidden(true)
    case .saved, .undone, .kept:
      Image(systemName: "checkmark.circle.fill")
        .font(.title3)
        .symbolRenderingMode(.palette)
        .foregroundStyle(.white, .green)
        .accessibilityHidden(true)
    case .failed:
      Image(systemName: "exclamationmark.circle.fill")
        .font(.title3)
        .symbolRenderingMode(.palette)
        .foregroundStyle(.white, .red)
        .accessibilityHidden(true)
    }
  }

  private var title: String {
    switch phase {
    case .saving: words.saving
    case .saved: words.saved
    case .undoing: "Undoing"
    case .undone, .kept: "Undone"
    case .failed(let title, _, _): title
    }
  }

  // The item, or on failure the cause and what it left.
  private var content: (title: String, source: String) {
    switch phase {
    case .failed(_, let reason, let note): (reason, note)
    case .kept(let kept): (preview.title, kept)
    default: (preview.title, preview.source)
    }
  }

  @ViewBuilder
  private var actions: some View {
    HStack(spacing: 8) {
      switch phase {
      case .saving:
        Button("Cancel", action: cancel).buttonStyle(.glass)
      case .saved:
        // Done appears before Undo, so the touch that holds the card never moves Undo from under the finger.
        if closesAt == nil {
          Button("Done", action: done).buttonStyle(.glass)
        }
        Button("Undo", action: undo).buttonStyle(.glass)
      case .undoing, .undone:
        EmptyView()
      case .kept, .failed:
        Button("Close", action: done).buttonStyle(.glass)
      }
    }
    .font(.body.weight(.semibold))
    .fixedSize()
  }

  private var thumbnail: some View {
    ZStack {
      RoundedRectangle(cornerRadius: 12).fill(.quaternary)
      if let image = preview.thumbnail {
        Image(uiImage: image).resizable().scaledToFill()
      } else {
        Image(systemName: preview.symbol)
          .font(.title2)
          .foregroundStyle(.secondary)
      }
    }
    .frame(width: 56, height: 56)
    .clipShape(.rect(cornerRadius: 12))
    .accessibilityHidden(true)
  }

  // How long until the saved card closes, as a bar that empties; held, under VoiceOver and with reduced motion there is
  // none.
  @ViewBuilder
  private var countdown: some View {
    if let closesAt, !reduceMotion {
      ProgressView(timerInterval: closesAt.addingTimeInterval(-savedLinger)...closesAt, countsDown: true) {
        EmptyView()
      } currentValueLabel: {
        EmptyView()
      }
      .labelsHidden()
      .progressViewStyle(.linear)
      .tint(Color.secondary)
      .padding(.horizontal, 28)
      .padding(.bottom, 4)
      .accessibilityHidden(true)
    }
  }

  private func outside() {
    switch phase {
    case .saved: done()
    case .kept, .failed: done()
    case .saving, .undoing, .undone: break
    }
  }
}

// Answers once: the first of the provider's callback and the deadline, so a slow provider never holds the card.
private final class Once<T>: @unchecked Sendable {
  private let lock = NSLock()
  private var continuation: CheckedContinuation<T?, Never>?

  init(_ continuation: CheckedContinuation<T?, Never>) { self.continuation = continuation }

  func resume(_ value: T?) {
    let waiting = lock.withLock {
      defer { continuation = nil }
      return continuation
    }
    waiting?.resume(returning: value)
  }
}

func within<T>(_ seconds: Double, _ start: (@escaping @Sendable (T?) -> Void) -> Void) async -> T? {
  await withCheckedContinuation { continuation in
    let once = Once(continuation)
    DispatchQueue.global().asyncAfter(deadline: .now() + seconds) { once.resume(nil) }
    start { once.resume($0) }
  }
}

extension SharePreview {
  // The item's picture, small: the preview the sharing app offers, else the photo, else a document's first page.
  static func thumbnail(from providers: [NSItemProvider]) async -> UIImage? {
    let side: CGFloat = 168
    for provider in providers {
      let offered: UIImage? = await within(2) { done in
        provider.loadPreviewImage(options: [NSItemProviderPreferredImageSizeKey: CGSize(width: side, height: side)]) {
          item, _ in
          switch item {
          case let image as UIImage: done(image.preparingThumbnail(of: fit(image.size, side)))
          case let data as Data: done(UIImage(data: data).flatMap { $0.preparingThumbnail(of: fit($0.size, side)) })
          default: done(nil)
          }
        }
      }
      if let offered { return offered }
      if let type = provider.registeredTypeIdentifiers.first(where: { UTType($0)?.conforms(to: .image) == true }),
        let photo: UIImage = await within(3, { done in
          _ = provider.loadFileRepresentation(forTypeIdentifier: type) { url, _ in done(url.flatMap { picture($0, side) }) }
        })
      {
        return photo
      }
      if provider.hasItemConformingToTypeIdentifier(UTType.pdf.identifier),
        let page: UIImage = await within(3, { done in
          _ = provider.loadFileRepresentation(forTypeIdentifier: UTType.pdf.identifier) { url, _ in
            done(url.flatMap { PDFDocument(url: $0)?.page(at: 0)?.thumbnail(of: CGSize(width: side, height: side), for: .mediaBox) })
          }
        })
      {
        return page
      }
    }
    return nil
  }

  private static func fit(_ size: CGSize, _ side: CGFloat) -> CGSize {
    let scale = min(1, side / max(size.width, size.height, 1))
    return CGSize(width: size.width * scale, height: size.height * scale)
  }

  // A photo decoded at thumbnail size from its file, so a large one never passes the extension's memory limit.
  private static func picture(_ url: URL, _ side: CGFloat) -> UIImage? {
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: side,
    ]
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
      let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    else { return nil }
    return UIImage(cgImage: image)
  }
}
