/**
 * Echo Gestion Native macOS Shell (Objective-C++20 / Cocoa + WKWebView)
 * - Application desktop legere (~2-3 Mo) sans Electron
 * - Serveur loopback HTTP local integre (127.0.0.1:47832) servant Resources/www/
 *   pour un mode 100 % offline avec origine securisee persistante (IndexedDB / localStorage / Micro)
 * - Notifications Push Natives macOS (UNUserNotificationCenter + NSStatusItem Menu Bar)
 * - Authentification Microsoft SSO native via fenetre WKWebView dediee
 * - Telechargements directs vers ~/Downloads (PDF, Excel, sauvegardes JSON blob:)
 */

#import <Cocoa/Cocoa.h>
#import <UserNotifications/UserNotifications.h>
#import <WebKit/WebKit.h>

#include <arpa/inet.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <atomic>
#include <cctype>
#include <cstdint>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <string>
#include <thread>
#include <vector>

namespace fs = std::filesystem;

#ifndef ECHO_APP_VERSION
#define ECHO_APP_VERSION "2.0.3"
#endif

namespace {

constexpr uint16_t kDefaultPort = 47832;
constexpr uint16_t kMaxPortAttempts = 10;

std::string toLowerAscii(std::string s) {
    for (char& ch : s) {
        ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    }
    return s;
}

std::string mimeTypeForPath(const fs::path& p) {
    std::string ext = toLowerAscii(p.extension().string());
    if (ext == ".html" || ext == ".htm") return "text/html; charset=utf-8";
    if (ext == ".js" || ext == ".mjs") return "application/javascript; charset=utf-8";
    if (ext == ".css") return "text/css; charset=utf-8";
    if (ext == ".json") return "application/json; charset=utf-8";
    if (ext == ".webmanifest") return "application/manifest+json; charset=utf-8";
    if (ext == ".png") return "image/png";
    if (ext == ".jpg" || ext == ".jpeg") return "image/jpeg";
    if (ext == ".svg") return "image/svg+xml";
    if (ext == ".ico") return "image/x-icon";
    if (ext == ".webp") return "image/webp";
    if (ext == ".woff") return "font/woff";
    if (ext == ".woff2") return "font/woff2";
    if (ext == ".ttf") return "font/ttf";
    if (ext == ".wasm") return "application/wasm";
    if (ext == ".wav") return "audio/wav";
    if (ext == ".mp3") return "audio/mpeg";
    if (ext == ".txt") return "text/plain; charset=utf-8";
    return "application/octet-stream";
}

std::string urlDecode(const std::string& input) {
    std::string out;
    out.reserve(input.size());
    for (size_t i = 0; i < input.size(); ++i) {
        if (input[i] == '%' && i + 2 < input.size() &&
            std::isxdigit(static_cast<unsigned char>(input[i + 1])) &&
            std::isxdigit(static_cast<unsigned char>(input[i + 2]))) {
            unsigned int val = 0;
            std::sscanf(input.substr(i + 1, 2).c_str(), "%x", &val);
            out.push_back(static_cast<char>(val));
            i += 2;
        } else {
            out.push_back(input[i]);
        }
    }
    return out;
}

bool sendAll(int fd, const char* data, size_t len) {
    size_t sent = 0;
    while (sent < len) {
        ssize_t n = ::send(fd, data + sent, len - sent, 0);
        if (n <= 0) return false;
        sent += static_cast<size_t>(n);
    }
    return true;
}

class LoopbackStaticServer {
public:
    LoopbackStaticServer() = default;
    ~LoopbackStaticServer() { stop(); }

    bool start(const fs::path& wwwRoot) {
        if (running_.load()) return true;
        std::error_code ec;
        root_ = fs::weakly_canonical(wwwRoot, ec);
        if (ec || !fs::exists(root_)) return false;

        for (uint16_t offset = 0; offset < kMaxPortAttempts; ++offset) {
            uint16_t candidate = static_cast<uint16_t>(kDefaultPort + offset);
            int fd = ::socket(AF_INET, SOCK_STREAM, 0);
            if (fd < 0) continue;

            int reuse = 1;
            ::setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &reuse, sizeof(reuse));

            sockaddr_in addr{};
            addr.sin_family = AF_INET;
            addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
            addr.sin_port = htons(candidate);

            if (::bind(fd, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) == 0 &&
                ::listen(fd, 64) == 0) {
                listenFd_ = fd;
                port_ = candidate;
                running_.store(true);
                acceptThread_ = std::thread([this]() { acceptLoop(); });
                return true;
            }
            ::close(fd);
        }
        return false;
    }

    void stop() {
        running_.store(false);
        int fd = listenFd_.exchange(-1);
        if (fd >= 0) {
            ::shutdown(fd, SHUT_RDWR);
            ::close(fd);
        }
        if (acceptThread_.joinable()) {
            acceptThread_.join();
        }
    }

    uint16_t port() const { return port_; }

private:
    void acceptLoop() {
        while (running_.load()) {
            int lfd = listenFd_.load();
            if (lfd < 0) break;

            sockaddr_in clientAddr{};
            socklen_t clientLen = sizeof(clientAddr);
            int clientFd = ::accept(lfd, reinterpret_cast<sockaddr*>(&clientAddr), &clientLen);
            if (clientFd < 0) {
                if (!running_.load()) break;
                continue;
            }

            std::thread([this, clientFd]() {
                handleClient(clientFd);
                ::close(clientFd);
            }).detach();
        }
    }

