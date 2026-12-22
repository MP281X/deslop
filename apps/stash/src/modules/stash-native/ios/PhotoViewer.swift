import ExpoModulesCore
import ExpoUI
import SwiftUI
import UIKit

final class PhotoViewerProps: UIBaseViewProps {
  // Each picture's key, the file the device already keeps for it or "", and what it shows, in the note's order.
  @Field var keys: [String] = []
  @Field var files: [String] = []
  @Field var alts: [String] = []
  // Where the picture tapped stands. Swipes are the viewer's own from then on.
  @Field var index = 0
  var onClose = EventDispatcher()
  var onTurn = EventDispatcher()
}

// A note's pictures over everything, as Photos shows them: one at a time on black, a swipe turning to the next, a
// pinch or double tap zooming in, and ✕ or a swipe down closing it. The view itself is empty: it only presents the
// viewer, which closes with it when the screen drops it.
struct PhotoViewerView: ExpoSwiftUI.View {
  @ObservedObject var props: PhotoViewerProps
  @State private var presented = true

  init(props: PhotoViewerProps) {
    self.props = props
  }

  var body: some View {
    Color.clear
      .frame(width: 0, height: 0)
      .fullScreenCover(isPresented: $presented, onDismiss: { props.onClose([:]) }) {
        PhotoPager(props: props) { presented = false }
      }
  }
}

private struct PhotoPager: View {
  @ObservedObject var props: PhotoViewerProps
  let close: () -> Void
  // The key of the picture shown. Only a swipe that settles changes it; when the phone folds or turns, or the note gains or
  // loses another picture, the strip goes back to it.
  @State private var shown: String?
  @State private var place: ScrollPosition
  // Whether the swipe under way may still turn the page: one the fold or a changed list cut short may not.
  @State private var turning = false
  @State private var zoomed = false
  @State private var drop: CGFloat = 0
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private var count: Int { props.keys.count }
  private var selection: Int { shown.flatMap { props.keys.firstIndex(of: $0) } ?? min(max(props.index, 0), max(count - 1, 0)) }

  init(props: PhotoViewerProps, close: @escaping () -> Void) {
    self.props = props
    self.close = close
    let first = props.keys.indices.contains(props.index) ? props.keys[props.index] : props.keys.first
    _shown = State(initialValue: first)
    _place = State(initialValue: ScrollPosition(id: first ?? ""))
  }

  var body: some View {
    ZStack(alignment: .top) {
      // The black thins as a swipe down carries the picture away, so the note shows through before it closes.
      Color.black
        .opacity(1 - min(abs(drop) / 600, 0.5))
        .ignoresSafeArea()
      // Each page is the whole screen, measured past the safe areas: a page view lays its pages out inside them, which
      // stood every picture left of centre where the Duo keeps its status at one side.
      GeometryReader { screen in
        ScrollView(.horizontal) {
          LazyHStack(spacing: 0) {
            ForEach(Array(props.keys.enumerated()), id: \.element) { at, key in
              ZoomablePicture(
                key: key,
                file: at < props.files.count ? props.files[at] : "",
                alt: at < props.alts.count ? props.alts[at] : "",
                zoomed: Binding(get: { at == selection && zoomed }, set: { if at == selection { zoomed = $0 } })
              )
              .frame(width: screen.size.width, height: screen.size.height)
              .accessibilityHidden(at != selection)
            }
          }
          .scrollTargetLayout()
        }
        .scrollTargetBehavior(.paging)
        .scrollPosition($place)
        .scrollIndicators(.hidden)
        // A zoomed picture pans under the finger; the strip waits until it is whole again.
        .scrollDisabled(zoomed)
        .onScrollPhaseChange { before, phase, context in
          if before == .idle || phase == .interacting { turning = true }
          guard phase == .idle else { return }
          let page = context.geometry.containerSize.width
          let at = page > 0 ? Int((context.geometry.contentOffset.x / page).rounded()) : -1
          guard turning, page == screen.size.width, props.keys.indices.contains(at) else { return stay() }
          turning = false
          shown = props.keys[at]
        }
        // A page of another size fits its picture whole again.
        .onChange(of: screen.size) {
          zoomed = false
          stay()
        }
        .onChange(of: props.keys) { stay() }
      }
      .ignoresSafeArea()
      .offset(y: drop)
      .simultaneousGesture(dismissal, isEnabled: !zoomed)
      bar
        .opacity(drop == 0 ? 1 : 0)
    }
    .preferredColorScheme(.dark)
    .statusBarHidden(drop != 0)
    .onChange(of: shown) { _, key in
      guard let key else { return }
      zoomed = false
      props.onTurn(["src": key])
    }
  }

