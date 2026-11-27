/**
 * Echo Gestion C++20 Desktop Edition (Native Win32 + Edge WebView2)
 * - Remplacement leger d'Electron (~400 Ko) avec migration automatique des donnees
 *   existantes depuis %APPDATA%\echos-gestion\ (Local Storage, IndexedDB, Cookies)
 * - Notifications Push Natives Windows 10/11 (Action Center / System Tray Balloon + Click-to-Focus)
 * - Maintien actif en arriere-plan (--disable-background-timer-throttling) pour sync Firestore & Push
 * - Authentification Microsoft SSO native via fenetre OAuth WebView2 dediee
 * - Autorisation automatique Micro (Copilote IA), Presse-papiers, Notifications, Telechargements
 */

#ifndef UNICODE
#define UNICODE
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif

#include <winsock2.h>
#include <windows.h>
#include <dwmapi.h>
#include <objbase.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shlwapi.h>

#include "WebView2.h"

#include <atomic>
#include <cctype>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <functional>
#include <string>
#include <vector>

#pragma comment(lib, "dwmapi.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "shlwapi.lib")
#pragma comment(lib, "user32.lib")
#pragma comment(lib, "gdi32.lib")
#pragma comment(lib, "ws2_32.lib")

namespace fs = std::filesystem;

namespace {

constexpr const wchar_t* kAppVersion = L"2.0.3";
constexpr const wchar_t* kAppUserModelId = L"com.echos.gestion";
constexpr const wchar_t* kWindowClassName = L"EchoGestionCppDesktopWindow";
constexpr const wchar_t* kAuthWindowClassName = L"EchoGestionCppOAuthWindow";
constexpr const wchar_t* kSingleInstanceMutexName = L"Local\\EchoGestionCppSingleInstanceMutex";

constexpr UINT IDI_APP_ICON = 101;
constexpr UINT WM_TRAYICON = WM_APP + 101;
constexpr UINT WM_OAUTH_DONE = WM_APP + 102;
constexpr UINT ID_TRAY_OPEN = 2001;
constexpr UINT ID_TRAY_FULLSCREEN = 2002;
constexpr UINT ID_TRAY_DOWNLOADS = 2003;
constexpr UINT ID_TRAY_TEST_NOTIFY = 2004;
constexpr UINT ID_TRAY_EXIT = 2005;

template <typename Interface, typename... Args>
class ComCallback final : public Interface {
public:
    using Fn = std::function<HRESULT(Args...)>;
    explicit ComCallback(Fn fn) : refCount_(1), fn_(std::move(fn)) {}

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == IID_IUnknown || riid == __uuidof(Interface)) {
            *ppv = static_cast<Interface*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = nullptr;
        return E_NOINTERFACE;
    }

    ULONG STDMETHODCALLTYPE AddRef() override { return static_cast<ULONG>(++refCount_); }

    ULONG STDMETHODCALLTYPE Release() override {
        LONG count = --refCount_;
        if (count == 0) delete this;
        return static_cast<ULONG>(count);
    }

    HRESULT STDMETHODCALLTYPE Invoke(Args... args) override {
        return fn_ ? fn_(args...) : S_OK;
    }

private:
    std::atomic<LONG> refCount_;
    Fn fn_;
};

template <typename Interface, typename... Args>
Interface* makeCallback(std::function<HRESULT(Args...)> fn) {
    return new ComCallback<Interface, Args...>(std::move(fn));
}

HWND gHwnd = nullptr;
HINSTANCE gHInstance = nullptr;
HANDLE gSingleInstanceMutex = nullptr;
ICoreWebView2Environment* gEnv = nullptr;
ICoreWebView2Controller* gController = nullptr;
ICoreWebView2* gWebView = nullptr;
NOTIFYICONDATAW gTrayData{};
bool gTrayCreated = false;
bool gIsFullscreen = false;
bool gMinimizeToTrayOnClose = false;
bool gTrayHintShown = false;
bool gElectronMigratedNow = false;
WINDOWPLACEMENT gPrevPlacement = {sizeof(WINDOWPLACEMENT)};

fs::path gExeDir;
std::wstring gTargetUrl;
std::wstring gLastNotifyTabId;

// OAuth popup state
struct OAuthPopupState {
    std::wstring requestId;
    HWND hwnd = nullptr;
    ICoreWebView2Controller* controller = nullptr;
    ICoreWebView2* webView = nullptr;
    bool resolved = false;
};
OAuthPopupState* gAuthPopup = nullptr;

std::wstring escapeJsString(const std::wstring& s) {
    std::wstring out;
    out.reserve(s.size() + 16);
    for (wchar_t c : s) {
        switch (c) {
            case L'\\': out += L"\\\\"; break;
            case L'\'': out += L"\\'"; break;
            case L'\"': out += L"\\\""; break;
            case L'\n': out += L"\\n"; break;
            case L'\r': out += L"\\r"; break;
            case L'\t': out += L"\\t"; break;
            default: out.push_back(c); break;
        }
    }
    return out;
}

std::wstring trimW(const std::wstring& s) {
    size_t start = 0;
    while (start < s.size() && iswspace(s[start])) ++start;
    size_t end = s.size();
    while (end > start && iswspace(s[end - 1])) --end;
    return s.substr(start, end - start);
}

std::wstring pathToFileUrl(const fs::path& p) {
    std::wstring abs = fs::weakly_canonical(p).wstring();
    std::wstring url = L"file:///";
    for (wchar_t c : abs) {
        if (c == L'\\') url.push_back(L'/');
        else if (c == L' ') url += L"%20";
        else url.push_back(c);
    }
    return url;
}

