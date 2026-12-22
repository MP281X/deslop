import ImageIO
import PDFKit
import SwiftUI
import UIKit
import UniformTypeIdentifiers

// A share sheet's controller: its card near the thumb, over the app that shared.
class ShareCardController: UIViewController {
  override init(nibName: String?, bundle: Bundle?) {
    super.init(nibName: nibName, bundle: bundle)
    modalPresentationStyle = .overFullScreen
  }

  required init?(coder: NSCoder) {
    super.init(coder: coder)
    modalPresentationStyle = .overFullScreen
  }

  // Some hosts, such as an open Duo's, draw the extension at the size it prefers, so it follows the card's.
  func show(_ card: some View) {
    preferredContentSize = CGSize(width: 390, height: 440)
    let sized = card.environment(\.shareCardResized) { [weak self] height in
      self?.preferredContentSize = CGSize(width: 390, height: height)
    }
    let host = UIHostingController(rootView: sized)
    host.view.backgroundColor = .clear
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addChild(host)
    view.addSubview(host.view)
    host.didMove(toParent: self)
  }

  // A share that did not happen, or was undone, reaches the app that shared as a cancel, never a success.
  func finish(kept: Bool) {
    if kept {
      extensionContext?.completeRequest(returningItems: nil)
    } else {
      extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
    }
  }

  // iOS lays every share over a full, filled sheet; cleared, the app that shared stays in view behind the card.
  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    clearSheet()
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    clearSheet()
  }

  private func clearSheet() {
    for behind in sequence(first: view as UIView, next: \.superview) { behind.backgroundColor = .clear }
  }
}

// Written out rather than as an `@Entry`, whose macro warns about a closure; replaying that warning from its stored compile results seems to crash Xcode.
private struct ShareCardResized: EnvironmentKey {
  static let defaultValue: @MainActor @Sendable (CGFloat) -> Void = { _ in }
}

extension EnvironmentValues {
  fileprivate var shareCardResized: @MainActor @Sendable (CGFloat) -> Void {
    get { self[ShareCardResized.self] }
    set { self[ShareCardResized.self] = newValue }
  }
}

// Where a share stands.
enum SharePhase: Equatable {
  // Slow once it takes longer than a glance, when the card offers to close and leave the app to it.
  case reading(slow: Bool)
  // What it became, in a word, with the state's tone when that needs a look.
  case added(String, tone: String?)
  case undoing
  // Undone, except for what stays.
  case undone(kept: String?)
  case failed(String, again: Bool)
}