  private func stay() {
    turning = false
    if let shown { place.scrollTo(id: shown) }
  }

  // Where it stands, as `2 of 4`, and ✕ along the top, both on Liquid Glass over the picture.
  private var bar: some View {
    HStack {
      if count > 1 {
        Text("\(selection + 1) of \(count)")
          .font(.subheadline.monospacedDigit())
          .foregroundStyle(.white)
          .padding(.horizontal, 12)
          .padding(.vertical, 6)
          .glassEffect(.regular, in: .capsule)
          .accessibilityLabel("Picture \(selection + 1) of \(count)")
      }
      Spacer()
      Button(action: close) {
        Image(systemName: "xmark")
          .font(.body.weight(.semibold))
          .frame(width: 32, height: 32)
      }
      .buttonStyle(.glass)
      .buttonBorderShape(.circle)
      .tint(.white)
      .accessibilityLabel("Close")
    }
    .padding(.horizontal, 16)
    .padding(.top, 8)
  }

  // A swipe down, mostly vertical, carries the picture away and closes the viewer past a short way or a quick flick;
  // a sideways swipe stays with the pages.
  private var dismissal: some Gesture {
    DragGesture(minimumDistance: 16)
      .onChanged { value in
        guard abs(value.translation.height) > abs(value.translation.width) * 1.2, value.translation.height > 0 else {
          return
        }
        drop = value.translation.height
      }
      .onEnded { value in
        // Only a swipe that ends down, mostly vertical, closes it; a quick diagonal turn of the pages or a swipe that
        // came back up never does.
        let down = value.translation.height
        let downward = drop > 0 && down > 0 && down > abs(value.translation.width) * 1.2
        if downward, down > 120 || value.predictedEndTranslation.height > 320 {
          close()
        } else {
          withAnimation(reduceMotion ? nil : .snappy) { drop = 0 }
        }
      }
  }
}

// One picture, fitted whole, that a pinch or double tap zooms and a drag then pans: the file the device keeps shows at
// once, then the viewer's sharper rendition takes its place.
private struct ZoomablePicture: UIViewRepresentable {
  let key: String
  let file: String
  let alt: String
  @Binding var zoomed: Bool

  func makeCoordinator() -> Coordinator {
    Coordinator(zoomed: $zoomed)
  }