    void handleClient(int fd) const {
        timeval tv{5, 0};
        ::setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));

        std::string req;
        char buf[4096];
        while (req.find("\r\n\r\n") == std::string::npos && req.size() < 32768) {
            ssize_t n = ::recv(fd, buf, sizeof(buf), 0);
            if (n <= 0) return;
            req.append(buf, static_cast<size_t>(n));
        }

        size_t lineEnd = req.find("\r\n");
        if (lineEnd == std::string::npos) return;
        std::string line = req.substr(0, lineEnd);

        size_t sp1 = line.find(' ');
        size_t sp2 = (sp1 != std::string::npos) ? line.find(' ', sp1 + 1) : std::string::npos;
        if (sp1 == std::string::npos || sp2 == std::string::npos) return;

        std::string method = line.substr(0, sp1);
        std::string rawTarget = line.substr(sp1 + 1, sp2 - sp1 - 1);

        if (method != "GET" && method != "HEAD") {
            const std::string resp =
                "HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
            sendAll(fd, resp.data(), resp.size());
            return;
        }

        size_t qPos = rawTarget.find('?');
        std::string rawPath = (qPos != std::string::npos) ? rawTarget.substr(0, qPos) : rawTarget;
        std::string rel = urlDecode(rawPath);
        if (rel.empty() || rel == "/") rel = "/index.html";
        while (!rel.empty() && rel.front() == '/') rel.erase(rel.begin());

        std::error_code ec;
        fs::path candidate = fs::weakly_canonical(root_ / rel, ec);
        std::string rootStr = root_.string();
        std::string candStr = candidate.string();
        bool insideRoot = !ec && candStr.rfind(rootStr, 0) == 0 &&
                          (candStr.size() == rootStr.size() || candStr[rootStr.size()] == '/');

        if (!insideRoot || !fs::exists(candidate, ec) || fs::is_directory(candidate, ec)) {
            fs::path fallback = root_ / "index.html";
            if (fs::exists(fallback, ec)) {
                candidate = fallback;
            } else {
                const std::string notFound =
                    "HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\nConnection: close\r\n\r\nNot Found";
                sendAll(fd, notFound.data(), notFound.size());
                return;
            }
        }

        std::ifstream file(candidate, std::ios::binary | std::ios::ate);
        if (!file.is_open()) {
            const std::string errResp =
                "HTTP/1.1 500 Internal Server Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
            sendAll(fd, errResp.data(), errResp.size());
            return;
        }

        std::streamsize size = file.tellg();
        file.seekg(0, std::ios::beg);
        std::vector<char> body(static_cast<size_t>(std::max<std::streamsize>(0, size)));
        if (size > 0 && !file.read(body.data(), size)) {
            return;
        }

        std::string mime = mimeTypeForPath(candidate);
        std::string cacheControl = (candidate.filename() == "index.html" || candidate.filename() == "sw.js")
            ? "no-cache"
            : "public, max-age=31536000, immutable";

        std::string header =
            "HTTP/1.1 200 OK\r\n"
            "Content-Type: " + mime + "\r\n"
            "Content-Length: " + std::to_string(body.size()) + "\r\n"
            "Cache-Control: " + cacheControl + "\r\n"
            "Connection: close\r\n\r\n";

        if (!sendAll(fd, header.data(), header.size())) return;
        if (method != "HEAD" && !body.empty()) {
            sendAll(fd, body.data(), body.size());
        }
    }

    fs::path root_;
    std::atomic<int> listenFd_{-1};
    std::atomic<bool> running_{false};
    uint16_t port_{0};
    std::thread acceptThread_;
};

NSString* escapeJsString(NSString* s) {
    if (!s) return @"";
    NSMutableString* out = [NSMutableString stringWithCapacity:s.length + 16];
    for (NSUInteger i = 0; i < s.length; ++i) {
        unichar ch = [s characterAtIndex:i];
        switch (ch) {
            case '\\': [out appendString:@"\\\\"]; break;
            case '"':  [out appendString:@"\\\""]; break;
            case '\'': [out appendString:@"\\'"]; break;
            case '\n': [out appendString:@"\\n"]; break;
            case '\r': [out appendString:@"\\r"]; break;
            case '\t': [out appendString:@"\\t"]; break;
            default:   [out appendFormat:@"%C", ch]; break;
        }
    }
    return out;
}

NSString* extractQueryParam(NSString* raw, NSString* key) {
    if (!raw || !key) return @"";
    NSArray<NSString*>* pairs = [raw componentsSeparatedByString:@"&"];
    NSString* prefix = [key stringByAppendingString:@"="];
    for (NSString* pair in pairs) {
        if ([pair hasPrefix:prefix]) {
            NSString* val = [pair substringFromIndex:prefix.length];
            val = [val stringByReplacingOccurrencesOfString:@"+" withString:@" "];
            NSString* decoded = [val stringByRemovingPercentEncoding];
            return decoded ?: val;
        }
    }
    return @"";
}

bool isAllowedInternalOrAuthUrl(NSURL* url, uint16_t localPort) {
    if (!url) return false;
    NSString* scheme = [url.scheme lowercaseString];
    if ([scheme isEqualToString:@"blob"] || [scheme isEqualToString:@"data"] ||
        [scheme isEqualToString:@"about"]) {
        return true;
    }

    NSString* host = [url.host lowercaseString];
    if (localPort > 0 && ([host isEqualToString:@"127.0.0.1"] || [host isEqualToString:@"localhost"]) &&
        url.port.unsignedShortValue == localPort) {
        return true;
    }

    NSArray<NSString*>* authDomains = @[
        @"login.microsoftonline.com",
        @"login.live.com",
        @"login.microsoft.com",
        @"aadcdn.msauth.net",
        @"aadcdn.msftauth.net",
        @"echo-gestion-d2fd2.firebaseapp.com",
        @"echo-gestion-d2fd2.web.app",
        @"accounts.google.com"
    ];
    for (NSString* domain in authDomains) {
        if ([host isEqualToString:domain] ||
            [host hasSuffix:[@"." stringByAppendingString:domain]]) {
            return true;
        }
    }
    return false;
}

} // namespace

@class AppDelegate;

@interface OAuthPopupController : NSObject <NSWindowDelegate, WKNavigationDelegate>
@property (nonatomic, copy) NSString* requestId;
@property (nonatomic, strong) NSWindow* window;
@property (nonatomic, strong) WKWebView* webView;
@property (nonatomic, assign) BOOL resolved;
@property (nonatomic, weak) AppDelegate* owner;
- (instancetype)initWithOwner:(AppDelegate*)owner
                    requestId:(NSString*)requestId
                 parentWindow:(NSWindow*)parentWindow;
- (void)closePopup;
@end

@interface AppDelegate : NSObject <
    NSApplicationDelegate,
    NSWindowDelegate,
    WKNavigationDelegate,
    WKUIDelegate,
    WKScriptMessageHandler,
    WKDownloadDelegate,
    UNUserNotificationCenterDelegate>

@property (nonatomic, strong) NSWindow* window;
@property (nonatomic, strong) WKWebView* webView;
@property (nonatomic, strong) NSStatusItem* statusItem;
@property (nonatomic, strong) OAuthPopupController* oauthPopup;
@property (nonatomic, strong) NSMutableDictionary<NSValue*, NSString*>* downloadNames;
@property (nonatomic, assign) BOOL minimizeToTrayOnClose;
@property (nonatomic, assign) BOOL trayHintShown;
@property (nonatomic, assign) BOOL isQuitting;
@property (nonatomic, copy) NSString* targetUrl;

- (void)resolveOAuthInWebView:(NSString*)requestId jsonPayload:(NSString*)jsonPayload;
- (void)showNativeNotification:(NSString*)title body:(NSString*)body tabId:(NSString*)tabId;
- (void)restoreAndFocusWindow;
- (void)navigateToTab:(NSString*)tabId;
@end