fs::path getRoamingAppDataDir() {
    PWSTR roaming = nullptr;
    fs::path base;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_RoamingAppData, 0, nullptr, &roaming)) && roaming) {
        base = fs::path(roaming) / L"echos-gestion";
        CoTaskMemFree(roaming);
    } else {
        base = gExeDir / L"UserData";
    }
    std::error_code ec;
    fs::create_directories(base, ec);
    return base;
}

fs::path getWebView2UserDataDir() {
    fs::path dir = getRoamingAppDataDir() / L"WebView2Data";
    std::error_code ec;
    fs::create_directories(dir, ec);
    return dir;
}

fs::path getDownloadsDir() {
    PWSTR dl = nullptr;
    fs::path out;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_Downloads, 0, nullptr, &dl)) && dl) {
        out = fs::path(dl);
        CoTaskMemFree(dl);
    } else {
        out = gExeDir;
    }
    return out;
}

void copyDirectorySkipLock(const fs::path& src, const fs::path& dst) {
    std::error_code ec;
    if (!fs::exists(src, ec) || !fs::is_directory(src, ec)) return;
    fs::create_directories(dst, ec);
    for (const auto& entry : fs::recursive_directory_iterator(src, fs::directory_options::skip_permission_denied, ec)) {
        if (ec) continue;
        std::wstring fname = entry.path().filename().wstring();
        if (_wcsicmp(fname.c_str(), L"LOCK") == 0 || _wcsicmp(fname.c_str(), L"lockfile") == 0) {
            continue;
        }
        fs::path rel = fs::relative(entry.path(), src, ec);
        if (ec) continue;
        fs::path target = dst / rel;
        if (entry.is_directory(ec)) {
            fs::create_directories(target, ec);
        } else if (entry.is_regular_file(ec)) {
            fs::create_directories(target.parent_path(), ec);
            fs::copy_file(entry.path(), target, fs::copy_options::overwrite_existing, ec);
        }
    }
}

/**
 * Migre automatiquement les donnees Electron (%APPDATA%\echos-gestion\) vers le profil WebView2
 * au premier lancement (Local Storage, IndexedDB file__0.indexeddb.leveldb, Network/Cookies, Session Storage)
 * sans supprimer les fichiers source d'origine.
 */
void migrateElectronProfileIfNeeded(const fs::path& wv2UserDataDir) {
    std::error_code ec;
    fs::path roamingDir = getRoamingAppDataDir();
    fs::path marker = wv2UserDataDir / L"electron_migrated_v1.marker";
    if (fs::exists(marker, ec)) return;

    fs::path srcLocalStorage = roamingDir / L"Local Storage" / L"leveldb";
    fs::path srcIndexedDb = roamingDir / L"IndexedDB" / L"file__0.indexeddb.leveldb";
    bool hasElectronData = fs::exists(srcLocalStorage, ec) || fs::exists(srcIndexedDb, ec);
    if (!hasElectronData) return;

    fs::path wv2Default = wv2UserDataDir / L"EBWebView" / L"Default";
    fs::create_directories(wv2Default, ec);

    if (fs::exists(srcLocalStorage, ec)) {
        copyDirectorySkipLock(srcLocalStorage, wv2Default / L"Local Storage" / L"leveldb");
    }
    if (fs::exists(srcIndexedDb, ec)) {
        copyDirectorySkipLock(srcIndexedDb, wv2Default / L"IndexedDB" / L"file__0.indexeddb.leveldb");
    }
    if (fs::exists(roamingDir / L"Network", ec)) {
        copyDirectorySkipLock(roamingDir / L"Network", wv2Default / L"Network");
    }
    if (fs::exists(roamingDir / L"Session Storage", ec)) {
        copyDirectorySkipLock(roamingDir / L"Session Storage", wv2Default / L"Session Storage");
    }

    std::ofstream out(marker, std::ios::binary | std::ios::trunc);
    if (out.is_open()) {
        out << "migrated_from_electron=1\n";
    }
    gElectronMigratedNow = true;
}

void resizeWebView() {
    if (!gController || !gHwnd) return;
    RECT bounds{};
    GetClientRect(gHwnd, &bounds);
    gController->put_Bounds(bounds);
}

void restoreAndFocusWindow() {
    if (!gHwnd) return;
    if (IsIconic(gHwnd) || !IsWindowVisible(gHwnd)) {
        ShowWindow(gHwnd, SW_RESTORE);
    } else {
        ShowWindow(gHwnd, SW_SHOW);
    }
    SetForegroundWindow(gHwnd);
}

void setFullscreen(bool enable) {
    if (!gHwnd || gIsFullscreen == enable) return;
    DWORD style = static_cast<DWORD>(GetWindowLongPtrW(gHwnd, GWL_STYLE));
    if (enable) {
        MONITORINFO mi = {sizeof(mi)};
        if (GetWindowPlacement(gHwnd, &gPrevPlacement) &&
            GetMonitorInfoW(MonitorFromWindow(gHwnd, MONITOR_DEFAULTTOPRIMARY), &mi)) {
            SetWindowLongPtrW(gHwnd, GWL_STYLE, style & ~WS_OVERLAPPEDWINDOW);
            SetWindowPos(
                gHwnd, HWND_TOP,
                mi.rcMonitor.left, mi.rcMonitor.top,
                mi.rcMonitor.right - mi.rcMonitor.left,
                mi.rcMonitor.bottom - mi.rcMonitor.top,
                SWP_NOOWNERZORDER | SWP_FRAMECHANGED
            );
            gIsFullscreen = true;
        }
    } else {
        SetWindowLongPtrW(gHwnd, GWL_STYLE, style | WS_OVERLAPPEDWINDOW);
        SetWindowPlacement(gHwnd, &gPrevPlacement);
        SetWindowPos(
            gHwnd, nullptr, 0, 0, 0, 0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOOWNERZORDER | SWP_FRAMECHANGED
        );
        gIsFullscreen = false;
    }
    resizeWebView();
}

