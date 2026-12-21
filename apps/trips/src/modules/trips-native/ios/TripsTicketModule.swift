import CoreImage
import ExpoModulesCore
import PDFKit
import SwiftUI

public final class TripsTicketModule: Module {
    public func definition() -> ModuleDefinition {
        Name("TripsTicket")
        View(TripsTicketView.self)
        AsyncFunction("code") { (uri: String) -> String in
            guard let url = URL(string: uri), url.isFileURL,
                  let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil,
                                            options: [CIDetectorAccuracy: CIDetectorAccuracyHigh]) else { return "" }
            // The booking has no mapping from symbols to legs or travellers.
            // Keep documents with ambiguous codes in the full ticket viewer.
            var found: String?
            func scan(_ image: UIImage?) -> Bool {
                guard let image, let source = CIImage(image: image) else { return false }
                let features = detector.features(in: source)
                if features.isEmpty { return true }
                guard found == nil, features.count == 1, let code = features.first as? CIQRCodeFeature else { return false }
                // Keep the original symbol, including binary payloads. Straighten the four corners, then add a white quiet zone.
                let upright = source.applyingFilter("CIPerspectiveCorrection", parameters: [
                    "inputTopLeft": CIVector(cgPoint: code.topLeft), "inputTopRight": CIVector(cgPoint: code.topRight),
                    "inputBottomLeft": CIVector(cgPoint: code.bottomLeft), "inputBottomRight": CIVector(cgPoint: code.bottomRight)
                ])
                let margin = max(upright.extent.width, upright.extent.height) / 5
                let white = CIImage(color: .white).cropped(to: upright.extent.insetBy(dx: -margin, dy: -margin))
                found = CIContext().pngRepresentation(of: upright.composited(over: white), format: .RGBA8,
                    colorSpace: CGColorSpaceCreateDeviceRGB())?.base64EncodedString()
                return found != nil
            }
            if url.pathExtension == "jpg" {
                guard scan(UIImage(contentsOfFile: url.path)) else { return "" }
            } else {
                guard let document = PDFDocument(url: url), document.pageCount <= 8 else { return "" }
                for index in 0..<document.pageCount {
                    guard autoreleasepool(invoking: {
                        scan(document.page(at: index)?.thumbnail(of: CGSize(width: 1800, height: 1800), for: .cropBox))
                    }) else { return "" }
                }
            }
            return found ?? ""
        }
    }
}

struct TicketCard: Record, Identifiable {
    @Field var id = ""
    @Field var uri = ""
    @Field var label = ""
    @Field var error = ""
}

final class TripsTicketProps: ExpoSwiftUI.ViewProps {
    @Field var uri = ""
    @Field var cards: [TicketCard] = []
    @Field var code = ""
    // Expo owns the objectWillChange publisher, so a presentation must notify it directly.
    var open = false { willSet { objectWillChange.send() } }
    var offset: CGFloat = 0
    var selected: URL?
    // What VoiceOver reads for the ticket: its name, never the file it was saved to.
    @Field var label = ""
    // The split replaces its SwiftUI subtree on a fold. The ticket owns the
    // native viewer so its document, scroll offset and pinch stay together.
    @MainActor fileprivate var viewer: (url: URL, view: UIView)?
}

// A photograph has no PDF media box. Fit its upright dimensions to the
// current pane and let the scroll view own pinch, pan and double-tap.
private final class PhotoScroll: UIScrollView, UIScrollViewDelegate {
    private let photo = UIImageView()
    private var fitted = CGSize.zero