@implementation OAuthPopupController

- (instancetype)initWithOwner:(AppDelegate*)owner
                    requestId:(NSString*)requestId
                 parentWindow:(NSWindow*)parentWindow {
    self = [super init];
    if (!self) return nil;

    _owner = owner;
    _requestId = [requestId copy];
    _resolved = NO;

    NSRect frame = NSMakeRect(0, 0, 580, 720);
    NSWindowStyleMask style =
        NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable;
    _window = [[NSWindow alloc] initWithContentRect:frame
                                          styleMask:style
                                            backing:NSBackingStoreBuffered
                                              defer:NO];
    _window.title = @"Connexion Microsoft - Echo Gestion";
    _window.delegate = self;
    _window.releasedWhenClosed = NO;

    if (parentWindow) {
        NSRect pFrame = parentWindow.frame;
        CGFloat x = pFrame.origin.x + (pFrame.size.width - frame.size.width) * 0.5;
        CGFloat y = pFrame.origin.y + (pFrame.size.height - frame.size.height) * 0.5;
        [_window setFrameOrigin:NSMakePoint(x, y)];
    } else {
        [_window center];
    }

    WKWebViewConfiguration* config = [[WKWebViewConfiguration alloc] init];
    config.websiteDataStore = [WKWebsiteDataStore defaultDataStore];
    _webView = [[WKWebView alloc] initWithFrame:_window.contentView.bounds configuration:config];
    _webView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    _webView.navigationDelegate = self;
    [_window.contentView addSubview:_webView];

    [_window makeKeyAndOrderFront:nil];

    NSString* authUrlStr =
        @"https://login.microsoftonline.com/d64f809a-e0da-4724-abb6-6f2aac3bdef9/oauth2/v2.0/authorize"
        @"?client_id=923f3b0a-2e31-4e6a-b59f-0eac502aaf70"
        @"&response_type=id_token+token"
        @"&redirect_uri=https%3A%2F%2Fecho-gestion-d2fd2.firebaseapp.com%2F__%2Fauth%2Fhandler"
        @"&scope=openid+email+profile+User.Read"
        @"&response_mode=fragment"
        @"&prompt=select_account";

    NSURL* url = [NSURL URLWithString:authUrlStr];
    if (url) {
        [_webView loadRequest:[NSURLRequest requestWithURL:url]];
    }
    return self;
}

- (void)inspectUrl:(NSURL*)url {
    if (self.resolved || !url) return;
    NSString* urlStr = url.absoluteString ?: @"";

    if ([urlStr containsString:@"id_token="] || [urlStr containsString:@"access_token="]) {
        NSString* rawParams = url.fragment.length > 0 ? url.fragment : (url.query ?: @"");
        NSString* idToken = extractQueryParam(rawParams, @"id_token");
        NSString* accessToken = extractQueryParam(rawParams, @"access_token");
        self.resolved = YES;

        NSString* json = [NSString stringWithFormat:
            @"{\"idToken\":\"%@\",\"accessToken\":\"%@\"}",
            escapeJsString(idToken), escapeJsString(accessToken)];
        [self.owner resolveOAuthInWebView:self.requestId jsonPayload:json];
        [self closePopup];
        return;
    }

    if ([urlStr containsString:@"error="] &&
        ([urlStr containsString:@"firebaseapp.com"] ||
         [urlStr containsString:@"login.microsoftonline.com"])) {
        NSString* rawParams = url.fragment.length > 0 ? url.fragment : (url.query ?: @"");
        NSString* errDesc = extractQueryParam(rawParams, @"error_description");
        if (errDesc.length == 0) errDesc = extractQueryParam(rawParams, @"error");
        if (errDesc.length == 0) errDesc = @"Erreur lors de la connexion Microsoft.";
        self.resolved = YES;

        NSString* json = [NSString stringWithFormat:@"{\"error\":\"%@\"}", escapeJsString(errDesc)];
        [self.owner resolveOAuthInWebView:self.requestId jsonPayload:json];
        [self closePopup];
    }
}

- (void)closePopup {
    if (self.window) {
        dispatch_async(dispatch_get_main_queue(), ^{
            [self.window close];
        });
    }
}

- (void)webView:(WKWebView*)webView
    decidePolicyForNavigationAction:(WKNavigationAction*)navigationAction
                    decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
    (void)webView;
    NSURL* url = navigationAction.request.URL;
    [self inspectUrl:url];
    if (self.resolved) {
        decisionHandler(WKNavigationActionPolicyCancel);
        return;
    }
    decisionHandler(WKNavigationActionPolicyAllow);
}

- (void)webView:(WKWebView*)webView
    didReceiveServerRedirectForProvisionalNavigation:(WKNavigation*)navigation {
    (void)navigation;
    [self inspectUrl:webView.URL];
}

- (void)webView:(WKWebView*)webView didFinishNavigation:(WKNavigation*)navigation {
    (void)navigation;
    [self inspectUrl:webView.URL];
}

- (void)windowWillClose:(NSNotification*)notification {
    (void)notification;
    if (!self.resolved) {
        self.resolved = YES;
        [self.owner resolveOAuthInWebView:self.requestId
                              jsonPayload:@"{\"error\":\"La fenêtre de connexion Microsoft a été fermée.\"}"];
    }
    self.webView.navigationDelegate = nil;
    self.webView = nil;
    if (self.owner.oauthPopup == self) {
        self.owner.oauthPopup = nil;
    }
}

@end

@implementation AppDelegate {
    LoopbackStaticServer server_;
}

- (void)dealloc {
    server_.stop();
}

- (BOOL)hasBundleIdentifier {
    return [NSBundle mainBundle].bundleIdentifier.length > 0;
}

- (NSURL*)downloadsDirectoryUrl {
    NSArray<NSURL*>* urls = [[NSFileManager defaultManager]
        URLsForDirectory:NSDownloadsDirectory
               inDomains:NSUserDomainMask];
    if (urls.count > 0) return urls.firstObject;
    return [NSURL fileURLWithPath:NSHomeDirectory()];
}