void initTrayIcon(HWND hwnd, HINSTANCE hInstance) {
    ZeroMemory(&gTrayData, sizeof(gTrayData));
    gTrayData.cbSize = sizeof(NOTIFYICONDATAW);
    gTrayData.hWnd = hwnd;
    gTrayData.uID = 1;
    gTrayData.uFlags = NIF_ICON | NIF_MESSAGE | NIF_TIP;
    gTrayData.uCallbackMessage = WM_TRAYICON;
    gTrayData.hIcon = static_cast<HICON>(LoadImageW(
        hInstance, MAKEINTRESOURCEW(IDI_APP_ICON), IMAGE_ICON,
        GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), LR_DEFAULTCOLOR
    ));
    if (!gTrayData.hIcon) gTrayData.hIcon = LoadIconW(nullptr, IDI_APPLICATION);
    wcsncpy_s(gTrayData.szTip, L"Echo Gestion (Desktop C++20)", _TRUNCATE);
    gTrayCreated = (Shell_NotifyIconW(NIM_ADD, &gTrayData) == TRUE);
    if (gTrayCreated) {
        gTrayData.uVersion = NOTIFYICON_VERSION_4;
        Shell_NotifyIconW(NIM_SETVERSION, &gTrayData);
    }
}

void removeTrayIcon() {
    if (gTrayCreated) {
        Shell_NotifyIconW(NIM_DELETE, &gTrayData);
        gTrayCreated = false;
    }
}

void showNativeNotification(const std::wstring& title, const std::wstring& body, const std::wstring& tabId = L"") {
    gLastNotifyTabId = trimW(tabId);

    if (gTrayCreated) {
        NOTIFYICONDATAW nid = gTrayData;
        nid.uFlags = NIF_INFO;
        nid.dwInfoFlags = NIIF_USER | NIIF_LARGE_ICON;
        nid.hBalloonIcon = static_cast<HICON>(LoadImageW(
            gHInstance, MAKEINTRESOURCEW(IDI_APP_ICON), IMAGE_ICON,
            GetSystemMetrics(SM_CXICON), GetSystemMetrics(SM_CYICON), LR_DEFAULTCOLOR
        ));
        wcsncpy_s(nid.szInfoTitle, title.empty() ? L"Echo Gestion" : title.c_str(), _TRUNCATE);
        wcsncpy_s(nid.szInfo, body.c_str(), _TRUNCATE);
        Shell_NotifyIconW(NIM_MODIFY, &nid);
        if (nid.hBalloonIcon) DestroyIcon(nid.hBalloonIcon);
    }

    if (gHwnd && (GetForegroundWindow() != gHwnd || IsIconic(gHwnd) || !IsWindowVisible(gHwnd))) {
        FLASHWINFO fw{};
        fw.cbSize = sizeof(fw);
        fw.hwnd = gHwnd;
        fw.dwFlags = FLASHW_TRAY | FLASHW_TIMERNOFG;
        fw.uCount = 4;
        fw.dwTimeout = 0;
        FlashWindowEx(&fw);
    }
}

void navigateAppToTab(const std::wstring& tabId) {
    if (!gWebView || tabId.empty()) return;
    std::wstring js =
        L"window.dispatchEvent(new CustomEvent('ai-action',{detail:{action:'navigateToTab',args:{tabId:'" +
        escapeJsString(tabId) + L"'}}}));";
    gWebView->ExecuteScript(js.c_str(), nullptr);
}

void resolveOAuthInWebView(const std::wstring& reqId, const std::wstring& payloadJson) {
    if (!gWebView || reqId.empty()) return;
    std::wstring js =
        L"window.__echoResolveNativeOAuth && window.__echoResolveNativeOAuth('" +
        escapeJsString(reqId) + L"', " + payloadJson + L");";
    gWebView->ExecuteScript(js.c_str(), nullptr);
}

void resolveCacheClearInWebView(const std::wstring& reqId, bool ok) {
    if (!gWebView || reqId.empty()) return;
    std::wstring js =
        L"window.__echoResolveNativeCache && window.__echoResolveNativeCache('" +
        escapeJsString(reqId) + L"', " + (ok ? L"true" : L"false") + L");";
    gWebView->ExecuteScript(js.c_str(), nullptr);
}

std::wstring extractQueryParam(const std::wstring& rawParams, const std::wstring& key) {
    std::wstring search = key + L"=";
    size_t pos = 0;
    while (pos < rawParams.size()) {
        size_t next = rawParams.find(L'&', pos);
        std::wstring pair = (next == std::wstring::npos) ? rawParams.substr(pos) : rawParams.substr(pos, next - pos);
        if (pair.rfind(search, 0) == 0) {
            std::wstring val = pair.substr(search.size());
            // URL decode basic %XX and +
            std::string utf8;
            for (size_t i = 0; i < val.size(); ++i) {
                if (val[i] == L'+') {
                    utf8.push_back(' ');
                } else if (val[i] == L'%' && i + 2 < val.size()) {
                    auto hex = [](wchar_t ch) -> int {
                        if (ch >= L'0' && ch <= L'9') return ch - L'0';
                        if (ch >= L'a' && ch <= L'f') return 10 + (ch - L'a');
                        if (ch >= L'A' && ch <= L'F') return 10 + (ch - L'A');
                        return -1;
                    };
                    int hi = hex(val[i + 1]);
                    int lo = hex(val[i + 2]);
                    if (hi >= 0 && lo >= 0) {
                        utf8.push_back(static_cast<char>((hi << 4) | lo));
                        i += 2;
                        continue;
                    }
                    utf8.push_back(static_cast<char>(val[i] & 0xFF));
                } else {
                    utf8.push_back(static_cast<char>(val[i] & 0xFF));
                }
            }
            int wlen = MultiByteToWideChar(CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), nullptr, 0);
            std::wstring out(wlen, L'\0');
            if (wlen > 0) MultiByteToWideChar(CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), out.data(), wlen);
            return out;
        }
        if (next == std::wstring::npos) break;
        pos = next + 1;
    }
    return L"";
}