    init(image: UIImage, label: String) {
        super.init(frame: .zero)
        delegate = self
        photo.image = image
        // VoiceOver reads the ticket's name; an image loaded from a file is otherwise read as its path.
        photo.isAccessibilityElement = true
        photo.accessibilityLabel = label
        photo.accessibilityTraits = .image
        photo.frame = CGRect(origin: .zero, size: image.size)
        contentSize = image.size
        addSubview(photo)
        let tap = UITapGestureRecognizer(target: self, action: #selector(toggleZoom))
        tap.numberOfTapsRequired = 2
        addGestureRecognizer(tap)
    }

    required init?(coder: NSCoder) { nil }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.size != fitted, bounds.width > 0, bounds.height > 0,
              let size = photo.image?.size, size.width > 0, size.height > 0 else { return }
        let factor = fitted == .zero ? 1 : zoomScale / minimumZoomScale
        let center = fitted == .zero ? CGPoint(x: 0.5, y: 0.5) : CGPoint(
            x: (contentOffset.x + fitted.width / 2) / photo.frame.width,
            y: (contentOffset.y + fitted.height / 2) / photo.frame.height
        )
        fitted = bounds.size
        let fit = min(bounds.width / size.width, bounds.height / size.height)
        maximumZoomScale = max(1, fit * 6)
        minimumZoomScale = fit
        zoomScale = factor * fit
        scrollViewDidZoom(self)
        func offset(_ fraction: CGFloat, _ length: CGFloat, _ viewport: CGFloat) -> CGFloat {
            guard length > viewport else { return (length - viewport) / 2 }
            return min(length - viewport, max(0, fraction * length - viewport / 2))
        }
        contentOffset = CGPoint(x: offset(center.x, photo.frame.width, bounds.width),
                                y: offset(center.y, photo.frame.height, bounds.height))
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { photo }

    func scrollViewDidZoom(_ scrollView: UIScrollView) {
        let x = max(0, (bounds.width - photo.frame.width) / 2)
        let y = max(0, (bounds.height - photo.frame.height) / 2)
        contentInset = UIEdgeInsets(top: y, left: x, bottom: y, right: x)
    }

    @objc private func toggleZoom() {
        setZoomScale(zoomScale > minimumZoomScale ? minimumZoomScale : minimumZoomScale * 2, animated: true)
    }
}

// PDFKit's automatic scale fits width in landscape. Keep the whole ticket
// visible on entry, preserving any additional pinch zoom through a fold.
private final class TicketPDF: PDFView {
    private var fitted = CGSize.zero
    private var fit: CGFloat = 0

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.size != fitted, bounds.width > 0, bounds.height > 0,
              let page = currentPage ?? document?.page(at: 0) else { return }
        let size = page.bounds(for: displayBox).size
        guard size.width > 0, size.height > 0 else { return }
        fitted = bounds.size
        let factor = fit > 0 ? max(1, scaleFactor / fit) : 1
        let rotated = page.rotation % 180 != 0
        fit = min(bounds.width / (rotated ? size.height : size.width),
                  bounds.height / (rotated ? size.width : size.height))
        minScaleFactor = fit
        maxScaleFactor = max(12, fit * 6)
        scaleFactor = min(maxScaleFactor, fit * factor)
    }
}

private struct TicketPages: UIViewRepresentable {
    let url: URL
    let ticket: TripsTicketProps

    func makeUIView(context: Context) -> UIView {
        if let viewer = ticket.viewer, viewer.url == url { return viewer.view }
        let view = makeViewer()
        ticket.viewer = (url, view)
        return view
    }

    private func makeViewer() -> UIView {
        if url.pathExtension == "jpg", let image = UIImage(contentsOfFile: url.path) {
            return PhotoScroll(image: image, label: ticket.label)
        }
        let view = TicketPDF()
        view.backgroundColor = .clear
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        view.setContentCompressionResistancePriority(.defaultLow, for: .vertical)
        view.document = PDFDocument(url: url)
        guard let document = view.document, !document.isLocked, document.pageCount > 0 else {
            let error = UILabel()
            error.text = "Couldn’t open this ticket."
            error.textAlignment = .center
            error.numberOfLines = 0
            error.frame = view.bounds
            error.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.addSubview(error)
            return view
        }
        view.displaysPageBreaks = false
        if document.pageCount == 1 { view.displayMode = .singlePage }
        return view
    }

    // Only a new file creates a new PDFView. Live board edits leave its zoom and page alone.
    func updateUIView(_ view: UIView, context: Context) {}
}

struct TripsTicketView: ExpoSwiftUI.View {
    @ObservedObject var props: TripsTicketProps
    @State private var position = ScrollPosition(edge: .leading)

    init(props: TripsTicketProps) {
        self.props = props
    }