- (void)setupMainMenu {
    NSMenu* mainMenu = [[NSMenu alloc] init];

    // App Menu
    NSMenuItem* appMenuItem = [[NSMenuItem alloc] init];
    [mainMenu addItem:appMenuItem];
    NSMenu* appMenu = [[NSMenu alloc] initWithTitle:@"Echo Gestion"];
    [appMenu addItemWithTitle:@"À propos d'Echo Gestion"
                       action:@selector(orderFrontStandardAboutPanel:)
                keyEquivalent:@""];
    [appMenu addItem:[NSMenuItem separatorItem]];
    NSMenuItem* hideItem = [appMenu addItemWithTitle:@"Masquer Echo Gestion"
                                              action:@selector(hide:)
                                       keyEquivalent:@"h"];
    hideItem.target = NSApp;
    NSMenuItem* hideOthersItem = [appMenu addItemWithTitle:@"Masquer les autres"
                                                    action:@selector(hideOtherApplications:)
                                             keyEquivalent:@"h"];
    hideOthersItem.keyEquivalentModifierMask = NSEventModifierFlagOption | NSEventModifierFlagCommand;
    hideOthersItem.target = NSApp;
    NSMenuItem* showAllItem = [appMenu addItemWithTitle:@"Tout afficher"
                                                 action:@selector(unhideAllApplications:)
                                          keyEquivalent:@""];
    showAllItem.target = NSApp;
    [appMenu addItem:[NSMenuItem separatorItem]];
    NSMenuItem* quitItem = [[NSMenuItem alloc] initWithTitle:@"Quitter Echo Gestion"
                                                      action:@selector(quitFromMenu:)
                                               keyEquivalent:@"q"];
    quitItem.target = self;
    [appMenu addItem:quitItem];
    [appMenuItem setSubmenu:appMenu];

    // Edit Menu (obligatoire pour Cmd+C / Cmd+V / Cmd+A dans WKWebView)
    NSMenuItem* editMenuItem = [[NSMenuItem alloc] init];
    [mainMenu addItem:editMenuItem];
    NSMenu* editMenu = [[NSMenu alloc] initWithTitle:@"Édition"];
    [editMenu addItemWithTitle:@"Annuler" action:@selector(undo:) keyEquivalent:@"z"];
    NSMenuItem* redoItem = [editMenu addItemWithTitle:@"Rétablir" action:@selector(redo:) keyEquivalent:@"Z"];
    redoItem.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
    [editMenu addItem:[NSMenuItem separatorItem]];
    [editMenu addItemWithTitle:@"Couper" action:@selector(cut:) keyEquivalent:@"x"];
    [editMenu addItemWithTitle:@"Copier" action:@selector(copy:) keyEquivalent:@"c"];
    [editMenu addItemWithTitle:@"Coller" action:@selector(paste:) keyEquivalent:@"v"];
    [editMenu addItemWithTitle:@"Tout sélectionner" action:@selector(selectAll:) keyEquivalent:@"a"];
    [editMenuItem setSubmenu:editMenu];

    // View Menu
    NSMenuItem* viewMenuItem = [[NSMenuItem alloc] init];
    [mainMenu addItem:viewMenuItem];
    NSMenu* viewMenu = [[NSMenu alloc] initWithTitle:@"Affichage"];
    NSMenuItem* reloadItem = [[NSMenuItem alloc] initWithTitle:@"Recharger"
                                                        action:@selector(reloadWebView:)
                                                 keyEquivalent:@"r"];
    reloadItem.target = self;
    [viewMenu addItem:reloadItem];
    NSMenuItem* fsItem = [[NSMenuItem alloc] initWithTitle:@"Plein écran"
                                                    action:@selector(toggleFullScreenAction:)
                                             keyEquivalent:@"f"];
    fsItem.keyEquivalentModifierMask = NSEventModifierFlagControl | NSEventModifierFlagCommand;
    fsItem.target = self;
    [viewMenu addItem:fsItem];
    NSMenuItem* dlItem = [[NSMenuItem alloc] initWithTitle:@"Ouvrir Téléchargements"
                                                    action:@selector(openDownloadsFolder:)
                                             keyEquivalent:@""];
    dlItem.target = self;
    [viewMenu addItem:dlItem];
    [viewMenuItem setSubmenu:viewMenu];

    // Window Menu
    NSMenuItem* winMenuItem = [[NSMenuItem alloc] init];
    [mainMenu addItem:winMenuItem];
    NSMenu* winMenu = [[NSMenu alloc] initWithTitle:@"Fenêtre"];
    [winMenu addItemWithTitle:@"Réduire" action:@selector(performMiniaturize:) keyEquivalent:@"m"];
    [winMenu addItemWithTitle:@"Fermer la fenêtre" action:@selector(performClose:) keyEquivalent:@"w"];
    [winMenuItem setSubmenu:winMenu];

    [NSApp setMainMenu:mainMenu];
    [NSApp setWindowsMenu:winMenu];
}

- (void)setupStatusItem {
    self.statusItem = [[NSStatusBar systemStatusBar]
        statusItemWithLength:NSSquareStatusItemLength];
    NSStatusBarButton* btn = self.statusItem.button;
    if (btn) {
        NSImage* icon = [[NSApp applicationIconImage] copy];
        if (!icon) {
            icon = [NSImage imageWithSystemSymbolName:@"building.2.fill"
                             accessibilityDescription:@"Echo Gestion"];
        }
        [icon setSize:NSMakeSize(18, 18)];
        btn.image = icon;
        btn.toolTip = [NSString stringWithFormat:@"Echo Gestion v%s", ECHO_APP_VERSION];
    }

    NSMenu* trayMenu = [[NSMenu alloc] init];
    NSMenuItem* openItem = [[NSMenuItem alloc] initWithTitle:@"Ouvrir Echo Gestion"
                                                      action:@selector(restoreAndFocusWindow)
                                               keyEquivalent:@""];
    openItem.target = self;
    [trayMenu addItem:openItem];

    NSMenuItem* fsItem = [[NSMenuItem alloc] initWithTitle:@"Plein écran"
                                                    action:@selector(toggleFullScreenAction:)
                                             keyEquivalent:@""];
    fsItem.target = self;
    [trayMenu addItem:fsItem];

    NSMenuItem* dlItem = [[NSMenuItem alloc] initWithTitle:@"Dossier Téléchargements"
                                                    action:@selector(openDownloadsFolder:)
                                             keyEquivalent:@""];
    dlItem.target = self;
    [trayMenu addItem:dlItem];

    NSMenuItem* testNotifItem = [[NSMenuItem alloc] initWithTitle:@"Tester une notification"
                                                           action:@selector(sendTestNotification:)
                                                    keyEquivalent:@""];
    testNotifItem.target = self;
    [trayMenu addItem:testNotifItem];

    [trayMenu addItem:[NSMenuItem separatorItem]];

    NSMenuItem* quitItem = [[NSMenuItem alloc] initWithTitle:@"Quitter"
                                                      action:@selector(quitFromMenu:)
                                               keyEquivalent:@""];
    quitItem.target = self;
    [trayMenu addItem:quitItem];

    self.statusItem.menu = trayMenu;
}