void inspectOAuthUrl(OAuthPopupState* state, const std::wstring& url) {
    if (!state || state->resolved || url.empty()) return;

    if (url.find(L"id_token=") != std::wstring::npos || url.find(L"access_token=") != std::wstring::npos) {
        size_t hashPos = url.find(L'#');
        size_t queryPos = url.find(L'?');
        std::wstring rawParams;
        if (hashPos != std::wstring::npos) rawParams = url.substr(hashPos + 1);
        else if (queryPos != std::wstring::npos) rawParams = url.substr(queryPos + 1);

        std::wstring idToken = extractQueryParam(rawParams, L"id_token");
        std::wstring accessToken = extractQueryParam(rawParams, L"access_token");
        state->resolved = true;

        std::wstring json = L"{\"idToken\":\"" + escapeJsString(idToken) +
                            L"\",\"accessToken\":\"" + escapeJsString(accessToken) + L"\"}";
        resolveOAuthInWebView(state->requestId, json);
        if (state->hwnd) PostMessageW(state->hwnd, WM_CLOSE, 0, 0);
    } else if (url.find(L"error=") != std::wstring::npos &&
               (url.find(L"firebaseapp.com") != std::wstring::npos ||
                url.find(L"login.microsoftonline.com") != std::wstring::npos)) {
        size_t hashPos = url.find(L'#');
        size_t queryPos = url.find(L'?');
        std::wstring rawParams;
        if (hashPos != std::wstring::npos) rawParams = url.substr(hashPos + 1);
        else if (queryPos != std::wstring::npos) rawParams = url.substr(queryPos + 1);

        std::wstring errDesc = extractQueryParam(rawParams, L"error_description");
        if (errDesc.empty()) errDesc = extractQueryParam(rawParams, L"error");
        if (errDesc.empty()) errDesc = L"Erreur lors de la connexion Microsoft.";
        state->resolved = true;

        std::wstring json = L"{\"error\":\"" + escapeJsString(errDesc) + L"\"}";
        resolveOAuthInWebView(state->requestId, json);
        if (state->hwnd) PostMessageW(state->hwnd, WM_CLOSE, 0, 0);
    }
}

LRESULT CALLBACK authWndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    switch (msg) {
        case WM_SIZE:
            if (gAuthPopup && gAuthPopup->controller) {
                RECT rc{};
                GetClientRect(hwnd, &rc);
                gAuthPopup->controller->put_Bounds(rc);
            }
            return 0;
        case WM_CLOSE:
            DestroyWindow(hwnd);
            return 0;
        case WM_DESTROY:
            if (gAuthPopup && gAuthPopup->hwnd == hwnd) {
                if (!gAuthPopup->resolved) {
                    gAuthPopup->resolved = true;
                    resolveOAuthInWebView(
                        gAuthPopup->requestId,
                        L"{\"error\":\"La fenêtre de connexion Microsoft a été fermée.\"}"
                    );
                }
                if (gAuthPopup->webView) { gAuthPopup->webView->Release(); gAuthPopup->webView = nullptr; }
                if (gAuthPopup->controller) { gAuthPopup->controller->Close(); gAuthPopup->controller->Release(); gAuthPopup->controller = nullptr; }
                delete gAuthPopup;
                gAuthPopup = nullptr;
            }
            return 0;
        default:
            break;
    }
    return DefWindowProcW(hwnd, msg, wParam, lParam);
}