    private func viewer(_ url: URL) -> some View {
        GeometryReader { bounds in
            TicketPages(url: url, ticket: props)
                .id(url)
                .frame(width: bounds.size.width, height: bounds.size.height)
                .clipped()
        }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                ShareLink(item: url)
            }
        }
    }

    var body: some View {
        if !props.code.isEmpty, let data = Data(base64Encoded: props.code), let image = UIImage(data: data) {
            Button {
                props.open = true
            } label: {
                Image(uiImage: image).interpolation(.none).resizable().scaledToFit()
            }
            .buttonStyle(.plain)
            .frame(width: 108, height: 108)
            .accessibilityLabel("Zoom departure code")
            .fullScreenCover(isPresented: $props.open) {
                BrightCode(image: image)
            }
        } else if !props.cards.isEmpty {
            GeometryReader { bounds in
                let width = props.cards.count == 1 ? bounds.size.width : (bounds.size.width - 8) / 2
                ScrollView(.horizontal) {
                    HStack(spacing: 8) {
                        ForEach(props.cards) { card in
                            VStack(spacing: 8) {
                                Text(card.label).font(.footnote).foregroundStyle(.secondary)
                                if let url = URL(string: card.uri), url.isFileURL {
                                    Button {
                                        props.label = card.label
                                        props.selected = url
                                        props.open = true
                                    } label: {
                                        TicketThumbnail(url: url)
                                    }
                                    .buttonStyle(.plain)
                                    .accessibilityLabel("Zoom " + card.label)
                                } else if card.error.isEmpty {
                                    ProgressView()
                                } else {
                                    Text(card.error).font(.footnote)
                                }
                            }
                            .frame(width: max(1, width), height: bounds.size.height)
                        }
                    }
                }
                .scrollPosition($position)
                .scrollIndicators(.hidden)
                // Measure in cards so a fold keeps even a partial swipe. The replacement list
                // initially reports zero before restoring its position, so only record user motion.
                .onScrollGeometryChange(for: CGFloat.self) { geometry in
                    geometry.contentOffset.x / max(1, width + 8)
                } action: { _, offset in
                    if position.isPositionedByUser && !props.open {
                        props.offset = min(CGFloat(max(0, props.cards.count - 2)), max(0, offset))
                    }
                }
                .onChange(of: width, initial: true) { _, value in
                    position.scrollTo(x: props.offset * (value + 8))
                }
            }
            .frame(height: 252)
            .fullScreenCover(isPresented: $props.open) {
                if let url = props.selected {
                    NavigationStack {
                        viewer(url)
                            .toolbar {
                                ToolbarItem(placement: .cancellationAction) {
                                    Button("Close", systemImage: "xmark") { props.open = false }
                                }
                            }
                    }
                    .tint(.primary)
                }
            }
        } else if let url = URL(string: props.uri), url.isFileURL {
            viewer(url)
        }
    }
}

private struct TicketThumbnail: View {
    let url: URL
    @State private var image: UIImage?

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image).resizable().scaledToFit()
            } else {
                Image(systemName: "doc")
            }
        }
        .task(id: url) {
            image = await Task.detached {
                if url.pathExtension == "jpg" {
                    return UIImage(contentsOfFile: url.path)?.preparingThumbnail(of: CGSize(width: 900, height: 900))
                }
                return PDFDocument(url: url)?.page(at: 0)?.thumbnail(of: CGSize(width: 900, height: 900), for: .cropBox)
            }.value
        }
    }
}

private struct BrightCode: View {
    let image: UIImage
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @State private var previous: CGFloat?

    private func brightness(_ active: Bool) {
        guard let screen = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.screen }).first else { return }
        if active, previous == nil {
            previous = screen.brightness
            screen.brightness = 1
        } else if !active, let previous {
            screen.brightness = previous
            self.previous = nil
        }
    }

    var body: some View {
        ZStack(alignment: .topTrailing) {
            Color.white.ignoresSafeArea()
            Image(uiImage: image).interpolation(.none).resizable().scaledToFit()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .accessibilityLabel("Departure code")
                .onTapGesture { dismiss() }
            Button("Close", systemImage: "xmark") { dismiss() }
                .labelStyle(.iconOnly).buttonStyle(.glass).tint(.black).padding()
        }
        .onChange(of: phase, initial: true) { _, value in brightness(value == .active) }
        .onDisappear { brightness(false) }
    }
}