- (void)setupNotifications {
    if (![self hasBundleIdentifier]) return;
    UNUserNotificationCenter* center = [UNUserNotificationCenter currentNotificationCenter];
    center.delegate = self;
    [center requestAuthorizationWithOptions:(UNAuthorizationOptionAlert |
                                             UNAuthorizationOptionSound |
                                             UNAuthorizationOptionBadge)
                          completionHandler:^(BOOL granted, NSError* error) {
        (void)granted;
        (void)error;
    }];
}

- (void)showNativeNotification:(NSString*)title body:(NSString*)body tabId:(NSString*)tabId {
    if (![self hasBundleIdentifier]) return;

    UNMutableNotificationContent* content = [[UNMutableNotificationContent alloc] init];
    content.title = title.length > 0 ? title : @"Echo Gestion";
    content.body = body ?: @"";
    content.sound = [UNNotificationSound defaultSound];
    if (tabId.length > 0) {
        content.userInfo = @{@"tabId": tabId};
    }

    NSString* ident = [[NSUUID UUID] UUIDString];
    UNNotificationRequest* req = [UNNotificationRequest requestWithIdentifier:ident
                                                                      content:content
                                                                      trigger:nil];
    [[UNUserNotificationCenter currentNotificationCenter] addNotificationRequest:req
                                                           withCompletionHandler:nil];
}

- (void)restoreAndFocusWindow {
    dispatch_async(dispatch_get_main_queue(), ^{
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
        if (@available(macOS 14.0, *)) {
            [NSApp activate];
        } else {
            [NSApp activateIgnoringOtherApps:YES];
        }
#pragma clang diagnostic pop
        if ([self.window isMiniaturized]) {
            [self.window deminiaturize:nil];
        }
        [self.window makeKeyAndOrderFront:nil];
    });
}

- (void)navigateToTab:(NSString*)tabId {
    if (!self.webView || tabId.length == 0) return;
    NSString* js = [NSString stringWithFormat:
        @"window.dispatchEvent(new CustomEvent('ai-action', { detail: { action: 'navigateToTab', args: { tabId: '%@' } } }));",
        escapeJsString(tabId)];
    [self.webView evaluateJavaScript:js completionHandler:nil];
}

- (void)resolveOAuthInWebView:(NSString*)requestId jsonPayload:(NSString*)jsonPayload {
    if (!self.webView || requestId.length == 0) return;
    NSString* js = [NSString stringWithFormat:
        @"window.__echoResolveNativeOAuth && window.__echoResolveNativeOAuth('%@', %@);",
        escapeJsString(requestId), jsonPayload];
    dispatch_async(dispatch_get_main_queue(), ^{
        [self.webView evaluateJavaScript:js completionHandler:nil];
    });
}

- (void)resolveCacheClearInWebView:(NSString*)requestId success:(BOOL)ok {
    if (!self.webView || requestId.length == 0) return;
    NSString* js = [NSString stringWithFormat:
        @"window.__echoResolveNativeCache && window.__echoResolveNativeCache('%@', %@);",
        escapeJsString(requestId), ok ? @"true" : @"false"];
    dispatch_async(dispatch_get_main_queue(), ^{
        [self.webView evaluateJavaScript:js completionHandler:nil];
    });
}

- (void)clearWebViewCacheOnly:(NSString*)requestId {
    NSSet<NSString*>* types = [NSSet setWithArray:@[
        WKWebsiteDataTypeDiskCache,
        WKWebsiteDataTypeMemoryCache
    ]];
    [[WKWebsiteDataStore defaultDataStore]
        removeDataOfTypes:types
            modifiedSince:[NSDate distantPast]
        completionHandler:^{
            [self resolveCacheClearInWebView:requestId success:YES];
        }];
}

- (void)openDownloadsFolder:(id)sender {
    (void)sender;
    [[NSWorkspace sharedWorkspace] openURL:[self downloadsDirectoryUrl]];
}

- (void)reloadWebView:(id)sender {
    (void)sender;
    [self.webView reload];
}

- (void)toggleFullScreenAction:(id)sender {
    (void)sender;
    [self.window toggleFullScreen:nil];
}

- (void)sendTestNotification:(id)sender {
    (void)sender;
    [self showNativeNotification:@"Echo Gestion"
                            body:@"Les notifications push macOS fonctionnent correctement !"
                           tabId:@""];
}

- (void)quitFromMenu:(id)sender {
    (void)sender;
    self.isQuitting = YES;
    [NSApp terminate:nil];
}

- (NSString*)resolveTargetUrl {
    // 1. CLI --dev / --local / --url=...
    NSArray<NSString*>* args = [[NSProcessInfo processInfo] arguments];
    for (NSUInteger i = 1; i < args.count; ++i) {
        NSString* arg = args[i];
        if ([arg isEqualToString:@"--dev"] || [arg isEqualToString:@"--local"]) {
            return @"http://127.0.0.1:5173/";
        }
        if ([arg hasPrefix:@"--url="]) {
            return [arg substringFromIndex:6];
        }
    }

    // 2. Bundle offline Resources/www/index.html via loopback HTTP server
    NSString* resPath = [[NSBundle mainBundle] resourcePath];
    std::vector<fs::path> candidates;
    if (resPath.length > 0) {
        candidates.emplace_back(fs::path([resPath UTF8String]) / "www");
    }
    NSString* execDir = [[[NSBundle mainBundle] executablePath] stringByDeletingLastPathComponent];
    if (execDir.length > 0) {
        fs::path binDir([execDir UTF8String]);
        candidates.emplace_back(binDir / "www");
        candidates.emplace_back(binDir.parent_path().parent_path() / "dist");
    }

    for (const fs::path& dir : candidates) {
        std::error_code ec;
        if (fs::exists(dir / "index.html", ec) && server_.start(dir)) {
            return [NSString stringWithFormat:@"http://127.0.0.1:%u/index.html", server_.port()];
        }
    }
    return @"https://echo-gestion-d2fd2.web.app/";
}