void openMicrosoftOAuthPopup(const std::wstring& requestId) {
    if (!gEnv || !gHwnd) {
        resolveOAuthInWebView(requestId, L"{\"error\":\"WebView2 non initialise.\"}");
        return;
    }

    if (gAuthPopup && gAuthPopup->hwnd) {
        DestroyWindow(gAuthPopup->hwnd);
    }

    auto* state = new OAuthPopupState();
    state->requestId = requestId;
    gAuthPopup = state;

    int winW = 600;
    int winH = 720;
    int screenW = GetSystemMetrics(SM_CXSCREEN);
    int screenH = GetSystemMetrics(SM_CYSCREEN);
    int posX = (screenW - winW) / 2;
    int posY = (screenH - winH) / 2;

    HWND authHwnd = CreateWindowExW(
        0, kAuthWindowClassName,
        L"Connexion Microsoft - Echo Gestion",
        WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX,
        posX, posY, winW, winH,
        gHwnd, nullptr, gHInstance, nullptr
    );
    if (!authHwnd) {
        delete state;
        gAuthPopup = nullptr;
        resolveOAuthInWebView(requestId, L"{\"error\":\"Impossible d'ouvrir la fenetre Microsoft.\"}");
        return;
    }
    state->hwnd = authHwnd;

    BOOL darkMode = TRUE;
    DwmSetWindowAttribute(authHwnd, 20, &darkMode, sizeof(darkMode));
    ShowWindow(authHwnd, SW_SHOW);
    UpdateWindow(authHwnd);

    auto ctrlCb = makeCallback<
        ICoreWebView2CreateCoreWebView2ControllerCompletedHandler,
        HRESULT, ICoreWebView2Controller*>(
        [state](HRESULT hr, ICoreWebView2Controller* controller) -> HRESULT {
            if (FAILED(hr) || !controller || gAuthPopup != state) {
                if (state->hwnd) PostMessageW(state->hwnd, WM_CLOSE, 0, 0);
                return hr;
            }
            state->controller = controller;
            state->controller->AddRef();
            state->controller->get_CoreWebView2(&state->webView);

            RECT rc{};
            GetClientRect(state->hwnd, &rc);
            state->controller->put_Bounds(rc);
            state->controller->put_IsVisible(TRUE);

            if (state->webView) {
                EventRegistrationToken navStartTok{};
                state->webView->add_NavigationStarting(
                    makeCallback<ICoreWebView2NavigationStartingEventHandler,
                                 ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs*>(
                        [state](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* args) -> HRESULT {
                            LPWSTR uri = nullptr;
                            if (SUCCEEDED(args->get_Uri(&uri)) && uri) {
                                inspectOAuthUrl(state, uri);
                                CoTaskMemFree(uri);
                            }
                            return S_OK;
                        }),
                    &navStartTok
                );

                EventRegistrationToken srcTok{};
                state->webView->add_SourceChanged(
                    makeCallback<ICoreWebView2SourceChangedEventHandler,
                                 ICoreWebView2*, ICoreWebView2SourceChangedEventArgs*>(
                        [state](ICoreWebView2* sender, ICoreWebView2SourceChangedEventArgs*) -> HRESULT {
                            LPWSTR uri = nullptr;
                            if (SUCCEEDED(sender->get_Source(&uri)) && uri) {
                                inspectOAuthUrl(state, uri);
                                CoTaskMemFree(uri);
                            }
                            return S_OK;
                        }),
                    &srcTok
                );

                const wchar_t* authUrl =
                    L"https://login.microsoftonline.com/d64f809a-e0da-4724-abb6-6f2aac3bdef9/oauth2/v2.0/authorize"
                    L"?client_id=923f3b0a-2e31-4e6a-b59f-0eac502aaf70"
                    L"&response_type=id_token+token"
                    L"&redirect_uri=https%3A%2F%2Fecho-gestion-d2fd2.firebaseapp.com%2F__%2Fauth%2Fhandler"
                    L"&scope=openid+email+profile+User.Read"
                    L"&response_mode=fragment"
                    L"&prompt=select_account";
                state->webView->Navigate(authUrl);
            }
            return S_OK;
        });

    gEnv->CreateCoreWebView2Controller(authHwnd, ctrlCb);
    ctrlCb->Release();
}

void clearWebViewCacheOnly(const std::wstring& reqId) {
    if (!gWebView) {
        resolveCacheClearInWebView(reqId, false);
        return;
    }
    ICoreWebView2_13* webView13 = nullptr;
    if (SUCCEEDED(gWebView->QueryInterface(IID_PPV_ARGS(&webView13))) && webView13) {
        ICoreWebView2Profile* profile = nullptr;
        if (SUCCEEDED(webView13->get_Profile(&profile)) && profile) {
            ICoreWebView2Profile2* profile2 = nullptr;
            if (SUCCEEDED(profile->QueryInterface(IID_PPV_ARGS(&profile2))) && profile2) {
                auto doneCb = makeCallback<ICoreWebView2ClearBrowsingDataCompletedHandler, HRESULT>(
                    [reqId](HRESULT errCode) -> HRESULT {
                        resolveCacheClearInWebView(reqId, SUCCEEDED(errCode));
                        return S_OK;
                    });
                profile2->ClearBrowsingData(
                    static_cast<COREWEBVIEW2_BROWSING_DATA_KINDS>(
                        COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE |
                        COREWEBVIEW2_BROWSING_DATA_KINDS_CACHE_STORAGE
                    ),
                    doneCb
                );
                doneCb->Release();
                profile2->Release();
                profile->Release();
                webView13->Release();
                return;
            }
            profile->Release();
        }
        webView13->Release();
    }
    resolveCacheClearInWebView(reqId, true);
}

bool isAllowedInternalOrAuthUrl(const std::wstring& url) {
    if (url.rfind(L"file://", 0) == 0) return true;
    if (url.rfind(L"http://127.0.0.1:", 0) == 0) return true;
    if (url.rfind(L"http://localhost:", 0) == 0) return true;
    if (url.rfind(L"blob:", 0) == 0 || url.rfind(L"data:", 0) == 0 || url.rfind(L"about:", 0) == 0) return true;
    if (url.find(L"login.microsoftonline.com") != std::wstring::npos) return true;
    if (url.find(L"echo-gestion-d2fd2.firebaseapp.com") != std::wstring::npos) return true;
    if (url.find(L"microsoft.com") != std::wstring::npos) return true;
    if (url.find(L"live.com") != std::wstring::npos) return true;
    if (url.find(L"microsoftonline.com") != std::wstring::npos) return true;
    return false;
}