  func makeUIView(context: Context) -> UIScrollView {
    let scroll = PictureScroll()
    // Each change of the page's size, as the phone folds or turns, fits the picture again.
    scroll.laidOut = { [weak coordinator = context.coordinator] scroll in coordinator?.layout(scroll) }
    scroll.delegate = context.coordinator
    scroll.minimumZoomScale = 1
    scroll.maximumZoomScale = 4
    scroll.bouncesZoom = true
    scroll.showsVerticalScrollIndicator = false
    scroll.showsHorizontalScrollIndicator = false
    scroll.contentInsetAdjustmentBehavior = .never
    scroll.backgroundColor = .clear
    let image = UIImageView()
    image.contentMode = .scaleAspectFit
    image.isAccessibilityElement = true
    image.accessibilityTraits = .image
    scroll.addSubview(image)
    context.coordinator.image = image
    let doubleTap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.toggle(_:)))
    doubleTap.numberOfTapsRequired = 2
    scroll.addGestureRecognizer(doubleTap)
    return scroll
  }

  func updateUIView(_ scroll: UIScrollView, context: Context) {
    let coordinator = context.coordinator
    coordinator.zoomed = $zoomed
    coordinator.image?.accessibilityLabel = alt.isEmpty ? "Picture" : alt
    coordinator.show(key: key, file: file, in: scroll)
    // A page turned away from is shown whole again.
    if !zoomed, scroll.zoomScale > 1 { scroll.setZoomScale(1, animated: false) }
  }

  final class Coordinator: NSObject, UIScrollViewDelegate {
    var zoomed: Binding<Bool>
    weak var image: UIImageView?
    private var key = ""
    private var file = ""
    private var sharp = false
    private var fitted = CGSize.zero
    private var task: Task<Void, Never>?

    init(zoomed: Binding<Bool>) {
      self.zoomed = zoomed
    }

    deinit { task?.cancel() }

    func show(key: String, file: String, in scroll: UIScrollView) {
      layout(scroll)
      // A kept file that lands later still shows until the sharper rendition does.
      if file != self.file, !sharp || key != self.key {
        self.file = file
        if let url = URL(string: file), !file.isEmpty, let kept = UIImage(contentsOfFile: url.path) {
          image?.image = kept
        }
      }
      guard key != self.key else { return }
      self.key = key
      sharp = false
      task?.cancel()
      task = Task { @MainActor [weak self, weak scroll] in
        guard let found = try? await Thumbnails.file(key: key, pixels: Thumbnails.viewer),
          let url = URL(string: found),
          let picture = await Task.detached(priority: .userInitiated, operation: { UIImage(contentsOfFile: url.path)?.preparingForDisplay() }).value,
          let self, !Task.isCancelled, self.key == key
        else { return }
        self.image?.image = picture
        self.sharp = true
        if let scroll { self.layout(scroll) }
      }
    }

    // The picture fills the page, fitted; zoomed, it stays centred while smaller than the page.
    func layout(_ scroll: UIScrollView) {
      guard let image, scroll.bounds.size != .zero else { return }
      if scroll.bounds.size != fitted, scroll.zoomScale > 1 { scroll.setZoomScale(1, animated: false) }
      if scroll.zoomScale == 1, scroll.bounds.size != fitted || image.frame.size != scroll.bounds.size {
        fitted = scroll.bounds.size
        image.frame = CGRect(origin: .zero, size: scroll.bounds.size)
        scroll.contentSize = scroll.bounds.size
      }
      center(scroll)
    }

    private func center(_ scroll: UIScrollView) {
      guard let image else { return }
      let horizontal = max((scroll.bounds.width - image.frame.width) / 2, 0)
      let vertical = max((scroll.bounds.height - image.frame.height) / 2, 0)
      scroll.contentInset = UIEdgeInsets(top: vertical, left: horizontal, bottom: vertical, right: horizontal)
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { image }

    func scrollViewDidZoom(_ scroll: UIScrollView) {
      center(scroll)
      let now = scroll.zoomScale > 1.01
      if zoomed.wrappedValue != now { zoomed.wrappedValue = now }
    }

    // A double tap zooms to where it landed, or back to the whole picture.
    @objc func toggle(_ gesture: UITapGestureRecognizer) {
      guard let scroll = gesture.view as? UIScrollView, let image else { return }
      if scroll.zoomScale > 1 {
        scroll.setZoomScale(1, animated: true)
        return
      }
      let point = gesture.location(in: image)
      let scale: CGFloat = 2.5
      let size = CGSize(width: scroll.bounds.width / scale, height: scroll.bounds.height / scale)
      scroll.zoom(to: CGRect(x: point.x - size.width / 2, y: point.y - size.height / 2, width: size.width, height: size.height), animated: true)
    }
  }
}

// A page's scroll view that says when it is laid out, so its picture fits a page that only now has its size.
private final class PictureScroll: UIScrollView {
  var laidOut: ((UIScrollView) -> Void)?

  override func layoutSubviews() {
    super.layoutSubviews()
    laidOut?(self)
  }
}