- (void)applicationDidFinishLaunching:(NSNotification*)notification {
    (void)notification;
    self.downloadNames = [NSMutableDictionary dictionary];

    [self setupMainMenu];
    [self setupNotifications];
    [self setupStatusItem];

    self.targetUrl = [self resolveTargetUrl];

    // Window dimensions matching Windows shell
    NSScreen* screen = [NSScreen mainScreen];
    NSRect visible = screen ? screen.visibleFrame : NSMakeRect(0, 0, 1280, 800);
    CGFloat winW = std::max<CGFloat>(1024.0, std::min<CGFloat>(1280.0, visible.size.width - 80.0));
    CGFloat winH = std::max<CGFloat>(740.0, std::min<CGFloat>(820.0, visible.size.height - 60.0));
    CGFloat posX = visible.origin.x + (visible.size.width - winW) * 0.5;
    CGFloat posY = visible.origin.y + (visible.size.height - winH) * 0.5;

    NSWindowStyleMask style = NSWindowStyleMaskTitled |
                              NSWindowStyleMaskClosable |
                              NSWindowStyleMaskMiniaturizable |
                              NSWindowStyleMaskResizable;

    self.window = [[NSWindow alloc] initWithContentRect:NSMakeRect(posX, posY, winW, winH)
                                              styleMask:style
                                                backing:NSBackingStoreBuffered
                                                  defer:NO];
    self.window.title = [NSString stringWithFormat:@"Echo Gestion v%s", ECHO_APP_VERSION];
    self.window.minSize = NSMakeSize(900, 620);
    self.window.backgroundColor = [NSColor colorWithCalibratedRed:15.0/255.0 green:23.0/255.0 blue:42.0/255.0 alpha:1.0];
    self.window.collectionBehavior = NSWindowCollectionBehaviorFullScreenPrimary;
    self.window.delegate = self;

    // WKWebView setup + ECHO_NATIVE_CPP bridge
    WKWebViewConfiguration* config = [[WKWebViewConfiguration alloc] init];
    config.websiteDataStore = [WKWebsiteDataStore defaultDataStore];
    config.mediaTypesRequiringUserActionForPlayback = WKAudiovisualMediaTypeNone;
    @try {
        [config.preferences setValue:@YES forKey:@"developerExtrasEnabled"];
    } @catch (NSException* ignored) {}

    WKUserContentController* ucc = [[WKUserContentController alloc] init];
    [ucc addScriptMessageHandler:self name:@"echoNative"];

    std::string bridgeJsUtf8 = std::string(R"JS(
        (function() {
            const post = (msg) => {
                try { window.webkit.messageHandlers.echoNative.postMessage(msg); } catch {}
            };
            let seq = 0;
            const oauthPending = new Map();
            const cachePending = new Map();

            window.__echoResolveNativeOAuth = (id, payload) => {
                const entry = oauthPending.get(id);
                if (!entry) return;
                oauthPending.delete(id);
                entry.resolve(payload);
            };
            window.__echoResolveNativeCache = (id, ok) => {
                const entry = cachePending.get(id);
                if (!entry) return;
                cachePending.delete(id);
                entry.resolve({ success: !!ok });
            };

            const loginWithMicrosoft = () => new Promise((resolve) => {
                const id = 'ms_' + (++seq) + '_' + Date.now();
                oauthPending.set(id, { resolve });
                post('MS_LOGIN:' + id);
            });

            const clearAppCache = () => new Promise((resolve) => {
                const id = 'cache_' + (++seq) + '_' + Date.now();
                cachePending.set(id, { resolve });
                post('CLEAR_CACHE:' + id);
            });

            window.ECHO_NATIVE_CPP = {
                version: ')JS") + ECHO_APP_VERSION + R"JS(',
                platform: 'darwin-wkwebview',
                isNativeCpp: true,
                isMacOS: true,
                migratedFromElectron: false,
                notify: (title, body, opts = {}) => {
                    const t = String(title || 'Echo Gestion').replace(/[\r\n|]/g, ' ');
                    const b = String(body || '').replace(/[\r\n|]/g, ' ');
                    const tab = String((opts && opts.tabId) || '').replace(/[\r\n|]/g, '');
                    post('NOTIFY:' + t + '|' + b + '|' + tab);
                },
                focusWindow: () => post('FOCUS_WINDOW'),
                toggleFullscreen: () => post('TOGGLE_FULLSCREEN'),
                openDownloadsFolder: () => post('OPEN_DOWNLOADS'),
                setMinimizeToTray: (enabled) => post('SET_TRAY_ON_CLOSE:' + (enabled ? '1' : '0')),
                loginWithMicrosoft,
                clearAppCache
            };

            window.electronAPI = {
                isElectron: false,
                isNativeCpp: true,
                platform: 'darwin',
                getAppVersion: async () => ')JS" + ECHO_APP_VERSION + R"JS(',
                clearAppCache,
                loginWithMicrosoft
            };

            try {
                const savedTray = localStorage.getItem('echo_tray_on_close');
                if (savedTray === 'true') post('SET_TRAY_ON_CLOSE:1');
            } catch {}

            class EchoNativeNotification extends EventTarget {
                static get permission() { return 'granted'; }
                static requestPermission(cb) {
                    if (typeof cb === 'function') cb('granted');
                    return Promise.resolve('granted');
                }
                constructor(title, options = {}) {
                    super();
                    this.title = String(title || 'Echo Gestion');
                    this.body = String(options?.body || '');
                    const tabId = (options && options.data && options.data.tabId) || '';
                    window.ECHO_NATIVE_CPP.notify(this.title, this.body, { tabId });
                }
                close() {}
            }
            try {
                Object.defineProperty(window, 'Notification', {
                    value: EchoNativeNotification,
                    configurable: true,
                    writable: true
                });
            } catch {}
        })();
    )JS";
    NSString* bridgeScript = [NSString stringWithUTF8String:bridgeJsUtf8.c_str()];

    WKUserScript* userScript = [[WKUserScript alloc]
          initWithSource:bridgeScript
           injectionTime:WKUserScriptInjectionTimeAtDocumentStart
        forMainFrameOnly:YES];
    [ucc addUserScript:userScript];
    config.userContentController = ucc;

    self.webView = [[WKWebView alloc] initWithFrame:self.window.contentView.bounds
                                      configuration:config];
    self.webView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    self.webView.navigationDelegate = self;
    self.webView.UIDelegate = self;
    [self.window.contentView addSubview:self.webView];

    NSURL* url = [NSURL URLWithString:self.targetUrl];
    if (url) {
        [self.webView loadRequest:[NSURLRequest requestWithURL:url]];
    }

    [self restoreAndFocusWindow];
}

- (BOOL)applicationShouldHandleReopen:(NSApplication*)sender hasVisibleWindows:(BOOL)flag {
    (void)sender;
    if (!flag) {
        [self restoreAndFocusWindow];
    }
    return YES;
}

- (NSApplicationTerminateReply)applicationShouldTerminate:(NSApplication*)sender {
    (void)sender;
    self.isQuitting = YES;
    return NSTerminateNow;
}

- (void)applicationWillTerminate:(NSNotification*)notification {
    (void)notification;
    server_.stop();
}