void initWebView(HWND hwnd) {
    fs::path wv2UserDataDir = getWebView2UserDataDir();
    migrateElectronProfileIfNeeded(wv2UserDataDir);

    auto envCompleted = makeCallback<
        ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler,
        HRESULT, ICoreWebView2Environment*>(
        [hwnd](HRESULT hr, ICoreWebView2Environment* env) -> HRESULT {
            if (FAILED(hr) || !env) {
                MessageBoxW(
                    hwnd,
                    L"Microsoft Edge WebView2 Runtime est requis pour Echo Gestion.\n"
                    L"Telechargez-le depuis developer.microsoft.com/microsoft-edge/webview2/",
                    L"Echo Gestion",
                    MB_ICONERROR | MB_OK
                );
                return hr;
            }
            gEnv = env;
            gEnv->AddRef();

            auto ctrlCompleted = makeCallback<
                ICoreWebView2CreateCoreWebView2ControllerCompletedHandler,
                HRESULT, ICoreWebView2Controller*>(
                [hwnd](HRESULT hr2, ICoreWebView2Controller* controller) -> HRESULT {
                    if (FAILED(hr2) || !controller) {
                        MessageBoxW(hwnd, L"Impossible d'initialiser le controleur WebView2.", L"Echo Gestion", MB_ICONERROR | MB_OK);
                        return hr2;
                    }

                    gController = controller;
                    gController->AddRef();
                    gController->get_CoreWebView2(&gWebView);

                    if (gWebView) {
                        ICoreWebView2Settings* settings = nullptr;
                        if (SUCCEEDED(gWebView->get_Settings(&settings)) && settings) {
                            settings->put_IsScriptEnabled(TRUE);
                            settings->put_IsWebMessageEnabled(TRUE);
                            settings->put_AreDefaultScriptDialogsEnabled(TRUE);
                            settings->put_IsStatusBarEnabled(FALSE);
                            settings->put_AreDevToolsEnabled(TRUE);
                            settings->put_AreDefaultContextMenusEnabled(TRUE);
                            settings->Release();
                        }

                        // Bridge natif JS : ECHO_NATIVE_CPP + electronAPI + Web Notification API -> Windows Toast
                        std::wstring bridgeScript = std::wstring(LR"JS(
                            (function() {
                                const post = (msg) => {
                                    try { window.chrome.webview.postMessage(msg); } catch {}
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
                                    version: ')JS") + kAppVersion + LR"JS(',
                                    platform: 'win32-webview2',
                                    isNativeCpp: true,
                                    migratedFromElectron: )JS" + (gElectronMigratedNow ? L"true" : L"false") + LR"JS(,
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
                                    platform: 'win32',
                                    getAppVersion: async () => ')JS" + kAppVersion + LR"JS(',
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
                        gWebView->AddScriptToExecuteOnDocumentCreated(bridgeScript.c_str(), nullptr);

                        // Handle messages from JS
                        EventRegistrationToken msgToken{};
                        gWebView->add_WebMessageReceived(
                            makeCallback<ICoreWebView2WebMessageReceivedEventHandler,
                                         ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs*>(
                                [](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                                    LPWSTR raw = nullptr;
                                    if (SUCCEEDED(args->TryGetWebMessageAsString(&raw)) && raw) {
                                        std::wstring msg(raw);
                                        CoTaskMemFree(raw);
                                        if (msg.rfind(L"NOTIFY:", 0) == 0) {
                                            std::wstring payload = msg.substr(7);
                                            size_t p1 = payload.find(L'|');
                                            size_t p2 = (p1 != std::wstring::npos) ? payload.find(L'|', p1 + 1) : std::wstring::npos;
                                            std::wstring title = (p1 != std::wstring::npos) ? payload.substr(0, p1) : L"Echo Gestion";
                                            std::wstring body = (p1 != std::wstring::npos)
                                                ? ((p2 != std::wstring::npos) ? payload.substr(p1 + 1, p2 - p1 - 1) : payload.substr(p1 + 1))
                                                : payload;
                                            std::wstring tabId = (p2 != std::wstring::npos) ? payload.substr(p2 + 1) : L"";
                                            showNativeNotification(title, body, tabId);
                                        } else if (msg == L"FOCUS_WINDOW") {
                                            restoreAndFocusWindow();
                                        } else if (msg == L"TOGGLE_FULLSCREEN") {
                                            setFullscreen(!gIsFullscreen);
                                        } else if (msg == L"OPEN_DOWNLOADS") {
                                            fs::path dl = getDownloadsDir();
                                            ShellExecuteW(gHwnd, L"explore", dl.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
                                        } else if (msg.rfind(L"SET_TRAY_ON_CLOSE:", 0) == 0) {
                                            gMinimizeToTrayOnClose = (msg.substr(18) == L"1");
                                        } else if (msg.rfind(L"MS_LOGIN:", 0) == 0) {
                                            openMicrosoftOAuthPopup(msg.substr(9));
                                        } else if (msg.rfind(L"CLEAR_CACHE:", 0) == 0) {
                                            clearWebViewCacheOnly(msg.substr(12));
                                        }
                                    }
                                    return S_OK;
                                }),
                            &msgToken
                        );

                        // Auto-grant Microphone (Copilote IA), Notifications, Clipboard, Storage
                        EventRegistrationToken permToken{};
                        gWebView->add_PermissionRequested(
                            makeCallback<ICoreWebView2PermissionRequestedEventHandler,
                                         ICoreWebView2*, ICoreWebView2PermissionRequestedEventArgs*>(
                                [](ICoreWebView2*, ICoreWebView2PermissionRequestedEventArgs* args) -> HRESULT {
                                    args->put_State(COREWEBVIEW2_PERMISSION_STATE_ALLOW);
                                    return S_OK;
                                }),
                            &permToken
                        );

                        // External links -> default browser; OAuth / internal popups allowed
                        EventRegistrationToken newWinToken{};
                        gWebView->add_NewWindowRequested(
                            makeCallback<ICoreWebView2NewWindowRequestedEventHandler,
                                         ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs*>(
                                [](ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs* args) -> HRESULT {
                                    LPWSTR uriW = nullptr;
                                    if (SUCCEEDED(args->get_Uri(&uriW)) && uriW) {
                                        std::wstring url(uriW);
                                        CoTaskMemFree(uriW);
                                        if (!isAllowedInternalOrAuthUrl(url)) {
                                            args->put_Handled(TRUE);
                                            if (url.rfind(L"https://", 0) == 0 || url.rfind(L"http://", 0) == 0) {
                                                ShellExecuteW(gHwnd, L"open", url.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
                                            }
                                        }
                                    }
                                    return S_OK;
                                }),
                            &newWinToken
                        );

                        // Fullscreen HTML5 -> Win32 borderless fullscreen
                        EventRegistrationToken fsToken{};
                        gWebView->add_ContainsFullScreenElementChanged(
                            makeCallback<ICoreWebView2ContainsFullScreenElementChangedEventHandler,
                                         ICoreWebView2*, IUnknown*>(
                                [](ICoreWebView2* sender, IUnknown*) -> HRESULT {
                                    BOOL containsFs = FALSE;
                                    if (SUCCEEDED(sender->get_ContainsFullScreenElement(&containsFs))) {
                                        setFullscreen(containsFs == TRUE);
                                    }
                                    return S_OK;
                                }),
                            &fsToken
                        );

                        gWebView->Navigate(gTargetUrl.c_str());
                    }

                    resizeWebView();
                    gController->put_IsVisible(TRUE);
                    return S_OK;
                });

            env->CreateCoreWebView2Controller(hwnd, ctrlCompleted);
            ctrlCompleted->Release();
            return S_OK;
        });

    std::wstring extraArgs =
        L"--autoplay-policy=no-user-gesture-required "
        L"--disable-background-timer-throttling "
        L"--disable-renderer-backgrounding "
        L"--allow-file-access-from-files";
    wchar_t existingArgs[2048]{};
    DWORD existingLen = GetEnvironmentVariableW(L"WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", existingArgs, 2048);
    if (existingLen > 0 && existingLen < 2048) {
        extraArgs = std::wstring(existingArgs) + L" " + extraArgs;
    }
    SetEnvironmentVariableW(L"WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", extraArgs.c_str());

    HRESULT hrEnv = CreateCoreWebView2EnvironmentWithOptions(nullptr, wv2UserDataDir.c_str(), nullptr, envCompleted);
    if (FAILED(hrEnv)) {
        MessageBoxW(
            hwnd,
            L"Echec de creation de l'environnement WebView2.\n"
            L"Verifiez que Microsoft Edge WebView2 Runtime est installe.",
            L"Echo Gestion",
            MB_ICONERROR | MB_OK
        );
    }
    envCompleted->Release();
}

void showTrayMenu(HWND hwnd) {
    POINT pt{};
    GetCursorPos(&pt);
    HMENU menu = CreatePopupMenu();
    AppendMenuW(menu, MF_STRING, ID_TRAY_OPEN, L"Ouvrir Echo Gestion");
    AppendMenuW(menu, MF_STRING, ID_TRAY_FULLSCREEN, L"Plein Ecran (F11)");
    AppendMenuW(menu, MF_STRING, ID_TRAY_DOWNLOADS, L"Dossier Telechargements");
    AppendMenuW(menu, MF_STRING, ID_TRAY_TEST_NOTIFY, L"Tester notification push");
    AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
    AppendMenuW(menu, MF_STRING, ID_TRAY_EXIT, L"Quitter Echo Gestion");

    SetForegroundWindow(hwnd);
    UINT cmd = TrackPopupMenu(menu, TPM_RETURNCMD | TPM_NONOTIFY, pt.x, pt.y, 0, hwnd, nullptr);
    DestroyMenu(menu);

    switch (cmd) {
        case ID_TRAY_OPEN:
            restoreAndFocusWindow();
            break;
        case ID_TRAY_FULLSCREEN:
            restoreAndFocusWindow();
            setFullscreen(!gIsFullscreen);
            break;
        case ID_TRAY_DOWNLOADS: {
            fs::path dl = getDownloadsDir();
            ShellExecuteW(gHwnd, L"explore", dl.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
            break;
        }
        case ID_TRAY_TEST_NOTIFY:
            showNativeNotification(L"Echo Gestion", L"Notifications push Windows actives.");
            break;
        case ID_TRAY_EXIT:
            DestroyWindow(hwnd);
            break;
        default:
            break;
    }
}

LRESULT CALLBACK wndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    switch (msg) {
        case WM_SIZE:
            resizeWebView();
            return 0;
        case WM_KEYDOWN:
            if (wParam == VK_F11) {
                setFullscreen(!gIsFullscreen);
                return 0;
            }
            break;
        case WM_TRAYICON: {
            UINT ev = LOWORD(lParam);
            if (ev == WM_LBUTTONUP || ev == WM_LBUTTONDBLCLK || ev == NIN_BALLOONUSERCLICK) {
                restoreAndFocusWindow();
                if (ev == NIN_BALLOONUSERCLICK && !gLastNotifyTabId.empty()) {
                    navigateAppToTab(gLastNotifyTabId);
                    gLastNotifyTabId.clear();
                }
            } else if (ev == WM_RBUTTONUP || ev == WM_CONTEXTMENU) {
                showTrayMenu(hwnd);
            }
            return 0;
        }
        case WM_CLOSE:
            if (gMinimizeToTrayOnClose) {
                ShowWindow(hwnd, SW_HIDE);
                if (!gTrayHintShown) {
                    gTrayHintShown = true;
                    showNativeNotification(
                        L"Echo Gestion",
                        L"L'application reste active en arriere-plan pour vos notifications push."
                    );
                }
                return 0;
            }
            DestroyWindow(hwnd);
            return 0;
        case WM_ERASEBKGND: {
            HDC hdc = reinterpret_cast<HDC>(wParam);
            RECT rc{};
            GetClientRect(hwnd, &rc);
            HBRUSH bg = CreateSolidBrush(RGB(15, 23, 42));
            FillRect(hdc, &rc, bg);
            DeleteObject(bg);
            return 1;
        }
        case WM_DESTROY:
            removeTrayIcon();
            if (gWebView) { gWebView->Release(); gWebView = nullptr; }
            if (gController) { gController->Close(); gController->Release(); gController = nullptr; }
            if (gEnv) { gEnv->Release(); gEnv = nullptr; }
            PostQuitMessage(0);
            return 0;
        default:
            break;
    }
    return DefWindowProcW(hwnd, msg, wParam, lParam);
}

void parseCommandLine() {
    int argc = 0;
    LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    if (!argv) return;
    for (int i = 1; i < argc; ++i) {
        std::wstring arg(argv[i]);
        if (arg == L"--dev" || arg == L"--local") {
            gTargetUrl = L"http://127.0.0.1:5173/";
        } else if (arg.rfind(L"--url=", 0) == 0) {
            gTargetUrl = arg.substr(6);
        }
    }
    LocalFree(argv);
}

} // namespace

int WINAPI wWinMain(HINSTANCE hInstance, HINSTANCE, PWSTR, int nCmdShow) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    SetCurrentProcessExplicitAppUserModelID(kAppUserModelId);

    // Single instance lock (identique a Electron requestSingleInstanceLock)
    gSingleInstanceMutex = CreateMutexW(nullptr, TRUE, kSingleInstanceMutexName);
    if (gSingleInstanceMutex && GetLastError() == ERROR_ALREADY_EXISTS) {
        HWND existing = FindWindowW(kWindowClassName, nullptr);
        if (existing) {
            if (IsIconic(existing) || !IsWindowVisible(existing)) {
                ShowWindow(existing, SW_RESTORE);
            }
            SetForegroundWindow(existing);
        }
        CloseHandle(gSingleInstanceMutex);
        return 0;
    }

    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    gHInstance = hInstance;

    wchar_t exeBuf[MAX_PATH]{};
    GetModuleFileNameW(nullptr, exeBuf, MAX_PATH);
    gExeDir = fs::path(exeBuf).parent_path();

    // Par defaut : charger le bundle local www/index.html (ou dist/index.html en dev)
    fs::path wwwIndex = gExeDir / L"www" / L"index.html";
    if (!fs::exists(wwwIndex)) {
        fs::path distIndex = gExeDir.parent_path().parent_path() / L"dist" / L"index.html";
        if (fs::exists(distIndex)) wwwIndex = distIndex;
    }
    gTargetUrl = pathToFileUrl(wwwIndex);
    parseCommandLine();

    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.style = CS_HREDRAW | CS_VREDRAW;
    wc.lpfnWndProc = wndProc;
    wc.hInstance = hInstance;
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hIcon = LoadIconW(hInstance, MAKEINTRESOURCEW(IDI_APP_ICON));
    wc.hIconSm = static_cast<HICON>(LoadImageW(
        hInstance, MAKEINTRESOURCEW(IDI_APP_ICON), IMAGE_ICON,
        GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), LR_DEFAULTCOLOR
    ));
    wc.lpszClassName = kWindowClassName;
    RegisterClassExW(&wc);

    WNDCLASSEXW authWc{};
    authWc.cbSize = sizeof(authWc);
    authWc.lpfnWndProc = authWndProc;
    authWc.hInstance = hInstance;
    authWc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    authWc.hIcon = wc.hIcon;
    authWc.hIconSm = wc.hIconSm;
    authWc.lpszClassName = kAuthWindowClassName;
    RegisterClassExW(&authWc);

    int screenW = GetSystemMetrics(SM_CXSCREEN);
    int screenH = GetSystemMetrics(SM_CYSCREEN);
    int winW = std::max(1024, std::min(1280, screenW - 80));
    int winH = std::max(768, std::min(800, screenH - 80));
    int posX = (screenW - winW) / 2;
    int posY = (screenH - winH) / 2;

    std::wstring title = std::wstring(L"Echo Gestion v") + kAppVersion;
    gHwnd = CreateWindowExW(
        0, kWindowClassName,
        title.c_str(),
        WS_OVERLAPPEDWINDOW,
        posX, posY, winW, winH,
        nullptr, nullptr, hInstance, nullptr
    );
    if (!gHwnd) {
        CoUninitialize();
        if (gSingleInstanceMutex) CloseHandle(gSingleInstanceMutex);
        return 1;
    }

    BOOL darkMode = TRUE;
    DwmSetWindowAttribute(gHwnd, 20 /* DWMWA_USE_IMMERSIVE_DARK_MODE */, &darkMode, sizeof(darkMode));

    initTrayIcon(gHwnd, hInstance);
    ShowWindow(gHwnd, nCmdShow);
    UpdateWindow(gHwnd);

    initWebView(gHwnd);

    MSG msg{};
    while (GetMessageW(&msg, nullptr, 0, 0)) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }

    CoUninitialize();
    if (gSingleInstanceMutex) {
        ReleaseMutex(gSingleInstanceMutex);
        CloseHandle(gSingleInstanceMutex);
    }
    return static_cast<int>(msg.wParam);
}