// The shared item while it is read, what it became in its place, and one line under both that says where it stands.
struct ShareCard<Content: View>: View {
  let phase: SharePhase
  // What it says while it reads: `Reading ticket`.
  let reading: String
  let inks: AppInks
  // How long the added item stays before the sheet closes by itself: longer where what was read needs checking.
  var linger: TimeInterval = 5
  let undo: () async -> Void
  let again: () async -> Void
  let close: () -> Void
  @ViewBuilder let content: Content
  // Touched, or under VoiceOver, the added item waits for Done instead.
  @State private var held = false
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.shareCardResized) private var resized

  var body: some View {
    ZStack(alignment: .bottom) {
      // Outside the card a tap closes it, as a sheet's background would; an item still being read goes on without it.
      Color.clear
        .contentShape(.rect)
        .onTapGesture { leave() }
        .accessibilityHidden(true)
      card
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { resized($0 + 24) }
        .padding(12)
    }
    .animation(reduceMotion ? nil : .smooth(duration: 0.45), value: phase)
    .sensoryFeedback(trigger: phase) { _, next in
      switch next {
      case .added: .success
      case .failed: .error
      default: nil
      }
    }
    .task(id: closing) {
      guard closing else { return }
      try? await Task.sleep(for: .seconds(linger))
      if !Task.isCancelled { leave() }
    }
    .onChange(of: phase) { _, phase in
      AccessibilityNotification.Announcement(status).post()
      if phase == .undone(kept: nil) {
        Task {
          try? await Task.sleep(for: .milliseconds(700))
          leave()
        }
      }
    }
  }

  private var closing: Bool {
    if case .added = phase { !held && !voiceOver } else { false }
  }

  private func leave() {
    if phase != .undoing { close() }
  }

  private var card: some View {
    VStack(spacing: 16) {
      ViewThatFits(in: .vertical) {
        item
        ScrollView { item }.scrollBounceBehavior(.basedOnSize)
      }
      footer
    }
    .padding(18)
    .frame(maxWidth: 480)
    .glassEffect(.regular, in: .rect(cornerRadius: 34))
    .contentShape(.rect(cornerRadius: 34))
    // Touching the added item keeps it open.
    .simultaneousGesture(DragGesture(minimumDistance: 0).onChanged { _ in held = true })
  }

  // Faded once it is on its way out, or never arrived.
  private var item: some View {
    content.opacity(faded ? 0.5 : 1)
  }

  private var faded: Bool {
    switch phase {
    case .reading, .added: false
    default: true
    }
  }

  // MARK: What it says

  private var status: String {
    switch phase {
    case .reading(let slow): slow ? "Still \(reading.prefix(1).lowercased())\(reading.dropFirst())" : reading
    case .added(let what, _): what
    case .undoing: "Undoing"
    case .undone(let kept): kept ?? "Undone"
    case .failed(let cause, _): cause
    }
  }

  private var footer: some View {
    // A cause is a sentence, so it takes the whole width with its two buttons below.
    let failed = if case .failed = phase { true } else { false }
    let layout =
      failed || typeSize.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .trailing, spacing: 12)) : AnyLayout(HStackLayout(spacing: 10))
    return layout {
      Label {
        Text(status)
          .font(.body.weight(.medium))
          .contentTransition(.opacity)
          .fixedSize(horizontal: false, vertical: true)
      } icon: {
        mark
      }
      .foregroundStyle(ink)
      .frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityElement(children: .combine)
      actions
    }
    .frame(minHeight: 50)
    // One piece while the card grows around it, such as for a picture that arrives.
    .geometryGroup()
  }

  private var ink: AnyShapeStyle {
    switch phase {
    case .added(_, let tone): tone == nil ? AnyShapeStyle(inks.accent) : inks.style(tone)
    case .failed: AnyShapeStyle(inks.error)
    case .reading, .undoing, .undone: AnyShapeStyle(.secondary)
    }
  }

  @ViewBuilder
  private var mark: some View {
    switch phase {
    case .reading, .undoing:
      Image(systemName: "circle.dotted").symbolEffect(.rotate, options: .repeat(.continuous), isActive: !reduceMotion)
    case .added(_, let tone):
      Image(systemName: tone == nil ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
        .symbolRenderingMode(.hierarchical)
    case .undone: Image(systemName: "arrow.uturn.backward.circle.fill").symbolRenderingMode(.hierarchical)
    case .failed: Image(systemName: "exclamationmark.triangle.fill").symbolRenderingMode(.hierarchical)
    }
  }

  private var actions: some View {
    HStack(spacing: 8) {
      switch phase {
      case .reading(let slow): if slow { Button("Close") { leave() } }
      case .added: if held || voiceOver { Button("Done") { leave() } }
      case .failed(_, let worth):
        if worth { Button("Try Again") { Task { await again() } } }
        Button("Close") { leave() }
      case .undone(.some): Button("Close") { leave() }
      case .undoing, .undone: EmptyView()
      }
      // The same button while it reads and once it is added.
      if takesBack { Button("Undo") { Task { await undo() } } }
    }
    .buttonStyle(.glass)
    .tint(inks.accent)
    .controlSize(.large)
    .font(.body.weight(.semibold))
    .fixedSize()
  }

  private var takesBack: Bool {
    switch phase {
    case .reading, .added: true
    case .undoing, .undone, .failed: false
    }
  }
}

// The shared item as it was sent, with a line passing down it while it is read.
struct SharedPaper: View {
  let picture: UIImage?
  // Drawn while there is no picture.
  let symbol: String
  let reading: Bool
  let ink: Color
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    ZStack {
      Color.white
      if let picture {
        Image(uiImage: picture).resizable().scaledToFit()
      } else {
        Image(systemName: symbol).font(.largeTitle).foregroundStyle(.gray)
      }
    }
    .aspectRatio(picture.map { min(max($0.size.width / max($0.size.height, 1), 0.6), 1.8) } ?? 0.73, contentMode: .fit)
    .overlay { if reading, !reduceMotion { ScanLine(ink: ink) } }
    .clipShape(.rect(cornerRadius: 6))
    .frame(maxWidth: 280, maxHeight: 210)
    .padding(.vertical, 4)
    .accessibilityHidden(true)
  }
}

// The line that passes down the picture and back while it is read. The clock moves it rather than an animation, which would also sweep it sideways as the paper takes its picture's shape.
private struct ScanLine: View {
  let ink: Color
  @State private var began = Date.now

  var body: some View {
    TimelineView(.animation) { time in
      let turn = time.date.timeIntervalSince(began) / 2.8 * 2 * .pi
      GeometryReader { bounds in
        ink.frame(width: bounds.size.width, height: 3)
          .shadow(color: ink.opacity(0.7), radius: 6)
          .offset(y: (1 - cos(turn)) / 2 * (bounds.size.height - 3))
      }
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

enum SharedPicture {
  // The item as it was sent: the photo, else a document's first page, else the preview the sharing app offers.
  static func first(of providers: [NSItemProvider]) async -> UIImage? {
    let side: CGFloat = 900
    for provider in providers {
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
