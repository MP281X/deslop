import SwiftUI

// The share sheet's one status line, the same in Trips and Stash: a Liquid Glass capsule floating where the sheet
// was, with a spinner while the share is queued, which closes once it is; a share that can't be queued stays, in
// the error colour with its cause, until its close is tapped.
struct ShareStatus: View {
  enum Phase: Equatable {
    case sending(String)
    case failed(String)
  }

  let phase: Phase
  let close: () -> Void

  var body: some View {
    HStack(spacing: 12) {
      switch phase {
      case .sending(let text):
        ProgressView()
        Text(text).lineLimit(1).truncationMode(.middle)
        Spacer(minLength: 0)
      case .failed(let text):
        Image(systemName: "exclamationmark.triangle.fill")
          .symbolRenderingMode(.hierarchical)
          .foregroundStyle(.red)
        Text(text).foregroundStyle(.red).lineLimit(2)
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
    .frame(minHeight: 60)
    .glassEffect(.regular, in: .capsule)
    .padding(.horizontal, 12)
    .padding(.bottom, 28)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
    .animation(.smooth, value: phase)
    .sensoryFeedback(trigger: phase) { _, next in
      if case .failed = next { return .error }
      return nil
    }
  }
}
