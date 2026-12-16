import SwiftUI
import UIKit

// Share hosts choose the presentation. On an open Duo they use the extension's preferred size;
// on the cover display they can still use the full screen. Keep the action within thumb reach there.
class ShareHostController: UIViewController {
  override init(nibName: String?, bundle: Bundle?) {
    super.init(nibName: nibName, bundle: bundle)
    modalPresentationStyle = .overFullScreen
  }

  required init?(coder: NSCoder) {
    super.init(coder: coder)
    modalPresentationStyle = .overFullScreen
  }

  // What the capsule says while a slow share is read.
  func sending(_ context: NSExtensionContext) -> String { "Sending" }

  // Reads and queues the share; a thrown error's description is the cause shown.
  func queue(_ context: NSExtensionContext) async throws {}

  private func sizeForStatus() {
    // Reserve room for three lines before the first frame, even while the provider is still reading.
    let line = UIFont.preferredFont(forTextStyle: .body, compatibleWith: traitCollection).lineHeight
    preferredContentSize = CGSize(width: 390, height: max(60, ceil(3 * line) + 16) + 56)
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    sizeForStatus()
    registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (controller: ShareHostController, _) in
      controller.sizeForStatus()
    }
    view.backgroundColor = .clear
    guard let context = extensionContext else { return }
    let host = UIHostingController(
      rootView: ShareFlow(context: context, label: sending(context)) { [unowned self] in try await self.queue(context) })
    host.view.backgroundColor = .clear
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addChild(host)
    view.addSubview(host.view)
    host.didMove(toParent: self)
  }
}

private struct ShareFlow: View {
  let context: NSExtensionContext
  let label: String
  let send: @MainActor () async throws -> Void
  @State private var phase = ShareStatus.Phase.reading

  var body: some View {
    ShareStatus(phase: phase) {
      // The share did not happen, so the app that shared hears a cancel, never a success.
      context.cancelRequest(withError: CocoaError(.userCancelled))
    }
    .task {
      let reveal = Task { @MainActor in
        try? await Task.sleep(for: .milliseconds(600))
        if !Task.isCancelled, phase == .reading { phase = .sending(label) }
      }
      defer { reveal.cancel() }
      do {
        try await send()
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        context.completeRequest(returningItems: nil)
      } catch is CancellationError {
        return
      } catch {
        phase = .failed(error.localizedDescription)
        AccessibilityNotification.Announcement(error.localizedDescription).post()
      }
    }
  }
}

// The one status capsule: nothing while the share is read quickly, a spinner once it takes a moment, then the cause if
// it can't be queued, with Close.
struct ShareStatus: View {
  enum Phase: Equatable {
    case reading
    case sending(String)
    case failed(String)
  }

  let phase: Phase
  let close: () -> Void

  var body: some View {
    ZStack(alignment: .bottom) {
      // Outside the capsule, a tap after a failure returns to the app that shared, as a sheet's background would.
      Color.clear
        .contentShape(Rectangle())
        .onTapGesture { if case .failed = phase { close() } }
        .accessibilityHidden(true)
      if phase != .reading {
        capsule
          .padding(.horizontal, 12)
          .padding(.bottom, 28)
          .transition(.move(edge: .bottom).combined(with: .opacity))
      }
    }
    .ignoresSafeArea(.keyboard)
    .animation(.smooth, value: phase)
    .sensoryFeedback(trigger: phase) { _, next in
      if case .failed = next { return .error }
      return nil
    }
  }

  private var capsule: some View {
    HStack(spacing: 12) {
      switch phase {
      case .reading:
        EmptyView()
      case .sending(let text):
        ProgressView()
        Text(text).lineLimit(1).truncationMode(.middle)
        Spacer(minLength: 0)
      case .failed(let text):
        Image(systemName: "exclamationmark.triangle.fill")
          .symbolRenderingMode(.hierarchical)
          .foregroundStyle(.red)
          .accessibilityHidden(true)
        Text(text).lineLimit(3).fixedSize(horizontal: false, vertical: true)
        Spacer(minLength: 0)
        Button("Close", systemImage: "xmark", action: close)
          .labelStyle(.iconOnly)
          .buttonStyle(.glass)
          .buttonBorderShape(.circle)
      }
    }
    .font(.body.weight(.medium))
    .padding(.leading, 20)
    .padding(.trailing, 8)
    .padding(.vertical, 8)
    .frame(minHeight: 60)
    .glassEffect(.regular, in: .capsule)
  }
}