- (BOOL)windowShouldClose:(NSWindow*)sender {
    if (self.minimizeToTrayOnClose && !self.isQuitting) {
        [sender orderOut:nil];
        if (!self.trayHintShown) {
            self.trayHintShown = YES;
            [self showNativeNotification:@"Echo Gestion"
                                    body:@"L'application reste active dans la barre des menus pour vos notifications."
                                   tabId:@""];
        }
        return NO;
    }
    return YES;
}

- (void)windowWillClose:(NSNotification*)notification {
    if (notification.object == self.window && (!self.minimizeToTrayOnClose || self.isQuitting)) {
        [NSApp terminate:nil];
    }
}

#pragma mark - WKScriptMessageHandler

- (void)userContentController:(WKUserContentController*)userContentController
      didReceiveScriptMessage:(WKScriptMessage*)message {
    (void)userContentController;
    if (![message.body isKindOfClass:[NSString class]]) return;
    NSString* msg = (NSString*)message.body;

    if ([msg hasPrefix:@"NOTIFY:"]) {
        NSString* payload = [msg substringFromIndex:7];
        NSArray<NSString*>* parts = [payload componentsSeparatedByString:@"|"];
        NSString* title = parts.count > 0 ? parts[0] : @"Echo Gestion";
        NSString* body = parts.count > 1 ? parts[1] : payload;
        NSString* tabId = parts.count > 2 ? parts[2] : @"";
        [self showNativeNotification:title body:body tabId:tabId];
    } else if ([msg isEqualToString:@"FOCUS_WINDOW"]) {
        [self restoreAndFocusWindow];
    } else if ([msg isEqualToString:@"TOGGLE_FULLSCREEN"]) {
        [self toggleFullScreenAction:nil];
    } else if ([msg isEqualToString:@"OPEN_DOWNLOADS"]) {
        [self openDownloadsFolder:nil];
    } else if ([msg hasPrefix:@"SET_TRAY_ON_CLOSE:"]) {
        self.minimizeToTrayOnClose = [[msg substringFromIndex:18] isEqualToString:@"1"];
    } else if ([msg hasPrefix:@"MS_LOGIN:"]) {
        NSString* reqId = [msg substringFromIndex:9];
        self.oauthPopup = [[OAuthPopupController alloc] initWithOwner:self
                                                            requestId:reqId
                                                         parentWindow:self.window];
    } else if ([msg hasPrefix:@"CLEAR_CACHE:"]) {
        [self clearWebViewCacheOnly:[msg substringFromIndex:12]];
    }
}

#pragma mark - WKNavigationDelegate & Downloads

- (void)webView:(WKWebView*)webView
    decidePolicyForNavigationAction:(WKNavigationAction*)navigationAction
                    decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
    (void)webView;
    if (@available(macOS 11.3, *)) {
        if (navigationAction.shouldPerformDownload) {
            decisionHandler(WKNavigationActionPolicyDownload);
            return;
        }
    }

    NSURL* url = navigationAction.request.URL;
    if (!navigationAction.targetFrame) {
        if (url && !isAllowedInternalOrAuthUrl(url, server_.port())) {
            NSString* scheme = [url.scheme lowercaseString];
            if ([scheme isEqualToString:@"http"] || [scheme isEqualToString:@"https"]) {
                [[NSWorkspace sharedWorkspace] openURL:url];
            }
            decisionHandler(WKNavigationActionPolicyCancel);
            return;
        }
    }
    decisionHandler(WKNavigationActionPolicyAllow);
}

- (void)webView:(WKWebView*)webView
    decidePolicyForNavigationResponse:(WKNavigationResponse*)navigationResponse
                      decisionHandler:(void (^)(WKNavigationResponsePolicy))decisionHandler {
    (void)webView;
    if (!navigationResponse.canShowMIMEType) {
        if (@available(macOS 11.3, *)) {
            decisionHandler(WKNavigationResponsePolicyDownload);
            return;
        }
    }
    decisionHandler(WKNavigationResponsePolicyAllow);
}

- (void)webView:(WKWebView*)webView
    navigationAction:(WKNavigationAction*)navigationAction
    didBecomeDownload:(WKDownload*)download API_AVAILABLE(macos(11.3)) {
    (void)webView;
    (void)navigationAction;
    download.delegate = self;
}

- (void)webView:(WKWebView*)webView
    navigationResponse:(WKNavigationResponse*)navigationResponse
     didBecomeDownload:(WKDownload*)download API_AVAILABLE(macos(11.3)) {
    (void)webView;
    (void)navigationResponse;
    download.delegate = self;
}

- (void)download:(WKDownload*)download
    decideDestinationUsingResponse:(NSURLResponse*)response
                 suggestedFilename:(NSString*)suggestedFilename
                 completionHandler:(void (^)(NSURL* _Nullable destination))completionHandler API_AVAILABLE(macos(11.3)) {
    (void)response;
    NSString* safeName = suggestedFilename.length > 0 ? [suggestedFilename lastPathComponent] : @"EchoGestion_Export";
    NSURL* dlDir = [self downloadsDirectoryUrl];
    NSFileManager* fm = [NSFileManager defaultManager];

    NSString* baseName = [safeName stringByDeletingPathExtension];
    NSString* ext = [safeName pathExtension];
    NSURL* destUrl = [dlDir URLByAppendingPathComponent:safeName];
    NSInteger counter = 1;
    while ([fm fileExistsAtPath:destUrl.path] && counter < 500) {
        NSString* candidateName = ext.length > 0
            ? [NSString stringWithFormat:@"%@ (%ld).%@", baseName, (long)counter, ext]
            : [NSString stringWithFormat:@"%@ (%ld)", baseName, (long)counter];
        destUrl = [dlDir URLByAppendingPathComponent:candidateName];
        counter++;
    }

    NSValue* key = [NSValue valueWithPointer:(__bridge const void*)download];
    self.downloadNames[key] = destUrl.lastPathComponent ?: safeName;
    completionHandler(destUrl);
}

- (void)downloadDidFinish:(WKDownload*)download API_AVAILABLE(macos(11.3)) {
    NSValue* key = [NSValue valueWithPointer:(__bridge const void*)download];
    NSString* filename = self.downloadNames[key] ?: @"Fichier";
    [self.downloadNames removeObjectForKey:key];
    [self showNativeNotification:@"Téléchargement terminé"
                            body:[NSString stringWithFormat:@"%@ enregistré dans Téléchargements.", filename]
                           tabId:@""];
}

- (void)download:(WKDownload*)download didFailWithError:(NSError*)error resumeData:(NSData*)resumeData API_AVAILABLE(macos(11.3)) {
    (void)error;
    (void)resumeData;
    NSValue* key = [NSValue valueWithPointer:(__bridge const void*)download];
    [self.downloadNames removeObjectForKey:key];
}

