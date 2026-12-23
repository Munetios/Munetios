import SwiftUI
import WebKit

/// Owns the web view and everything the page asks the phone to do.
@MainActor
final class WebModel: NSObject, ObservableObject {
    static let origin = URL(string: "https://supervidplayer.net")!
    static let home = URL(string: "https://supervidplayer.net/supervidplayer/home")!

    /// nil follows the system; .dark gives white status bar icons over the video
    @Published var barScheme: ColorScheme?
    @Published var background = Color(red: 0x16 / 255, green: 0x08 / 255, blue: 0x22 / 255)
    let web: WKWebView
    private var downloads: [ObjectIdentifier: URL] = [:]

    override init() {
        let configuration = WKWebViewConfiguration()
        configuration.allowsInlineMediaPlayback = true
        configuration.allowsPictureInPictureMediaPlayback = true
        configuration.allowsAirPlayForMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []
        // With WKAppBoundDomains this turns on service workers, which saved videos need offline
        configuration.limitsNavigationsToAppBoundDomains = true
        configuration.preferences.isElementFullscreenEnabled = true
        configuration.applicationNameForUserAgent = "Version/18.0 Mobile/15E148 Safari/604.1 SuperVidPlayer/1.0"
        for script in Self.scripts() { configuration.userContentController.addUserScript(script) }
        web = WKWebView(frame: .zero, configuration: configuration)
        super.init()
        configuration.userContentController.add(WeakHandler(self), name: "svp")
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.isOpaque = false
        web.backgroundColor = .clear
        #if DEBUG
        web.isInspectable = true
        #endif
        web.load(URLRequest(url: Self.home))
    }

    /// The app layer runs before the page's own scripts. The stylesheet goes in as a style element.
    private static func scripts() -> [WKUserScript] {
        func file(_ name: String, _ type: String) -> String {
            guard let url = Bundle.main.url(forResource: name, withExtension: type, subdirectory: "Web") ?? Bundle.main.url(forResource: name, withExtension: type),
                  let text = try? String(contentsOf: url, encoding: .utf8) else {
                assertionFailure("\(name).\(type) is missing: run node scripts/build-web.mjs")
                return ""
            }
            return text
        }
        let css = (try? JSONSerialization.data(withJSONObject: [file("svp-app", "css")])).flatMap { String(data: $0, encoding: .utf8) } ?? "[\"\"]"
        let style = """
        (() => {
          if (window.top !== window || !/^\\/supervidplayer(?:\\/|$)/.test(location.pathname)) return;
          const node = document.createElement("style");
          node.textContent = \(css)[0];
          // After the page's own stylesheets, so the phone layout wins
          const add = () => (document.head || document.documentElement).append(node);
          add();
          document.addEventListener("DOMContentLoaded", add, { once: true });
        })();
        """
        // Google doesn't allow signing in inside a web view, so its button would only lead to an error page
        let signIn = """
        (() => {
          if (window.top !== window || !location.pathname.startsWith("/signin")) return;
          const node = document.createElement("style");
          node.textContent = "#googleSignIn, #googleSignInDivider { display: none !important }";
          document.documentElement.append(node);
        })();
        """
        return [file("svp-app-i18n", "js"), file("svp-app", "js"), style, signIn].map {
            WKUserScript(source: $0, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        }
    }

    func open(_ url: URL) {
        guard url.host() == Self.origin.host(), url.path().hasPrefix("/supervidplayer") else { return }
        web.callAsyncJavaScript("window.SVPApp ? window.SVPApp.open(url) : location.assign(url)", arguments: ["url": url.absoluteString], in: nil, in: .page)
    }

    fileprivate func receive(_ name: String, _ value: String) {
        switch name {
        case "setTheme":
            let light = value.hasPrefix("light")
            barScheme = value == "light" ? .light : .dark
            background = light ? Color(red: 0xFD / 255, green: 0xF0 / 255, blue: 0xF8 / 255) : Color(red: 0x16 / 255, green: 0x08 / 255, blue: 0x22 / 255)
        case "setPlaying":
            UIApplication.shared.isIdleTimerDisabled = value != "0"
        default:
            break
        }
    }

    private func present(_ controller: UIViewController) {
        guard var top = web.window?.rootViewController else { return }
        while let next = top.presentedViewController { top = next }
        controller.popoverPresentationController?.sourceView = web
        controller.popoverPresentationController?.sourceRect = CGRect(x: web.bounds.midX, y: web.bounds.midY, width: 0, height: 0)
        top.present(controller, animated: true)
    }
}

/// The content controller keeps its handler alive; this keeps the model out of that cycle.
private final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var model: WebModel?
    init(_ model: WebModel) { self.model = model }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == WebModel.origin.host(),
              let body = message.body as? [String: Any], let name = body["name"] as? String else { return }
        model?.receive(name, body["value"] as? String ?? "")
    }
}

// MARK: - Links, errors and downloads
extension WebModel: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        if action.shouldPerformDownload { return decisionHandler(.download) }
        let main = action.targetFrame?.isMainFrame ?? true
        if main, let scheme = url.scheme, ["http", "https", "mailto"].contains(scheme), url.host() != Self.origin.host() {
            UIApplication.shared.open(url)
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void) {
        let attachment = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased().hasPrefix("attachment") ?? false
        decisionHandler(attachment || !response.canShowMIMEType ? .download : .allow)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let code = (error as NSError).code
        guard code != NSURLErrorCancelled, (error as NSError).domain == NSURLErrorDomain else { return }
        // First launch without a connection: there is nothing cached yet, so offer a retry
        let alert = UIAlertController(title: String(localized: "offline.title"), message: String(localized: "offline.body"), preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: String(localized: "offline.retry"), style: .default) { [weak self] _ in self?.web.load(URLRequest(url: Self.home)) })
        present(alert)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
}

extension WebModel: WKDownloadDelegate {
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping @MainActor (URL?) -> Void) {
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appending(path: suggestedFilename.replacingOccurrences(of: "/", with: "-"))
        downloads[ObjectIdentifier(download)] = file
        completionHandler(file)
    }

    /// The share sheet offers Save Video, Save to Files and AirDrop
    func downloadDidFinish(_ download: WKDownload) {
        guard let file = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        sheet.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
        present(sheet)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let file = downloads.removeValue(forKey: ObjectIdentifier(download)) { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
        web.evaluateJavaScript("window.SVPApp?.saved(false)")
    }
}

// MARK: - New windows, permissions and dialogs
extension WebModel: WKUIDelegate {
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url {
            if url.host() == Self.origin.host() { webView.load(action.request) } else { UIApplication.shared.open(url) }
        }
        return nil
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) {
        // iOS still asks for the camera and microphone itself; this only skips the second, per-site question
        decisionHandler(origin.host == Self.origin.host() && frame.isMainFrame ? .grant : .deny)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor () -> Void) {
        guard web.window != nil else { return completionHandler() }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: String(localized: "dialog.ok"), style: .default) { _ in completionHandler() })
        present(alert)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void) {
        guard web.window != nil else { return completionHandler(false) }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: String(localized: "dialog.cancel"), style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: String(localized: "dialog.ok"), style: .default) { _ in completionHandler(true) })
        present(alert)
    }
}