#pragma mark - WKUIDelegate (Micro, Uploads, Dialogues, Popups)

- (WKWebView*)webView:(WKWebView*)webView
    createWebViewWithConfiguration:(WKWebViewConfiguration*)configuration
               forNavigationAction:(WKNavigationAction*)navigationAction
                    windowFeatures:(WKWindowFeatures*)windowFeatures {
    (void)webView;
    (void)configuration;
    (void)windowFeatures;
    NSURL* url = navigationAction.request.URL;
    if (url) {
        NSString* scheme = [url.scheme lowercaseString];
        if ([scheme isEqualToString:@"http"] || [scheme isEqualToString:@"https"]) {
            if (isAllowedInternalOrAuthUrl(url, server_.port())) {
                [self.webView loadRequest:navigationAction.request];
            } else {
                [[NSWorkspace sharedWorkspace] openURL:url];
            }
        }
    }
    return nil;
}

- (void)webView:(WKWebView*)webView
    requestMediaCapturePermissionForOrigin:(WKSecurityOrigin*)origin
                          initiatedByFrame:(WKFrameInfo*)frame
                                      type:(WKMediaCaptureType)type
                           decisionHandler:(void (^)(WKPermissionDecision decision))decisionHandler API_AVAILABLE(macos(12.0)) {
    (void)webView;
    (void)origin;
    (void)frame;
    (void)type;
    decisionHandler(WKPermissionDecisionGrant);
}

- (void)webView:(WKWebView*)webView
    runOpenPanelWithParameters:(WKOpenPanelParameters*)parameters
              initiatedByFrame:(WKFrameInfo*)frame
             completionHandler:(void (^)(NSArray<NSURL*>* _Nullable URLs))completionHandler {
    (void)webView;
    (void)frame;
    NSOpenPanel* panel = [NSOpenPanel openPanel];
    panel.canChooseFiles = YES;
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection;
    if (@available(macOS 10.14, *)) {
        panel.canChooseDirectories = parameters.allowsDirectories;
    } else {
        panel.canChooseDirectories = NO;
    }
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result) {
        if (result == NSModalResponseOK) {
            completionHandler(panel.URLs);
        } else {
            completionHandler(nil);
        }
    }];
}

- (void)webView:(WKWebView*)webView
    runJavaScriptAlertPanelWithMessage:(NSString*)message
                      initiatedByFrame:(WKFrameInfo*)frame
                     completionHandler:(void (^)(void))completionHandler {
    (void)webView;
    (void)frame;
    NSAlert* alert = [[NSAlert alloc] init];
    alert.messageText = @"Echo Gestion";
    alert.informativeText = message ?: @"";
    [alert addButtonWithTitle:@"OK"];
    [alert beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse r) {
        (void)r;
        completionHandler();
    }];
}

- (void)webView:(WKWebView*)webView
    runJavaScriptConfirmPanelWithMessage:(NSString*)message
                        initiatedByFrame:(WKFrameInfo*)frame
                       completionHandler:(void (^)(BOOL result))completionHandler {
    (void)webView;
    (void)frame;
    NSAlert* alert = [[NSAlert alloc] init];
    alert.messageText = @"Confirmation - Echo Gestion";
    alert.informativeText = message ?: @"";
    [alert addButtonWithTitle:@"Confirmer"];
    [alert addButtonWithTitle:@"Annuler"];
    [alert beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse r) {
        completionHandler(r == NSAlertFirstButtonReturn);
    }];
}

- (void)webView:(WKWebView*)webView
    runJavaScriptTextInputPanelWithPrompt:(NSString*)prompt
                              defaultText:(NSString*)defaultText
                         initiatedByFrame:(WKFrameInfo*)frame
                        completionHandler:(void (^)(NSString* _Nullable result))completionHandler {
    (void)webView;
    (void)frame;
    NSAlert* alert = [[NSAlert alloc] init];
    alert.messageText = @"Echo Gestion";
    alert.informativeText = prompt ?: @"";
    NSTextField* input = [[NSTextField alloc] initWithFrame:NSMakeRect(0, 0, 280, 24)];
    input.stringValue = defaultText ?: @"";
    alert.accessoryView = input;
    [alert addButtonWithTitle:@"OK"];
    [alert addButtonWithTitle:@"Annuler"];
    [alert beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse r) {
        if (r == NSAlertFirstButtonReturn) {
            completionHandler(input.stringValue);
        } else {
            completionHandler(nil);
        }
    }];
}

#pragma mark - UNUserNotificationCenterDelegate

- (void)userNotificationCenter:(UNUserNotificationCenter*)center
       willPresentNotification:(UNNotification*)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions options))completionHandler {
    (void)center;
    (void)notification;
    if (@available(macOS 11.0, *)) {
        completionHandler(UNNotificationPresentationOptionBanner |
                          UNNotificationPresentationOptionSound |
                          UNNotificationPresentationOptionList);
    } else {
        completionHandler(UNNotificationPresentationOptionSound);
    }
}

- (void)userNotificationCenter:(UNUserNotificationCenter*)center
    didReceiveNotificationResponse:(UNNotificationResponse*)response
             withCompletionHandler:(void (^)(void))completionHandler {
    (void)center;
    NSString* tabId = response.notification.request.content.userInfo[@"tabId"];
    [self restoreAndFocusWindow];
    if ([tabId isKindOfClass:[NSString class]] && tabId.length > 0) {
        dispatch_async(dispatch_get_main_queue(), ^{
            [self navigateToTab:tabId];
        });
    }
    completionHandler();
}

@end

int main(int argc, const char* argv[]) {
    (void)argc;
    (void)argv;
    @autoreleasepool {
        // Single-instance check par bundle ID
        NSString* bundleId = [NSBundle mainBundle].bundleIdentifier;
        if (bundleId.length > 0) {
            NSArray<NSRunningApplication*>* running =
                [NSRunningApplication runningApplicationsWithBundleIdentifier:bundleId];
            pid_t selfPid = [[NSProcessInfo processInfo] processIdentifier];
            for (NSRunningApplication* app in running) {
                if (app.processIdentifier != selfPid) {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
                    [app activateWithOptions:NSApplicationActivateIgnoringOtherApps];
#pragma clang diagnostic pop
                    return 0;
                }
            }
        }

        NSApplication* app = [NSApplication sharedApplication];
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        AppDelegate* delegate = [[AppDelegate alloc] init];
        [app setDelegate:delegate];
        [app run];
    }
    return 0;
}
