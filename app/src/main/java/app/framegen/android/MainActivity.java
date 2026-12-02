package app.framegen.android;

import android.app.Activity;
import android.animation.ValueAnimator;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.content.res.ColorStateList;
import android.graphics.drawable.Drawable;
import android.text.TextUtils;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.PopupWindow;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.view.Display;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.webkit.ScriptHandler;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity implements BackgroundAudioService.PlaybackControls {
    private static final String HOME = "https://appassets.androidplatform.net/player.html";
    private static final String ASSET_HOST = "appassets.androidplatform.net";
    private static final String MODEL_PREFIX = "/.framegen-android/v1/";
    private static final int FILE_PICKER = 1;
    private static final int MAX_TABS = 8;
    private static final String GOOGLE = "https://www.google.com/";
    private static final java.util.Set<String> YOUTUBE_ORIGINS =
            new java.util.HashSet<>(Arrays.asList("https://youtube.com", "https://*.youtube.com",
                    "https://youtube-nocookie.com", "https://*.youtube-nocookie.com"));
    private static final int BACKGROUND = 0xff10151d;
    private static final int CHROME = 0xff131a24;
    private static final int PANEL = 0xff202b3a;
    private static final int LINE = 0xff293647;
    private static final int TEXT = 0xffeff5fd;
    private static final int MUTED = 0xffaebdce;
    private static final int ACCENT = 0xffa6dcff;
    private static final int GLASS_ACCENT = 0xffa9f5d6;
    private static final int ENGINE_AUTO = 0;
    private static final int ENGINE_RT = 1;
    private static final int ENGINE_FLYHIGH = 2;
    private static final List<String> AD_HOSTS = Arrays.asList(
            "doubleclick.net", "googlesyndication.com", "adservice.google.com",
            "googleadservices.com", "2mdn.net", "adnxs.com", "taboola.com", "outbrain.com");

    private WebView web;
    private FrameLayout pages;
    private final List<BrowserTab> tabs = new ArrayList<>();
    private final java.util.LinkedHashMap<String, Long> siteVisits = new java.util.LinkedHashMap<>();
    private BrowserTab activeTab;
    private ImageButton tabsAction;
    private FrameLayout root;
    private LinearLayout layout;
    private EditText address;
    private String currentUrl = HOME;
    private ImageButton addressAction;
    private ImageButton backAction;
    private ProgressBar pageProgress;
    private LinearLayout navigation;
    private FrameLayout browserContent;
    private boolean keyboardVisible;
    private int navigationInset;
    private PopupWindow browserPanel;
    private TextView panelStats;
    private String detailedStats = "Запусти видео";
    private String compactStats = "— FPS";
    private TextView fullscreenHud;
    private TextView fullscreenGpu;
    private TextView fullscreenDetails;
    private String compactGpu = "GPU —";
    private Button fpsButton;
    private Button fgToggle;
    private TextView fullscreenToggle;
    private int lastTargetFps = 60;
    private int originalCutoutMode;
    private int modeRevision;
    private LinearLayout toolbar;
    private FrameLayout fullscreenBar;
    private View fullscreenRotate;
    private boolean theater;
    private int quality;
    private ValueCallback<Uri[]> fileResult;
    private BrowserTab videoPickerTab;
    private View fullscreen;
    private WebChromeClient.CustomViewCallback fullscreenCallback;
    private String runtime;
    private String youtubeFilter;
    private volatile boolean blockAds;
    private volatile boolean skipSponsors;
    private final ExecutorService sponsorWorker = Executors.newSingleThreadExecutor();
    private boolean sponsorRequestPending;
    private long nextSponsorRequest;
    private int targetFps;
    private int effectiveFps;
    private int powerTier;
    private boolean ecoMode;
    private boolean videoPlaying;
    private int requestedRefresh = -1;
    private int engineMode;
    private boolean animeSmoothing;
    private boolean browserAnimations;
    private boolean portableGpu;
    private boolean backgroundAudio;
    private boolean checkingBackgroundAudio;
    private int silentAudioChecks;
    private int audioSession;
    private long lastBackgroundAudio;
    private long audioRetryTime;
    private PowerManager powerManager;
    private int thermalStatus;
    private final PowerManager.OnThermalStatusChangedListener thermalListener = value -> {
        thermalStatus = value;
        refreshPowerPolicy();
    };
    private final BroadcastReceiver powerReceiver = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            refreshPowerPolicy();
        }
    };
    private final GpuLoad gpuLoad = new GpuLoad();
    private int originalDisplayMode;
    private boolean observing;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final CommunityFilters communityFilters = new CommunityFilters();
    private boolean expandedFullscreenHud;
    private final Runnable statsPoll = this::pollStats;
    private final Runnable audioPoll = this::checkHiddenAudio;

    private static final class BrowserTab {
        PlaybackWebView view;
        String url;
        String lastVisitUrl;
        boolean localVideo;
        int documentId;
        int progress = 100;
        boolean pageReady;
        boolean readingStats;
        boolean closed;
        ScriptHandler filterScript;

        BrowserTab(String url) {
            this.url = url;
        }
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        root = new FrameLayout(this);
        layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setBackgroundColor(BACKGROUND);
        root.addView(layout);
        root.setBackgroundColor(BACKGROUND);
        getWindow().setStatusBarColor(BACKGROUND);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarContrastEnforced(false);
        originalCutoutMode = getWindow().getAttributes().layoutInDisplayCutoutMode;
        powerManager = getSystemService(PowerManager.class);
        setContentView(root);
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets bars = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                if (fullscreenBar == null) {
                    navigationInset = bars.bottom;
                    int keyboard = insets.getInsets(WindowInsets.Type.ime()).bottom;
                    keyboardVisible = keyboard > 0;
                    view.setPadding(bars.left, bars.top, bars.right, keyboard);
                    if (navigation != null) {
                        FrameLayout.LayoutParams dock = (FrameLayout.LayoutParams) navigation.getLayoutParams();
                        if (dock.bottomMargin != dp(7) + navigationInset) {
                            dock.bottomMargin = dp(7) + navigationInset;
                            navigation.setLayoutParams(dock);
                        }
                        navigation.setVisibility(keyboardVisible || theater ? View.GONE : View.VISIBLE);
                        updatePageBottomMargin();
                    }
                } else {
                    view.setPadding(0, 0, 0, 0);
                    android.graphics.Insets cutout = insets.getInsetsIgnoringVisibility(
                            WindowInsets.Type.displayCutout());
                    FrameLayout.LayoutParams params = (FrameLayout.LayoutParams) fullscreenBar.getLayoutParams();
                    int side = getResources().getConfiguration().getLayoutDirection() == View.LAYOUT_DIRECTION_RTL
                            ? cutout.right : cutout.left;
                    int start = dp(8) + side;
                    int top = dp(8) + cutout.top;
                    if (params.getMarginStart() != start || params.topMargin != top) {
                        params.setMarginStart(start);
                        params.topMargin = top;
                        fullscreenBar.setLayoutParams(params);
                    }
                    if (fullscreenRotate != null) {
                        FrameLayout.LayoutParams rotation = (FrameLayout.LayoutParams) fullscreenRotate.getLayoutParams();
                        int end = dp(8) + (getResources().getConfiguration().getLayoutDirection() == View.LAYOUT_DIRECTION_RTL
                                ? cutout.left : cutout.right);
                        if (rotation.getMarginEnd() != end || rotation.topMargin != top) {
                            rotation.setMarginEnd(end);
                            rotation.topMargin = top;
                            fullscreenRotate.setLayoutParams(rotation);
                        }
                    }
                    if (fullscreenDetails != null) fullscreenDetails.setMaxWidth(Math.max(dp(120),
                            root.getWidth() - cutout.left - cutout.right - dp(16)));
                }
                return insets;
            });
        }

        try {
            String modelCode = readAsset("framegen/rt.js").replaceAll("(?m)^export ", "");
            // Keep the vendor files intact. Inject a scoped classic-script wrapper so that
            // page rules on script URLs do not control where the app loads its bundled code.
            String flyHigh = classicScript(readAsset("flyhigh/flyhigh_web.js")
                    .replace("export { initSync, __wbg_init as default };", "")
                    .replace("new URL('flyhigh_web_bg.wasm', import.meta.url)",
                            "undefined"));
            String adapters = classicScript(readAsset("flyhigh/adapters.js"));
            runtime = "(() => {\n" + readAsset("web-players.js")
                    + "\ninstallPlayerManager(window, function(window) {\n"
                    + "const {document, location, navigator, performance} = window;\n"
                    + "const fetch = window.fetch.bind(window);\n"
                    + "const requestAnimationFrame = window.requestAnimationFrame.bind(window);\n"
                    + "const cancelAnimationFrame = window.cancelAnimationFrame.bind(window);\n"
                    + "const setTimeout = window.setTimeout.bind(window), clearTimeout = window.clearTimeout.bind(window);\n"
                    + "const getComputedStyle = window.getComputedStyle.bind(window);\n"
                    + "const {MutationObserver, GPUTextureUsage, GPUBufferUsage} = window;\n"
                    + "const flyHighBindings = (() => {\n" + flyHigh
                    + "\nreturn { FhEngine, FhPacer, init: __wbg_init };\n})();\n"
                    + "const flyHighAdapters = (() => {\n" + adapters
                    + "\nreturn { VideoSource, CanvasPresenter, ReadbackNudge, CostSampler };\n})();\n"
                    + modelCode + "\n" + readAsset("compatibility.js")
                    + "\n" + readAsset("framegen/neural-gl.js")
                    + "\n" + readAsset("flyhigh-player.js")
                    + "\n" + readAsset("interpolation.js") + "\nreturn window.framegenAndroid;\n});\n})();";
            youtubeFilter = readAsset("youtube-filter.js");
        } catch (IOException error) {
            throw new IllegalStateException("Framegen assets missing", error);
        }

        quality = getPreferences(MODE_PRIVATE).getInt("quality", 0);
        engineMode = getPreferences(MODE_PRIVATE).getInt("engineMode",
                getPreferences(MODE_PRIVATE).getBoolean("allowNeural", false) ? ENGINE_RT : ENGINE_AUTO);
        if (engineMode < ENGINE_AUTO || engineMode > ENGINE_FLYHIGH) {
            engineMode = ENGINE_AUTO;
            getPreferences(MODE_PRIVATE).edit().putInt("engineMode", engineMode).apply();
        }
        animeSmoothing = getPreferences(MODE_PRIVATE).getBoolean("animeSmoothing", true);
        browserAnimations = getPreferences(MODE_PRIVATE).getBoolean("browserAnimations", true);
        lastTargetFps = getPreferences(MODE_PRIVATE).getInt("lastTargetFps", 60);
        String soc = android.os.Build.VERSION.SDK_INT >= 31
                ? android.os.Build.SOC_MANUFACTURER + " " + android.os.Build.SOC_MODEL : "";
        portableGpu = (soc + " " + android.os.Build.HARDWARE + " " + android.os.Build.BOARD)
                .toLowerCase(java.util.Locale.ROOT).matches(".*(?:media[ _-]?tek|dimensity|\\bmt[ _-]?\\d{4}).*");
        restoreSiteVisits();
        ecoMode = getPreferences(MODE_PRIVATE).getBoolean("ecoMode", false);
        backgroundAudio = getPreferences(MODE_PRIVATE).getBoolean("backgroundAudio", false);
        blockAds = getPreferences(MODE_PRIVATE).getBoolean("blockAds", true);
        skipSponsors = getPreferences(MODE_PRIVATE).getBoolean("skipSponsors", false);
        createAddressBar();

        browserContent = new FrameLayout(this);
        layout.addView(browserContent, new LinearLayout.LayoutParams(-1, 0, 1));
        pages = new FrameLayout(this);
        browserContent.addView(pages, new FrameLayout.LayoutParams(-1, -1));
        createNavigationBar();
        layout.setFocusableInTouchMode(true);
        layout.requestFocus();
        originalDisplayMode = getWindow().getAttributes().preferredDisplayModeId;
        restoreTabs(state);
    }

    private static String classicScript(String module) {
        return module.replaceAll("(?m)^export ", "");
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private void restoreTabs(Bundle state) {
        ArrayList<String> urls = state == null ? null : state.getStringArrayList("tabUrls");
        if (urls != null) {
            for (String url : urls) {
                if (url != null && isHttps(Uri.parse(url))) tabs.add(new BrowserTab(url));
                if (tabs.size() == MAX_TABS + 1) break;
            }
        }
        if (tabs.isEmpty()) tabs.add(new BrowserTab(HOME));
        int selected = state == null ? 0 : state.getInt("selectedTab", 0);
        selectTab(tabs.get(Math.min(tabs.size() - 1, Math.max(0, selected))));
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        ArrayList<String> urls = new ArrayList<>();
        for (BrowserTab tab : tabs) urls.add(tab.url.length() <= 8192 ? tab.url : HOME);
        state.putStringArrayList("tabUrls", urls);
        state.putInt("selectedTab", tabs.indexOf(activeTab));
    }

    private WebView createWebView(BrowserTab tab) {
        PlaybackWebView view = new PlaybackWebView(this);
        tab.view = view;
        view.setBackgroundColor(BACKGROUND);
        view.getSettings().setSupportMultipleWindows(true);
        view.getSettings().setJavaScriptCanOpenWindowsAutomatically(false);
        view.getSettings().setJavaScriptEnabled(true);
        view.getSettings().setDomStorageEnabled(true);
        view.getSettings().setAllowFileAccess(false);
        view.getSettings().setAllowContentAccess(false);
        view.getSettings().setMediaPlaybackRequiresUserGesture(true);
        view.setWebViewClient(new BrowserClient(tab));
        view.setWebChromeClient(new BrowserChrome(tab));
        view.setOnLongClickListener(ignored -> showLinkMenu(tab));
        registerSponsorLookup(tab);
        registerAudioPlaybackListener(tab);
        registerYoutubeFilter(tab);
        pages.addView(view, new FrameLayout.LayoutParams(-1, -1));
        return view;
    }

    private void newTab(String url) {
        if (tabs.size() >= MAX_TABS) {
            android.widget.Toast.makeText(this, "Открыто 8 вкладок. Закрой одну, чтобы добавить новую.",
                    android.widget.Toast.LENGTH_SHORT).show();
            return;
        }
        addTab(url);
    }

    private void addTab(String url) {
        BrowserTab tab = new BrowserTab(url);
        tabs.add(tab);
        selectTab(tab);
    }

    private void showHome() {
        if (HOME.equals(activeTab.url) && !activeTab.localVideo) return;
        for (BrowserTab tab : tabs) {
            if (HOME.equals(tab.url) && !tab.localVideo) {
                selectTab(tab);
                return;
            }
        }
        // Keep every open page, even when all normal tab slots are occupied.
        if (tabs.size() <= MAX_TABS) addTab(HOME);
        else android.widget.Toast.makeText(this, "Закрой одну из вкладок, чтобы открыть главную.",
                android.widget.Toast.LENGTH_SHORT).show();
    }

    private void restoreSiteVisits() {
        try {
            JSONObject stored = new JSONObject(getPreferences(MODE_PRIVATE).getString("siteVisits", "{}"));
            stored.keys().forEachRemaining(origin -> siteVisits.put(origin, stored.optLong(origin)));
        } catch (org.json.JSONException ignored) {}
    }

    private void recordSiteVisit(BrowserTab tab, String url) {
        Uri uri = Uri.parse(url).buildUpon().fragment(null).build();
        if (!isHttps(uri) || ASSET_HOST.equalsIgnoreCase(uri.getHost())
                || uri.toString().equals(tab.lastVisitUrl)) return;
        tab.lastVisitUrl = uri.toString();
        String origin = "https://" + uri.getEncodedAuthority().toLowerCase(java.util.Locale.ROOT);
        long visits = siteVisits.getOrDefault(origin, 0L);
        if (visits == 0 && siteVisits.size() >= 100) {
            String least = Collections.min(siteVisits.entrySet(), java.util.Map.Entry.comparingByValue()).getKey();
            siteVisits.remove(least);
        }
        siteVisits.put(origin, Math.min(100000L, visits + 1));
        getPreferences(MODE_PRIVATE).edit().putString("siteVisits", new JSONObject(siteVisits).toString()).apply();
    }

    private void updateHomeVisits(BrowserTab tab) {
        if (tab == null || tab.view == null || !HOME.equals(tab.view.getUrl())) return;
        JSONArray payload = new JSONArray();
        siteVisits.entrySet().stream().filter(entry -> entry.getValue() >= 2)
                .sorted(java.util.Map.Entry.<String, Long>comparingByValue().reversed()
                        .thenComparing(java.util.Map.Entry.comparingByKey())).limit(6).forEach(entry -> {
                    String url = entry.getKey();
                    String domain = Uri.parse(url).getHost();
                    if (domain == null) return;
                    try {
                        payload.put(new JSONObject().put("url", url)
                                .put("title", domain.replaceFirst("^(www|m)\\.", "")));
                    } catch (org.json.JSONException ignored) {}
                });
        tab.view.evaluateJavascript("if(location.href===" + JSONObject.quote(HOME)
                + ")window.framegenHome?.setVisits(JSON.parse(" + JSONObject.quote(payload.toString()) + "))", null);
    }

    private void selectTab(BrowserTab tab) {
        dismissPanel();
        leaveAddress();
        if (tab == activeTab) return;
        stopAudioSession();
        closeFullscreen();
        if (activeTab != null) {
            WebView old = activeTab.view;
            activeTab.view.setBackgroundPlayback(false);
            old.evaluateJavascript(
                    "window.framegenPlayers?.suspend(true);"
                    + "document.querySelectorAll('video,audio').forEach(media=>media.pause());", null);
            old.setVisibility(View.GONE);
            old.onPause();
        }
        activeTab = tab;
        boolean load = tab.view == null;
        web = load ? createWebView(tab) : tab.view;
        web.setVisibility(View.VISIBLE);
        tab.view.setBackgroundPlayback(backgroundAudio);
        if (observing) web.onResume();
        videoPlaying = false;
        requestedRefresh = -1;
        updateRefreshRate();
        updateAddress(tab.url);
        updateProgress(tab.progress);
        updateTabButton();
        showStats(null);
        if (load) web.loadUrl(tab.url);
        else if (tab.pageReady) {
            setMode();
            updateHomeVisits(tab);
        }
        if (!load && browserAnimations && ValueAnimator.areAnimatorsEnabled()) {
            web.animate().cancel();
            web.setAlpha(0.78f);
            web.animate().alpha(1f).setDuration(170).start();
        }
    }

    private void closeTab(BrowserTab tab) {
        int index = tabs.indexOf(tab);
        if (index < 0) return;
        tabs.remove(index);
        if (tabs.isEmpty()) tabs.add(new BrowserTab(HOME));
        if (tab == activeTab) selectTab(tabs.get(Math.min(index, tabs.size() - 1)));
        disposeTab(tab);
        updateTabButton();
        showTabsPanel();
    }

    private void disposeTab(BrowserTab tab) {
        tab.closed = true;
        if (tab.view == null) return;
        if (tab.filterScript != null) {
            try { tab.filterScript.remove(); } catch (RuntimeException ignored) {}
        }
        pages.removeView(tab.view);
        tab.view.destroy();
    }

    private boolean showLinkMenu(BrowserTab tab) {
        if (tab != activeTab) return false;
        WebView.HitTestResult hit = web.getHitTestResult();
        if (hit == null || hit.getType() != WebView.HitTestResult.SRC_ANCHOR_TYPE) return false;
        String url = hit.getExtra();
        if (url == null || !isHttps(Uri.parse(url))) return false;
        new android.app.AlertDialog.Builder(this)
                .setItems(new String[]{"Открыть в новой вкладке"}, (dialog, which) -> newTab(url))
                .setNegativeButton("Отмена", null).show();
        return true;
    }

    private GradientDrawable rounded(int color, int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(radius));
        return shape;
    }

    private TextView createHud() {
        TextView hud = new TextView(this);
        hud.setPadding(dp(10), dp(5), dp(10), dp(5));
        hud.setTextColor(Color.rgb(219, 255, 241));
        hud.setTextSize(15);
        hud.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        GradientDrawable background = new GradientDrawable();
        background.setColor(0xf01b3530);
        background.setCornerRadius(dp(8));
        hud.setBackground(background);
        return hud;
    }

    private static String fpsText(org.json.JSONObject stats, String key) {
        int value = stats == null ? -1 : stats.optInt(key, -1);
        return value >= 0 && value <= 1000 ? Integer.toString(value) : "—";
    }

    private void showStats(org.json.JSONObject stats) {
        if (stats != null && stats.optInt("configuredFps", -1) != effectiveFps) stats = null;
        String source = fpsText(stats, "input");
        String sourceRate = fpsText(stats, "sourceFps");
        String engineInput = fpsText(stats, "engineInputFps");
        String output = effectiveFps == 0 ? "—" : fpsText(stats, "output");
        String generated = effectiveFps == 0 ? "—" : fpsText(stats, "generated");
        String renderer = fpsText(stats, "renderHz");
        int refresh = Math.round(getWindowManager().getDefaultDisplay().getRefreshRate());
        boolean playing = stats != null && stats.optBoolean("playing");
        boolean bypassed = stats != null && stats.optBoolean("bypassed");
        boolean running = effectiveFps > 0 && stats != null && stats.optBoolean("running");
        int systemGpu = playing ? gpuLoad.read() : -1;
        int gpuPercent = running ? stats.optInt("gpuBudgetPercent", -1) : -1;
        double gpuMs = running ? stats.optDouble("gpuMs", -1) : -1;
        double queueMs = running ? stats.optDouble("queueMs", -1) : -1;
        String gpu = systemGpu >= 0 ? "GPU " + systemGpu + "%" : "";
        String fgBudget = gpuPercent >= 0 && gpuPercent <= 10000 ? "Бюджет FG ≈" + gpuPercent + "%" : "";
        String queue = queueMs >= 0 && queueMs <= 1000
                ? String.format(java.util.Locale.ROOT, "Очередь %.1f мс", queueMs) : "";
        String state = targetFps == 0 ? "FG выключен" : effectiveFps == 0 ? "FG на паузе из-за нагрева"
                : bypassed ? "Исходной частоты достаточно" : running ? "FG активен" : "FG в ожидании";
        String shownFps = running ? output : source;
        if (fpsButton != null) setTextIfChanged(fpsButton, (targetFps == 0 ? lastTargetFps : targetFps) + " FPS");
        String backend = stats == null ? "" : oneLine(stats.optString("backend"), 34);
        String note = stats == null ? "Запусти видео" : oneLine(stats.optString("status"), 155);
        int width = stats == null ? 0 : stats.optInt("sourceWidth");
        if (playing && effectiveFps > 0 && engineMode != ENGINE_AUTO && powerTier == 2 && !backend.isEmpty()) {
            note = "ИИ на паузе · энергосбережение или нагрев";
        }
        int height = stats == null ? 0 : stats.optInt("sourceHeight");
        int renderWidth = stats == null ? 0 : stats.optInt("renderWidth");
        int renderHeight = stats == null ? 0 : stats.optInt("renderHeight");
        int modelWidth = stats == null ? 0 : stats.optInt("modelWidth");
        int modelHeight = stats == null ? 0 : stats.optInt("modelHeight");
        String gpuDetails = gpu.isEmpty() ? "Общая нагрузка GPU недоступна" : gpu + " · общая нагрузка";
        if (!fgBudget.isEmpty()) gpuDetails += " · " + fgBudget;
        String description = state + " · " + gpuDetails
                + (gpuMs >= 0 && gpuMs < 1000
                    ? String.format(java.util.Locale.ROOT, " (%.2f мс)", gpuMs) : "")
                + (gpuPercent < 0 && !queue.isEmpty() ? " · " + queue : "")
                + "\nЭкран " + refresh + " Гц"
                + ("—".equals(renderer) ? "" : " · WebView " + renderer + " кадр/с");
        if (effectiveFps != 0) description += " · цель " + effectiveFps + " FPS";
        if (playing && refresh + 5 < effectiveFps) {
            description += "\nAndroid держит " + refresh + " Гц. Проверь режим экрана для Framegen и энергосбережение.";
        }
        if (!"—".equals(sourceRate) && !sourceRate.equals(source)) {
            description += "\nИсходник ≈" + sourceRate + " FPS · WebView передал " + source;
        }
        if (running && !"—".equals(engineInput)) description += "\nFlyHigh принял " + engineInput + " кадр/с";
        if (width > 0 && height > 0 && width <= 16384 && height <= 16384) {
            description += "\nИсточник " + width + "×" + height;
            if (renderWidth > 0 && renderHeight > 0 && renderWidth <= 16384 && renderHeight <= 16384) {
                description += " · вывод " + renderWidth + "×" + renderHeight;
            }
            if (modelWidth > 0 && modelHeight > 0 && modelWidth <= 16384 && modelHeight <= 16384) {
                description += "\nПромежуточные " + modelWidth + "×" + modelHeight;
                if ("Canvas".equals(stats.optString("captureMode"))) description += " · захват Canvas";
            }
        }
        compactStats = shownFps + " FPS";
        compactGpu = gpu.isEmpty() ? "GPU —" : gpu;
        String detailLine = backend + (note.isEmpty() ? "" : (backend.isEmpty() ? "" : " · ") + note);
        if (stats != null && stats.optBoolean("animeCadenceActive")) detailLine += " · плавность аниме";
        if (stats != null && stats.optBoolean("flyHighActive")) detailLine += " · Stream + Pacer";
        detailedStats = "Видео " + source + " FPS  ·  FG " + output + " FPS  ·  +" + generated
                + "\n\n" + description + (detailLine.isEmpty() ? "" : "\n" + detailLine);
        if (effectiveFps > 0 && engineMode != ENGINE_AUTO && (stats == null
                || !stats.optBoolean(engineMode == ENGINE_FLYHIGH ? "flyHighActive" : "neuralActive"))) {
            detailedStats += "\nВыбран " + engineLabel() + (backend.isEmpty() ? "" : " · работает запасной режим");
        }
        if (panelStats != null) setTextIfChanged(panelStats, detailedStats);
        if (fullscreenHud != null) {
            setTextIfChanged(fullscreenHud, compactStats);
            setTextIfChanged(fullscreenGpu, compactGpu);
            if (expandedFullscreenHud) setTextIfChanged(fullscreenDetails, detailedStats);
        }
    }

    private static String oneLine(String text, int limit) {
        String clean = text.replaceAll("[\\p{Cc}\\p{Cf}]", " ").trim();
        return clean.substring(0, Math.min(clean.length(), limit));
    }

    private static void setTextIfChanged(TextView view, String text) {
        if (!text.contentEquals(view.getText())) view.setText(text);
    }

    private void pollStats() {
        if (!observing) return;
        BrowserTab tab = activeTab;
        if (tab.pageReady && !tab.readingStats) {
            int page = tab.documentId;
            int revision = modeRevision;
            tab.readingStats = true;
            boolean checkAudio = backgroundAudio;
            tab.view.evaluateJavascript("window.framegenPlayers?.stats(" + checkAudio + ")", result -> {
                if (page != tab.documentId) return;
                tab.readingStats = false;
                if (tab != activeTab || revision != modeRevision) return;
                if (!observing || result == null || result.length() > 2048) return;
                try {
                    org.json.JSONObject stats = new org.json.JSONObject(result);
                    boolean playing = stats.optBoolean("playing") && !stats.optBoolean("bypassed");
                    if (videoPlaying != playing) {
                        videoPlaying = playing;
                        updateRefreshRate();
                    }
                    if (stats.optBoolean("playing")) gpuLoad.request(SystemClock.elapsedRealtime());
                    if (checkAudio && backgroundAudio && stats.has("audioPlaying")) {
                        updateAudioSession(stats.optBoolean("audioPlaying"));
                    }
                    showStats(stats);
                }
                catch (org.json.JSONException ignored) { showStats(null); }
            });
        }
        mainHandler.postDelayed(statsPoll, 950);
    }

    @Override protected void onResume() {
        super.onResume();
        web.onResume();
        observing = true;
        activeTab.view.setBackgroundPlayback(backgroundAudio);
        mainHandler.removeCallbacks(audioPoll);
        web.evaluateJavascript("window.framegenPlayers?.leaveBackgroundAudio()", null);
        thermalStatus = powerManager.getCurrentThermalStatus();
        powerManager.addThermalStatusListener(getMainExecutor(), thermalListener);
        IntentFilter filter = new IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED);
        if (android.os.Build.VERSION.SDK_INT >= 33) registerReceiver(powerReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(powerReceiver, filter);
        refreshPowerPolicy();
        if (activeTab.pageReady) setMode();
        if (blockAds) communityFilters.refresh();
        mainHandler.post(statsPoll);
    }

    @Override protected void onPause() {
        observing = false;
        videoPlaying = false;
        mainHandler.removeCallbacks(statsPoll);
        powerManager.removeThermalStatusListener(thermalListener);
        unregisterReceiver(powerReceiver);
        updateRefreshRate();
        if (backgroundAudio) {
            BrowserTab tab = activeTab;
            int page = tab.documentId;
            silentAudioChecks = 0;
            tab.view.setBackgroundPlayback(true);
            web.evaluateJavascript("window.framegenPlayers?.enterBackgroundAudio(" + isYoutubePage() + ")", result -> {
                if (!observing && activeTab == tab && page == tab.documentId && audioSession == 0
                        && !"true".equals(result)) tab.view.setBackgroundPlayback(false);
            });
            if (audioSession != 0) {
                lastBackgroundAudio = SystemClock.elapsedRealtime();
                mainHandler.postDelayed(audioPoll, 2500);
            }
        } else {
            web.evaluateJavascript("window.framegenPlayers?.suspend()", null);
            pauseWebPlayback();
            web.onPause();
        }
        super.onPause();
    }

    @Override protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (backgroundAudio && audioSession == 0) probeForegroundAudio();
    }

    private void toggleBackgroundAudio() {
        backgroundAudio = !backgroundAudio;
        getPreferences(MODE_PRIVATE).edit().putBoolean("backgroundAudio", backgroundAudio).apply();
        if (!backgroundAudio) {
            stopAudioSession();
            return;
        }
        activeTab.view.setBackgroundPlayback(true);
        audioRetryTime = 0;
        probeForegroundAudio();
    }

    private void probeForegroundAudio() {
        BrowserTab tab = activeTab;
        int page = tab.documentId;
        web.evaluateJavascript("window.framegenPlayers?.audioPlaying()", result -> {
            if (observing && backgroundAudio && tab == activeTab && page == tab.documentId) {
                updateAudioSession("true".equals(result));
            }
        });
    }

    private void registerAudioPlaybackListener(BrowserTab tab) {
        try {
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
            WebViewCompat.addWebMessageListener(tab.view, "framegenAudioPlayback", YOUTUBE_ORIGINS,
                    (view, message, origin, mainFrame, reply) -> {
                        if (mainFrame && backgroundAudio && observing && tab == activeTab
                                && message.getType() == WebMessageCompat.TYPE_STRING
                                && "playing".equals(message.getData())) probeForegroundAudio();
                    });
        } catch (RuntimeException | LinkageError unavailable) {
            // Playback is also detected by the normal stats poll.
        }
    }

    private void updateAudioSession(boolean playing) {
        if (!playing) {
            stopAudioSession();
            return;
        }
        if (audioSession != 0 || SystemClock.elapsedRealtime() < audioRetryTime) return;
        String name = web.getTitle();
        String title = name == null ? "" : oneLine(name, 80);
        audioSession = BackgroundAudioService.start(this, this, title.isEmpty() ? "Framegen" : title);
        if (audioSession == 0) audioRetryTime = SystemClock.elapsedRealtime() + 10000;
        else activeTab.view.setBackgroundPlayback(true);
    }

    private void checkHiddenAudio() {
        int session = audioSession;
        if (observing || session == 0) return;
        if (SystemClock.elapsedRealtime() - lastBackgroundAudio > 30000) {
            stopAudioSession();
            return;
        }
        if (!checkingBackgroundAudio) {
            checkingBackgroundAudio = true;
            web.evaluateJavascript("(()=>{const player=window.framegenPlayers;"
                    + "return !player ? null : player.audioPlaying() ? 1 : player.canResumeAudio() ? 0 : -1;})()", result -> {
                if (session != audioSession) return;
                checkingBackgroundAudio = false;
                if (observing) return;
                if ("1".equals(result)) {
                    lastBackgroundAudio = SystemClock.elapsedRealtime();
                    silentAudioChecks = 0;
                    BackgroundAudioService.reportPaused(session, false);
                } else if ("0".equals(result)) {
                    lastBackgroundAudio = SystemClock.elapsedRealtime();
                    silentAudioChecks = 0;
                    BackgroundAudioService.reportPaused(session, true);
                } else if ("-1".equals(result) && ++silentAudioChecks >= 2) {
                    stopAudioSession();
                }
            });
        }
        mainHandler.postDelayed(audioPoll, 3500);
    }

    private void pauseWebPlayback() {
        web.evaluateJavascript("if(window.framegenPlayers) window.framegenPlayers.pausePlayback();"
                + "else document.querySelectorAll('video,audio').forEach(media=>media.pause());", null);
    }

    @Override public void pauseBackgroundAudio(int session) {
        if (session != audioSession) return;
        audioRetryTime = SystemClock.elapsedRealtime() + 2500;
        web.evaluateJavascript("window.framegenPlayers?.pauseAudio()", null);
        if (!observing) activeTab.view.setBackgroundPlayback(false);
        lastBackgroundAudio = SystemClock.elapsedRealtime();
        BackgroundAudioService.reportPaused(session, true);
    }

    @Override public void resumeBackgroundAudio(int session) {
        if (session != audioSession) return;
        lastBackgroundAudio = SystemClock.elapsedRealtime();
        activeTab.view.setBackgroundPlayback(true);
        web.evaluateJavascript("window.framegenPlayers?.resumeAudio();", null);
    }

    @Override public void stopBackgroundAudio(int session) {
        if (session != audioSession) return;
        audioRetryTime = SystemClock.elapsedRealtime() + 2500;
        pauseWebPlayback();
        stopAudioSession();
        if (!observing) {
            activeTab.view.setBackgroundPlayback(false);
            web.onPause();
        }
    }

    private void stopAudioSession() {
        BackgroundAudioService.stop(this, audioSession);
        audioSession = 0;
        if (activeTab != null && activeTab.view != null) {
            activeTab.view.setBackgroundPlayback(observing && backgroundAudio);
        }
        checkingBackgroundAudio = false;
        mainHandler.removeCallbacks(audioPoll);
    }

    private String readAsset(String path) throws IOException {
        try (java.io.InputStream input = getAssets().open(path)) {
            java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            for (int count; (count = input.read(buffer)) != -1; ) {
                bytes.write(buffer, 0, count);
            }
            return new String(bytes.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private void createAddressBar() {
        toolbar = new LinearLayout(this);
        toolbar.setOrientation(LinearLayout.VERTICAL);
        toolbar.setBackgroundColor(CHROME);
        layout.addView(toolbar, new LinearLayout.LayoutParams(-1, -2));

        LinearLayout bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackground(glassSurface(24));
        LinearLayout.LayoutParams barParams = new LinearLayout.LayoutParams(-1, dp(44));
        barParams.setMargins(dp(12), dp(5), dp(12), dp(5));
        toolbar.addView(bar, barParams);

        android.widget.ImageView mark = new android.widget.ImageView(this);
        mark.setImageDrawable(getApplicationInfo().loadIcon(getPackageManager()));
        mark.setPadding(dp(8), dp(7), dp(4), dp(7));
        mark.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        bar.addView(mark, new LinearLayout.LayoutParams(dp(40), -1));

        address = new EditText(this);
        address.setSingleLine();
        address.setHint("Поиск или адрес");
        address.setTextSize(15);
        address.setTextColor(TEXT);
        address.setHintTextColor(MUTED);
        address.setPadding(0, 0, 0, 0);
        address.setBackgroundColor(Color.TRANSPARENT);
        address.setInputType(android.text.InputType.TYPE_CLASS_TEXT
                | android.text.InputType.TYPE_TEXT_VARIATION_URI);
        address.setImeOptions(EditorInfo.IME_ACTION_GO);
        bar.addView(address, new LinearLayout.LayoutParams(0, -1, 1));

        addressAction = addIcon(bar, BrowserIcon.RELOAD, "Обновить страницу", () -> {
            if (address.hasFocus()) openAddress();
            else web.reload();
        });
        addIcon(bar, BrowserIcon.ROTATE, "Повернуть экран", this::rotateScreen);
        address.setOnFocusChangeListener((view, focused) -> {
            updateAddressAction(focused);
            if (focused) {
                setTextIfChanged(address, HOME.equals(currentUrl) ? "" : currentUrl);
                address.selectAll();
            } else showAddress();
        });
        address.setOnEditorActionListener((view, action, event) -> {
            if (action != EditorInfo.IME_ACTION_GO && (event == null
                    || event.getKeyCode() != KeyEvent.KEYCODE_ENTER
                    || event.getAction() != KeyEvent.ACTION_UP)) return false;
            openAddress();
            return true;
        });
        pageProgress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        pageProgress.setProgressTintList(ColorStateList.valueOf(ACCENT));
        pageProgress.setProgressBackgroundTintList(ColorStateList.valueOf(LINE));
        pageProgress.setVisibility(View.INVISIBLE);
        toolbar.addView(pageProgress, new LinearLayout.LayoutParams(-1, dp(2)));
    }

    private void createNavigationBar() {
        navigation = new LinearLayout(this);
        GradientDrawable glass = new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
                new int[]{0xb5465662, 0xb629343d, 0xd61a232b});
        glass.setCornerRadius(dp(29));
        glass.setStroke(dp(1), 0x63e7f5ff);
        navigation.setBackground(glass);
        navigation.setGravity(Gravity.CENTER_VERTICAL);
        navigation.setPadding(dp(4), dp(3), dp(4), dp(3));
        FrameLayout.LayoutParams dock = new FrameLayout.LayoutParams(-1, dp(56), Gravity.BOTTOM);
        dock.setMargins(dp(10), 0, dp(10), dp(7) + navigationInset);
        browserContent.addView(navigation, dock);
        backAction = addIcon(navigation, BrowserIcon.BACK, "Назад", () -> {
            leaveAddress();
            if (web.canGoBack()) web.goBack();
        });
        addIcon(navigation, BrowserIcon.HOME, "Главная", this::showHome);
        fgToggle = addDockChip("FG", 1.12f,
                () -> changeTarget(targetFps == 0 ? lastTargetFps : 0));
        fgToggle.setOnLongClickListener(view -> { showEnginePanel(); return true; });
        fpsButton = addDockChip(lastTargetFps + " FPS", 1.36f, this::showFpsOptions);
        fpsButton.setContentDescription("Выбрать частоту генерации кадров");
        styleFpsButton();
        fpsButton.setOnLongClickListener(view -> { showStatsPanel(); return true; });
        addIcon(navigation, BrowserIcon.STATS, "FPS и нагрузка GPU", this::showStatsPanel);
        tabsAction = addIcon(navigation, BrowserIcon.TABS, "Вкладки", this::showTabsPanel);
        tabsAction.setOnLongClickListener(view -> { newTab(HOME); return true; });
        addIcon(navigation, BrowserIcon.MORE, "Меню браузера", this::showBrowserMenu);
        updateNavigation();
    }

    private Button addDockChip(String text, float weight, Runnable action) {
        Button button = new Button(this);
        button.setText(text);
        button.setAllCaps(false);
        button.setTextSize(12);
        button.setMinWidth(0);
        button.setMinimumWidth(0);
        button.setSingleLine(true);
        button.setEllipsize(TextUtils.TruncateAt.END);
        button.setPadding(dp(2), 0, dp(2), 0);
        button.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        button.setStateListAnimator(null);
        button.setOnClickListener(view -> {
            leaveAddress();
            action.run();
            animateDockTap(button);
        });
        navigation.addView(button, new LinearLayout.LayoutParams(0, dp(46), weight));
        return button;
    }

    private ImageButton addIcon(LinearLayout parent, BrowserIcon icon, String label, Runnable action) {
        ImageButton button = new ImageButton(this);
        button.setImageDrawable(icon.drawable(TEXT));
        button.setScaleType(android.widget.ImageView.ScaleType.FIT_CENTER);
        button.setPadding(dp(12), dp(12), dp(12), dp(12));
        button.setBackground(touchBackground(Color.TRANSPARENT, 20));
        button.setContentDescription(label);
        button.setTooltipText(label);
        button.setOnClickListener(view -> {
            action.run();
            if (parent == navigation) animateDockTap(button);
        });
        parent.addView(button, parent == navigation ? new LinearLayout.LayoutParams(0, dp(46), 1)
                : new LinearLayout.LayoutParams(dp(44), dp(44)));
        return button;
    }

    private void updateAddressAction(boolean editing) {
        addressAction.setImageDrawable((editing ? BrowserIcon.GO : BrowserIcon.RELOAD).drawable(TEXT));
        String label = editing ? "Открыть адрес" : "Обновить страницу";
        addressAction.setContentDescription(label);
        addressAction.setTooltipText(label);
    }

    private void styleFpsButton() {
        boolean enabled = targetFps > 0;
        fgToggle.setTextColor(enabled ? GLASS_ACCENT : MUTED);
        fgToggle.setBackground(touchBackground(enabled ? 0xb92a5144 : 0x24ffffff, 23));
        fgToggle.setContentDescription(enabled ? "Выключить генерацию кадров" : "Включить генерацию кадров");
        fgToggle.setTooltipText(fgToggle.getContentDescription());
        fgToggle.setSelected(enabled);
        fpsButton.setTextColor(TEXT);
        fpsButton.setBackground(touchBackground(Color.TRANSPARENT, 23));
    }

    private void animateDockTap(View view) {
        if (!browserAnimations || !ValueAnimator.areAnimatorsEnabled()) return;
        view.animate().cancel();
        view.setScaleX(0.91f);
        view.setScaleY(0.91f);
        view.animate().scaleX(1f).scaleY(1f).setDuration(210)
                .setInterpolator(new android.view.animation.OvershootInterpolator(1.6f)).start();
    }

    private GradientDrawable glassSurface(int radius) {
        GradientDrawable background = new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
                new int[]{0xff39434c, 0xff29333c, 0xff222c34});
        background.setCornerRadius(dp(radius));
        background.setStroke(dp(1), 0x43d9ecf5);
        return background;
    }

    private void showFpsOptions() {
        LinearLayout content = panelContent("Частота генерации");
        int maximum = supportedFgRate();
        for (int fps : new int[]{60, 90, 120, 144}) {
            if (fps <= maximum) menuRow(content, fps + " FPS", lastTargetFps == fps ? "✓" : "",
                    () -> changeTarget(fps));
        }
        showPanel(content);
    }

    private String engineLabel() {
        return engineLabel(engineMode);
    }

    private String engineLabel(int engine) {
        if (engine == ENGINE_FLYHIGH) return "FlyHIGH (высокий)";
        return engine == ENGINE_RT ? "RT-v7s (средний)" : "Авто (низкий)";
    }

    private void showEnginePanel() {
        LinearLayout content = panelContent("Движок генерации");
        addEngineOption(content, ENGINE_AUTO, engineLabel(ENGINE_AUTO));
        addEngineOption(content, ENGINE_RT, engineLabel(ENGINE_RT));
        addEngineOption(content, ENGINE_FLYHIGH, engineLabel(ENGINE_FLYHIGH));
        menuSetting(content, "Плавность аниме в FlyHigh", () -> animeSmoothing ? "Вкл." : "Выкл.", () -> {
            animeSmoothing = !animeSmoothing;
            getPreferences(MODE_PRIVATE).edit().putBoolean("animeSmoothing", animeSmoothing).apply();
            setMode();
        });
        showPanel(content);
    }

    private void addEngineOption(LinearLayout content, int engine, String label) {
        menuRow(content, label, engineMode == engine ? "✓" : "", () -> {
            engineMode = engine;
            getPreferences(MODE_PRIVATE).edit().putInt("engineMode", engineMode).apply();
            setMode();
            showStats(null);
        });
    }

    private Drawable touchBackground(int color, int radius) {
        return new RippleDrawable(ColorStateList.valueOf(0x38a6dcff),
                rounded(color, radius), rounded(Color.WHITE, radius));
    }

    private void updateAddress(String url) {
        if (url != null) currentUrl = url;
        updatePageBottomMargin();
        if (!address.hasFocus()) showAddress();
        updateNavigation();
    }

    private void updatePageBottomMargin() {
        FrameLayout.LayoutParams params = (FrameLayout.LayoutParams) pages.getLayoutParams();
        // YouTube has its own fixed tab bar. Keep both rows independently tappable.
        int margin = isYoutubePage() && !keyboardVisible && !theater
                ? dp(63) + navigationInset : 0;
        if (params.bottomMargin != margin) {
            params.bottomMargin = margin;
            pages.setLayoutParams(params);
        }
    }

    private void showAddress() {
        String domain = Uri.parse(currentUrl).getHost();
        setTextIfChanged(address, HOME.equals(currentUrl) ? "" : domain == null ? currentUrl : domain);
    }

    private void updateNavigation() {
        if (backAction == null || web == null) return;
        backAction.setEnabled(web.canGoBack());
        backAction.setAlpha(backAction.isEnabled() ? 1f : 0.35f);
    }

    private void updateTabButton() {
        String label = "Вкладки · " + tabs.size();
        tabsAction.setContentDescription(label);
        tabsAction.setTooltipText(label);
    }

    private void rotateScreen() {
        boolean landscape = getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
        setRequestedOrientation(landscape ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
                : ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
    }

    private void leaveAddress() {
        if (!address.hasFocus()) return;
        getSystemService(InputMethodManager.class).hideSoftInputFromWindow(address.getWindowToken(), 0);
        layout.requestFocus();
    }

    private void openPage(String url) {
        leaveAddress();
        if (HOME.equals(url) && HOME.equals(web.getUrl())) return;
        web.loadUrl(url);
    }

    private void showStatsPanel() {
        leaveAddress();
        LinearLayout content = panelContent("Статистика видео");
        TextView details = new TextView(this);
        details.setTextColor(TEXT);
        details.setTextSize(14);
        details.setPadding(dp(12), dp(6), dp(12), dp(13));
        details.setFontFeatureSettings("tnum");
        details.setText(detailedStats);
        content.addView(details);
        showPanel(content);
        if (browserPanel != null) panelStats = details;
    }

    private void showBrowserMenu() {
        leaveAddress();
        LinearLayout content = panelContent("Браузер");
        LinearLayout actions = new LinearLayout(this);
        addMenuAction(actions, BrowserIcon.HOME, "Главная", this::showHome);
        addMenuAction(actions, BrowserIcon.TABS, "Вкладки", this::showTabsPanel);
        addMenuAction(actions, BrowserIcon.STATS, "Статистика", this::showStatsPanel);
        content.addView(actions, new LinearLayout.LayoutParams(-1, -2));
        addPanelHeading(content, "Страница");
        if (web.canGoForward()) menuRow(content, "Вперёд", "→", () -> web.goForward());
        menuRow(content, "На весь экран", "⛶", this::enterTheater);
        menuSetting(content, "Фоновый звук", () -> backgroundAudio ? "Вкл." : "Выкл.", this::toggleBackgroundAudio);
        if (isYoutubePage()) menuRow(content, "Открыть в приложении YouTube", "↗", this::openInYoutube);
        menuRow(content, "Помощь", "ⓘ", this::showHelp);
        menuRow(content, "Автоповорот экрана", "↻", () ->
                setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED));
        menuRow(content, "Выбрать встроенный плеер", "›", this::chooseEmbeddedPlayer);
        menuRow(content, "YouTube", "↗", () -> openPage("https://m.youtube.com/"));
        menuRow(content, "HDRezka", "↗", () -> openPage("https://hdrezka.fi/"));
        addPanelHeading(content, "Видео и фильтры");
        menuSetting(content, "Чёткость", () -> quality == 0 ? "Баланс" : "Высокая", () -> {
            quality = quality == 0 ? 1 : 0;
            getPreferences(MODE_PRIVATE).edit().putInt("quality", quality).apply();
            setMode();
        });
        menuRow(content, "Движок", engineLabel() + " ›", this::showEnginePanel);
        menuSetting(content, "Анимации интерфейса", () -> browserAnimations ? "Вкл." : "Выкл.", () -> {
            browserAnimations = !browserAnimations;
            getPreferences(MODE_PRIVATE).edit().putBoolean("browserAnimations", browserAnimations).apply();
        });
        menuSetting(content, "Энергосбережение", () -> ecoMode ? "Эко" : "Авто", () -> {
            ecoMode = !ecoMode;
            getPreferences(MODE_PRIVATE).edit().putBoolean("ecoMode", ecoMode).apply();
            refreshPowerPolicy();
        });
        menuSetting(content, "Фильтр рекламы", () -> blockAds ? "Вкл." : "Выкл.", () -> {
            blockAds = !blockAds;
            getPreferences(MODE_PRIVATE).edit().putBoolean("blockAds", blockAds).apply();
            if (blockAds) communityFilters.refresh();
            updateYoutubeFilters();
            setMode();
        });
        menuSetting(content, "Пропуск спонсоров", () -> skipSponsors ? "Вкл." : "Выкл.", () -> {
            if (skipSponsors) setSponsorOption(false);
            else {
                dismissPanel();
                new android.app.AlertDialog.Builder(this)
                        .setTitle("Пропуск вставок")
                        .setMessage("SponsorBlock находит спонсорские вставки YouTube по отметкам зрителей. Для поиска сервис получает короткую часть хеша идентификатора ролика.")
                        .setNegativeButton("Отмена", null)
                        .setPositiveButton("Включить", (dialog, which) -> setSponsorOption(true))
                        .show();
            }
        });
        showPanel(content);
    }

    private boolean isYoutubePage() {
        String host = Uri.parse(currentUrl).getHost();
        return host != null && (host.equalsIgnoreCase("youtube.com")
                || host.toLowerCase(java.util.Locale.ROOT).endsWith(".youtube.com"));
    }

    private void openInYoutube() {
        if (!isYoutubePage()) return;
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(currentUrl)).setPackage("com.google.android.youtube");
        try {
            startActivity(intent);
            pauseWebPlayback();
            stopAudioSession();
        } catch (android.content.ActivityNotFoundException ignored) {
            android.widget.Toast.makeText(this, "Приложение YouTube не установлено", android.widget.Toast.LENGTH_SHORT).show();
        }
    }

    private void showHelp() {
        LinearLayout content = panelContent("Помощь");
        addPanelHeading(content, "Как включить генерацию");
        addHelpText(content, "Кнопка FG включает и выключает генерацию. Частота выбирается рядом. Удержи FG, чтобы открыть выбор движка. Кнопка с графиком показывает FPS, частоту экрана и данные GPU.");
        addPanelHeading(content, "Совместимость");
        String chip = android.os.Build.VERSION.SDK_INT >= 31 ? android.os.Build.SOC_MODEL : "";
        String device = chip.isEmpty() || "unknown".equals(chip) ? "" : "Чип этого устройства: " + chip + ". ";
        addHelpText(content, device + "«Авто» использует WebGL2, RT-v7s работает через WebGPU или WebGL2, FlyHigh использует WebGPU и WebAssembly. Фактический движок и причина переключения видны в статистике.");
        addPanelHeading(content, "Нагрузка и батарея");
        addHelpText(content, "GPU строит промежуточные кадры, видеодекодер обрабатывает исходное видео, а CPU обслуживает страницу и плеер. Для меньшего расхода заряда выбери «Эко» и «Баланс». GPU % доступен на устройствах, где прошивка открывает счётчик.");
        addPanelHeading(content, "Фоновый звук");
        addHelpText(content, "Включи «Фоновый звук», запусти видео или музыку и сверни приложение. FG остановится. Если сайт продолжает воспроизведение, звук управляется из уведомления. На YouTube продолжение зависит от веб-плеера.");
        showPanel(content);
    }

    private void addHelpText(LinearLayout content, String text) {
        TextView paragraph = new TextView(this);
        paragraph.setText(text);
        paragraph.setTextSize(14);
        paragraph.setTextColor(TEXT);
        paragraph.setPadding(dp(12), 0, dp(12), dp(10));
        content.addView(paragraph);
    }

    private void showTabsPanel() {
        leaveAddress();
        LinearLayout content = panelContent("Вкладки · " + tabs.size());
        Button create = new Button(this);
        create.setText("＋  Новая вкладка");
        create.setAllCaps(false);
        create.setTextColor(GLASS_ACCENT);
        create.setBackground(touchBackground(0x284dbaab, 16));
        create.setOnClickListener(view -> newTab(HOME));
        LinearLayout.LayoutParams createParams = new LinearLayout.LayoutParams(-1, dp(46));
        createParams.setMargins(dp(6), dp(2), dp(6), dp(8));
        content.addView(create, createParams);
        for (BrowserTab tab : tabs) {
            LinearLayout row = new LinearLayout(this);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(dp(10), dp(3), dp(2), dp(3));
            boolean current = tab == activeTab;
            boolean home = HOME.equals(tab.url);
            String domain = home ? "Framegen" : Uri.parse(tab.url).getHost();
            String title = tab.view == null ? "" : oneLine(tab.view.getTitle() == null ? "" : tab.view.getTitle(), 64);
            if (home) title = tab.localVideo ? "Локальное видео" : "Главная";
            if (title.isEmpty()) title = domain == null ? tab.url : domain;
            row.setBackground(touchBackground(current ? 0x5961b9bd : 0x207eabcf, 16));
            row.setContentDescription(current ? title + " · активная" : title);
            row.setFocusable(true);
            row.setOnClickListener(view -> selectTab(tab));
            FrameLayout badge = new FrameLayout(this);
            badge.setBackground(rounded(current ? 0x456ccdc8 : 0x405b7fa2, 11));
            android.graphics.Bitmap favicon = tab.view == null ? null : tab.view.getFavicon();
            if (favicon != null && !home) {
                ImageView icon = new ImageView(this);
                icon.setImageBitmap(favicon);
                icon.setScaleType(ImageView.ScaleType.FIT_CENTER);
                badge.addView(icon, new FrameLayout.LayoutParams(dp(20), dp(20), Gravity.CENTER));
            } else {
                TextView icon = new TextView(this);
                icon.setText(home ? "⌂" : title.substring(0, 1).toUpperCase(java.util.Locale.ROOT));
                icon.setTextColor(GLASS_ACCENT);
                badge.addView(icon, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));
            }
            row.addView(badge, new LinearLayout.LayoutParams(dp(35), dp(35)));
            LinearLayout meta = new LinearLayout(this);
            meta.setOrientation(LinearLayout.VERTICAL);
            meta.setPadding(dp(10), 0, dp(4), 0);
            TextView name = new TextView(this);
            name.setText(title);
            name.setTextColor(TEXT);
            name.setTextSize(14);
            name.setSingleLine(true);
            name.setEllipsize(TextUtils.TruncateAt.END);
            TextView subtitle = new TextView(this);
            subtitle.setText((domain == null ? "" : domain) + (current ? "  ·  Активная" : ""));
            subtitle.setTextColor(current ? GLASS_ACCENT : MUTED);
            subtitle.setTextSize(11);
            subtitle.setSingleLine(true);
            subtitle.setEllipsize(TextUtils.TruncateAt.END);
            meta.addView(name);
            meta.addView(subtitle);
            row.addView(meta, new LinearLayout.LayoutParams(0, -2, 1));
            Button close = new Button(this);
            close.setText("×");
            close.setTextSize(19);
            close.setTextColor(MUTED);
            close.setContentDescription("Закрыть вкладку " + title);
            close.setPadding(0, 0, 0, 0);
            close.setBackground(touchBackground(Color.TRANSPARENT, 12));
            close.setOnClickListener(view -> closeTab(tab));
            row.addView(close, new LinearLayout.LayoutParams(dp(44), dp(44)));
            LinearLayout.LayoutParams item = new LinearLayout.LayoutParams(-1, dp(58));
            item.setMargins(dp(6), 0, dp(6), dp(5));
            content.addView(row, item);
        }
        showPanel(content);
    }

    private void addMenuAction(LinearLayout content, BrowserIcon icon, String title, Runnable action) {
        LinearLayout tile = new LinearLayout(this);
        tile.setOrientation(LinearLayout.VERTICAL);
        tile.setGravity(Gravity.CENTER);
        tile.setBackground(touchBackground(0x375a8ba7, 15));
        addIcon(tile, icon, title, () -> { dismissPanel(); action.run(); });
        TextView caption = new TextView(this);
        caption.setText(title);
        caption.setTextSize(11);
        caption.setTextColor(TEXT);
        tile.addView(caption);
        tile.setPadding(0, 0, 0, dp(8));
        tile.setOnClickListener(view -> { dismissPanel(); action.run(); });
        LinearLayout.LayoutParams slot = new LinearLayout.LayoutParams(0, -2, 1);
        slot.setMargins(dp(4), dp(3), dp(4), dp(5));
        content.addView(tile, slot);
    }

    private LinearLayout panelContent(String title) {
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(6), dp(3), dp(6), dp(6));
        addPanelHeading(content, title);
        return content;
    }

    private void addPanelHeading(LinearLayout content, String title) {
        TextView heading = new TextView(this);
        heading.setText(title);
        heading.setTextColor(MUTED);
        heading.setTextSize(12);
        heading.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        heading.setPadding(dp(12), dp(11), dp(12), dp(7));
        heading.setAccessibilityHeading(true);
        content.addView(heading);
    }

    private void menuRow(LinearLayout content, String label, String value, Runnable action) {
        menuSetting(content, label, () -> value, () -> {
            dismissPanel();
            action.run();
        });
    }

    private void menuSetting(LinearLayout content, String label, java.util.function.Supplier<String> value, Runnable action) {
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(dp(44));
        row.setPadding(dp(12), 0, dp(12), 0);
        row.setBackground(touchBackground(Color.TRANSPARENT, 12));
        TextView name = new TextView(this);
        name.setText(label);
        name.setTextSize(14);
        name.setTextColor(TEXT);
        row.addView(name, new LinearLayout.LayoutParams(0, -2, 1));
        TextView state = new TextView(this);
        state.setText(value.get());
        state.setTextColor(ACCENT);
        state.setTextSize(13);
        state.setPadding(dp(12), 0, 0, 0);
        row.addView(state);
        row.setFocusable(true);
        row.setOnClickListener(view -> {
            action.run();
            setTextIfChanged(state, value.get());
        });
        content.addView(row, new LinearLayout.LayoutParams(-1, -2));
    }

    private void showPanel(LinearLayout content) {
        dismissPanel();
        int width = Math.min(dp(356), root.getWidth() - root.getPaddingLeft() - root.getPaddingRight() - dp(16));
        int bottom = root.getPaddingBottom() + navigationInset + navigation.getHeight() + dp(14);
        int available = root.getHeight() - root.getPaddingTop() - bottom - dp(10);
        if (width <= 0 || available <= 0) return;
        content.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
        ScrollView scroll = new ScrollView(this);
        scroll.addView(content);
        PopupWindow popup = new PopupWindow(scroll, width, Math.min(available, content.getMeasuredHeight()), true);
        GradientDrawable glass = new GradientDrawable(GradientDrawable.Orientation.TL_BR,
                new int[]{0xf2405463, 0xf0223040, 0xf51c2937});
        glass.setCornerRadius(dp(24));
        glass.setStroke(dp(1), 0x62d9f2fd);
        popup.setBackgroundDrawable(glass);
        popup.setAnimationStyle(0);
        popup.setElevation(dp(12));
        popup.setOutsideTouchable(true);
        popup.setOnDismissListener(() -> {
            if (browserPanel != popup) return;
            browserPanel = null;
            panelStats = null;
        });
        browserPanel = popup;
        int edge = root.getLayoutDirection() == View.LAYOUT_DIRECTION_RTL
                ? root.getPaddingLeft() : root.getPaddingRight();
        popup.showAtLocation(root, Gravity.BOTTOM | Gravity.END, edge + dp(8), bottom);
        if (browserAnimations && ValueAnimator.areAnimatorsEnabled()) {
            scroll.setAlpha(0f);
            scroll.setTranslationY(dp(9));
            scroll.animate().alpha(1).translationY(0).setDuration(190).start();
        }
    }

    private void dismissPanel() {
        PopupWindow popup = browserPanel;
        browserPanel = null;
        panelStats = null;
        if (popup != null) popup.dismiss();
    }

    private void openAddress() {
        String value = address.getText().toString().trim();
        if (value.isEmpty()) return;
        if (!value.contains("://")) {
            Uri possible = Uri.parse("https://" + value);
            String host = possible.getHost();
            if (value.codePoints().anyMatch(Character::isWhitespace)
                    || host == null || (!host.contains(".") && !host.equals("localhost") && !host.startsWith("["))) {
                openPage(GOOGLE + "search?q=" + Uri.encode(value));
                return;
            }
            value = possible.toString();
        }
        Uri uri = Uri.parse(value);
        if (!isHttps(uri)) {
            android.widget.Toast.makeText(this, "Введи HTTPS-адрес сайта.", android.widget.Toast.LENGTH_SHORT).show();
            return;
        }
        openPage(uri.toString());
    }

    private static boolean isHttps(Uri uri) {
        return "https".equalsIgnoreCase(uri.getScheme()) && uri.getHost() != null
                && !uri.getHost().isEmpty() && uri.getUserInfo() == null;
    }

    private static boolean isAdRequest(String host, String path) {
        for (String domain : AD_HOSTS) {
            if (host.equals(domain) || host.endsWith("." + domain)) return true;
        }
        return (host.equals("youtube.com") || host.endsWith(".youtube.com"))
                && path != null && (path.startsWith("/pagead/") || path.startsWith("/api/stats/ads")
                || path.equals("/get_midroll_info"));
    }

    private void updateRefreshRate() {
        int refreshTarget = observing && videoPlaying ? effectiveFps : 0;
        if (requestedRefresh == refreshTarget) return;
        requestedRefresh = refreshTarget;
        Display display = getWindowManager().getDefaultDisplay();
        Display.Mode current = display.getMode();
        Display.Mode preferred = current;
        for (Display.Mode mode : display.getSupportedModes()) {
            if (mode.getPhysicalWidth() == current.getPhysicalWidth()
                    && mode.getPhysicalHeight() == current.getPhysicalHeight()
                    && Math.abs(mode.getRefreshRate() - refreshTarget)
                    < Math.abs(preferred.getRefreshRate() - refreshTarget)) preferred = mode;
        }
        WindowManager.LayoutParams attributes = getWindow().getAttributes();
        attributes.preferredDisplayModeId = refreshTarget == 0 ? originalDisplayMode : preferred.getModeId();
        if (android.os.Build.VERSION.SDK_INT >= 34) attributes.preferredRefreshRate = refreshTarget;
        getWindow().setAttributes(attributes);
        if (android.os.Build.VERSION.SDK_INT >= 35) {
            float rate = refreshTarget == 0 ? View.REQUESTED_FRAME_RATE_CATEGORY_DEFAULT
                    : Math.min(refreshTarget, preferred.getRefreshRate());
            root.setRequestedFrameRate(refreshTarget > 60 ? View.REQUESTED_FRAME_RATE_CATEGORY_HIGH : rate);
            web.setRequestedFrameRate(rate);
            if (fullscreen != null) fullscreen.setRequestedFrameRate(rate);
        }
    }

    private void setMode() {
        if (!observing || activeTab == null || !activeTab.pageReady) return;
        modeRevision++;
        web.evaluateJavascript("window.framegenPlayers?.configure(" + effectiveFps + ","
                + (engineMode == ENGINE_AUTO || powerTier == 2) + "," + blockAds + "," + quality + "," + powerTier
                + "," + (engineMode == ENGINE_FLYHIGH) + "," + animeSmoothing + "," + portableGpu + ")", null);
    }

    private void refreshPowerPolicy() {
        int heat = thermalStatus;
        int nextTier = ecoMode || powerManager.isPowerSaveMode() || heat >= PowerManager.THERMAL_STATUS_MODERATE
                ? 2 : heat >= PowerManager.THERMAL_STATUS_LIGHT ? 1 : 0;
        int nextFps = heat >= PowerManager.THERMAL_STATUS_SEVERE ? 0
                : Math.min(Math.min(targetFps, supportedFgRate()), nextTier == 2 ? 60 : nextTier == 1 ? 120 : 144);
        if (effectiveFps == nextFps && powerTier == nextTier) return;
        effectiveFps = nextFps;
        powerTier = nextTier;
        updateRefreshRate();
        setMode();
        showStats(null);
    }

    private int supportedFgRate() {
        Display display = getWindowManager().getDefaultDisplay();
        Display.Mode current = display.getMode();
        float peak = current.getRefreshRate();
        for (Display.Mode mode : display.getSupportedModes()) {
            if (mode.getPhysicalWidth() == current.getPhysicalWidth()
                    && mode.getPhysicalHeight() == current.getPhysicalHeight()) {
                peak = Math.max(peak, mode.getRefreshRate());
            }
        }
        if (peak >= 143) return 144;
        if (peak >= 119) return 120;
        if (peak >= 89) return 90;
        return 60;
    }

    private void changeTarget(int target) {
        targetFps = target;
        if (target > 0 && target != lastTargetFps) {
            lastTargetFps = target;
            getPreferences(MODE_PRIVATE).edit().putInt("lastTargetFps", target).apply();
        }
        styleFpsButton();
        updateFullscreenToggle();
        refreshPowerPolicy();
        showStats(null);
    }

    private void updateFullscreenToggle() {
        if (fullscreenToggle == null) return;
        boolean enabled = targetFps != 0;
        fullscreenToggle.setTextColor(enabled ? ACCENT : MUTED);
        fullscreenToggle.setBackground(touchBackground(enabled ? 0xe0223b51 : 0xb01b1b1b, 8));
        fullscreenToggle.setContentDescription(enabled ? "Выключить генерацию кадров" : "Включить генерацию кадров");
    }

    private String youtubeFilterSource() {
        return youtubeFilter.replace("__FILTER_ENABLED__", Boolean.toString(blockAds))
                + "\nwindow.framegenYoutubeFilter?.setEnabled(" + blockAds + ");"
                + "window.framegenYoutubeFilter?.setSponsorsEnabled(" + skipSponsors + ");";
    }

    private void registerYoutubeFilter(BrowserTab tab) {
        try {
            if (tab.filterScript != null) tab.filterScript.remove();
            tab.filterScript = null;
            if ((blockAds || skipSponsors) && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                tab.filterScript = WebViewCompat.addDocumentStartJavaScript(
                        tab.view, youtubeFilterSource(), YOUTUBE_ORIGINS);
            }
        } catch (RuntimeException | LinkageError unavailable) {
            tab.filterScript = null;
        }
    }

    private void applyYoutubeFilter(WebView view) {
        view.evaluateJavascript("if (/(^|\\.)youtube(?:-nocookie)?\\.com$/i.test(location.hostname)) {"
                + youtubeFilterSource() + "}", null);
    }

    private void updateYoutubeFilters() {
        for (BrowserTab tab : tabs) {
            if (tab.view == null) continue;
            registerYoutubeFilter(tab);
            applyYoutubeFilter(tab.view);
        }
    }

    private void registerSponsorLookup(BrowserTab tab) {
        try {
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
            WebViewCompat.addWebMessageListener(tab.view, "framegenSponsorLookup", YOUTUBE_ORIGINS,
                    (view, message, origin, mainFrame, reply) -> {
                        if (!skipSponsors || activeTab != tab || !observing
                                || message.getType() != WebMessageCompat.TYPE_STRING) return;
                        String prefix = message.getData();
                        if (prefix == null || !prefix.matches("[a-f0-9]{4}")) return;
                        long now = SystemClock.elapsedRealtime();
                        if (sponsorRequestPending || now < nextSponsorRequest) {
                            try { reply.postMessage(prefix + "\nnull"); }
                            catch (RuntimeException ignored) {}
                            return;
                        }
                        sponsorRequestPending = true;
                        nextSponsorRequest = now + 750;
                        int page = tab.documentId;
                        sponsorWorker.execute(() -> {
                            byte[] data = loadSponsorSegments(prefix);
                            mainHandler.post(() -> {
                                sponsorRequestPending = false;
                                if (!skipSponsors || tab.closed || tab.documentId != page) return;
                                String payload = data == null ? "null" : new String(data, StandardCharsets.UTF_8);
                                try { reply.postMessage(prefix + "\n" + payload); }
                                catch (RuntimeException ignored) {}
                            });
                        });
                    });
        } catch (RuntimeException | LinkageError unavailable) {
            // Older WebView releases use the same-origin interception route.
        }
    }

    private void setSponsorOption(boolean enabled) {
        skipSponsors = enabled;
        getPreferences(MODE_PRIVATE).edit().putBoolean("skipSponsors", enabled).apply();
        updateYoutubeFilters();
    }

    private void chooseEmbeddedPlayer() {
        BrowserTab tab = activeTab;
        int page = tab.documentId;
        web.evaluateJavascript("window.framegenPlayers?.links() ?? []", result -> {
            if (tab != activeTab || page != tab.documentId || isFinishing() || result == null || result.length() > 40000) return;
            List<String> labels = new java.util.ArrayList<>();
            List<String> addresses = new java.util.ArrayList<>();
            try {
                org.json.JSONArray items = new org.json.JSONArray(result);
                for (int index = 0; index < Math.min(items.length(), 16); index++) {
                    org.json.JSONObject item = items.getJSONObject(index);
                    Uri uri = Uri.parse(item.getString("url"));
                    if (!isHttps(uri) || uri.getUserInfo() != null) continue;
                    String title = oneLine(item.optString("title"), 56);
                    labels.add((labels.size() + 1) + ". " + uri.getHost()
                            + (title.isEmpty() ? "" : " · " + title));
                    addresses.add(uri.toString());
                }
            } catch (org.json.JSONException ignored) {}
            if (addresses.isEmpty()) {
                android.widget.Toast.makeText(this, "Встроенные плееры не найдены. Сначала запусти видео.",
                        android.widget.Toast.LENGTH_SHORT).show();
                return;
            }
            new android.app.AlertDialog.Builder(this)
                    .setTitle("Открыть встроенный плеер")
                    .setItems(labels.toArray(new String[0]), (dialog, which) -> {
                        if (tab == activeTab && page == tab.documentId) web.loadUrl(addresses.get(which));
                    })
                    .setNegativeButton(android.R.string.cancel, null)
                    .show();
        });
    }

    private void enterTheater() {
        BrowserTab tab = activeTab;
        if (theater || fullscreen != null || !tab.pageReady) return;
        int page = tab.documentId;
        web.evaluateJavascript("window.framegenPlayers?.setTheater(true)", result -> {
            if (tab != activeTab || tab.documentId != page || isFinishing() || fullscreen != null) return;
            if (!"true".equals(result)) {
                android.widget.Toast.makeText(this, "Запусти видео или открой его через «Плееры»",
                        android.widget.Toast.LENGTH_SHORT).show();
                return;
            }
            theater = true;
            updatePageBottomMargin();
            toolbar.setVisibility(View.GONE);
            navigation.setVisibility(View.GONE);
            showFullscreenControls();
        });
    }

    private void showFullscreenControls() {
        dismissPanel();
        leaveAddress();
        if (fullscreenBar != null) return;
        fullscreenBar = new FrameLayout(this);
        FrameLayout.LayoutParams bar = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.START);
        bar.setMargins(dp(8), dp(8), dp(8), 0);
        root.addView(fullscreenBar, bar);
        ImageButton rotate = new ImageButton(this);
        rotate.setImageDrawable(BrowserIcon.ROTATE.drawable(TEXT));
        rotate.setScaleType(android.widget.ImageView.ScaleType.FIT_CENTER);
        rotate.setPadding(dp(10), dp(10), dp(10), dp(10));
        rotate.setBackground(touchBackground(0xb01b1b1b, 8));
        rotate.setContentDescription("Повернуть экран");
        rotate.setOnClickListener(view -> rotateScreen());
        FrameLayout.LayoutParams rotateParams = new FrameLayout.LayoutParams(dp(36), dp(36), Gravity.TOP | Gravity.END);
        rotateParams.setMarginEnd(dp(8));
        rotateParams.topMargin = dp(8);
        root.addView(rotate, rotateParams);
        fullscreenRotate = rotate;
        setFullscreenAppearance(true);
        showImmersiveBars(false);
        requestedRefresh = -1;
        updateRefreshRate();
        TextView exit = createHud();
        exit.setBackground(rounded(0xb01b1b1b, 8));
        exit.setText("‹");
        exit.setTextSize(20);
        exit.setContentDescription("Выйти из полноэкранного режима");
        exit.setGravity(Gravity.CENTER);
        exit.setOnClickListener(view -> closeFullscreen());
        fullscreenBar.addView(exit, new FrameLayout.LayoutParams(dp(32), dp(32), Gravity.START));
        fullscreenToggle = addFullscreenChip(36, 36);
        fullscreenToggle.setText("FG");
        updateFullscreenToggle();
        fullscreenToggle.setOnClickListener(view -> changeTarget(targetFps == 0 ? lastTargetFps : 0));
        fullscreenGpu = addFullscreenChip(76, 78);
        fullscreenGpu.setTextColor(ACCENT);
        fullscreenGpu.setText(compactGpu);
        fullscreenGpu.setOnClickListener(view -> toggleFullscreenDetails());
        fullscreenHud = addFullscreenChip(158, 67);
        expandedFullscreenHud = false;
        fullscreenHud.setOnClickListener(view -> toggleFullscreenDetails());
        fullscreenHud.setText(compactStats);
        fullscreenDetails = createHud();
        fullscreenDetails.setTextSize(12);
        fullscreenDetails.setBackground(rounded(0xe01b1b1b, 8));
        fullscreenDetails.setMaxWidth(Math.max(dp(120), root.getWidth() - dp(16)));
        fullscreenDetails.setVisibility(View.GONE);
        fullscreenDetails.setOnClickListener(view -> toggleFullscreenDetails());
        FrameLayout.LayoutParams detailParams = new FrameLayout.LayoutParams(-2, -2, Gravity.START);
        detailParams.topMargin = dp(36);
        fullscreenBar.addView(fullscreenDetails, detailParams);
    }

    private TextView addFullscreenChip(int offset, int width) {
        TextView chip = createHud();
        chip.setPadding(dp(3), 0, dp(3), 0);
        chip.setTextSize(12);
        chip.setGravity(Gravity.CENTER);
        chip.setSingleLine(true);
        chip.setBackground(touchBackground(0xb01b1b1b, 8));
        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(dp(width), dp(32), Gravity.START);
        params.setMarginStart(dp(offset));
        fullscreenBar.addView(chip, params);
        return chip;
    }

    private void toggleFullscreenDetails() {
        expandedFullscreenHud = !expandedFullscreenHud;
        fullscreenDetails.setText(detailedStats);
        fullscreenDetails.setVisibility(expandedFullscreenHud ? View.VISIBLE : View.GONE);
    }

    private void showImmersiveBars(boolean show) {
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController controller = root.getWindowInsetsController();
            if (controller != null) {
                controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                if (show) controller.show(WindowInsets.Type.systemBars());
                else controller.hide(WindowInsets.Type.systemBars());
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(!show
                    ? View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY : 0);
        }
    }

    private void setFullscreenAppearance(boolean enabled) {
        int color = enabled ? Color.BLACK : BACKGROUND;
        root.setBackgroundColor(color);
        layout.setBackgroundColor(color);
        web.setBackgroundColor(color);
        getWindow().getDecorView().setBackgroundColor(color);
        getWindow().setStatusBarColor(color);
        getWindow().setNavigationBarColor(enabled ? color : Color.TRANSPARENT);
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            WindowManager.LayoutParams params = getWindow().getAttributes();
            params.layoutInDisplayCutoutMode = enabled
                    ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS : originalCutoutMode;
            getWindow().setAttributes(params);
            if (enabled) root.setPadding(0, 0, 0, 0);
            root.requestApplyInsets();
        }
    }

    private WebResourceResponse asset(String mime, String path) {
        try {
            return new WebResourceResponse(mime, null, 200, "OK",
                    Collections.singletonMap("Cache-Control", "no-store"), getAssets().open(path));
        } catch (IOException error) {
            return empty(404, "Not Found");
        }
    }

    private static WebResourceResponse empty(int code, String reason) {
        return new WebResourceResponse("text/plain", "UTF-8", code, reason,
                Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private static byte[] loadSponsorSegments(String prefix) {
        try {
            HttpURLConnection connection = (HttpURLConnection) new URL(
                    "https://sponsor.ajay.app/api/skipSegments/" + prefix + "?category=sponsor").openConnection();
            connection.setConnectTimeout(2500);
            connection.setReadTimeout(2500);
            connection.setInstanceFollowRedirects(false);
            try {
                int status = connection.getResponseCode();
                if (status == 404) return new byte[] {'[', ']'};
                if (status != 200) return null;
                try (InputStream input = connection.getInputStream();
                        ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
                    byte[] buffer = new byte[4096];
                    for (int count; (count = input.read(buffer)) != -1;) {
                        if (bytes.size() + count > 512 * 1024) return null;
                        bytes.write(buffer, 0, count);
                    }
                    return bytes.toByteArray();
                }
            } finally {
                connection.disconnect();
            }
        } catch (IOException ignored) {
            return null;
        }
    }

    private final class BrowserClient extends WebViewClient {
        private final BrowserTab tab;

        BrowserClient(BrowserTab tab) {
            this.tab = tab;
        }

        @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
            if (tab.closed) return;
            tab.url = url;
            tab.localVideo = false;
            if (HOME.equals(url)) tab.lastVisitUrl = null;
            tab.documentId++;
            tab.readingStats = tab.pageReady = false;
            if (tab.filterScript == null && (blockAds || skipSponsors)) applyYoutubeFilter(view);
            if (tab != activeTab) return;
            stopAudioSession();
            if (!observing) view.onPause();
            if (theater) closeFullscreen();
            updateAddress(url);
            videoPlaying = false;
            updateRefreshRate();
            showStats(null);
        }

        @Override public void onPageCommitVisible(WebView view, String url) {
            if (!tab.closed && tab.filterScript == null && (blockAds || skipSponsors)) applyYoutubeFilter(view);
        }

        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return !isHttps(request.getUrl());
        }

        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (!isHttps(uri)) return null;
            String host = uri.getHost().toLowerCase(java.util.Locale.ROOT);
            String path = uri.getPath();
            if (blockAds && !request.isForMainFrame()
                    && (isAdRequest(host, path) || communityFilters.blocks(host))) {
                return empty(204, "No Content");
            }
            if (!"GET".equals(request.getMethod())) return null;
            if (path != null && path.startsWith(MODEL_PREFIX + "sponsors/")
                    && (host.equals("youtube.com") || host.endsWith(".youtube.com")
                            || host.equals("youtube-nocookie.com") || host.endsWith(".youtube-nocookie.com"))) {
                String prefix = path.substring((MODEL_PREFIX + "sponsors/").length());
                if (!skipSponsors || request.isForMainFrame() || !prefix.matches("[0-9a-f]{4}")) {
                    return empty(404, "Not Found");
                }
                byte[] segments = loadSponsorSegments(prefix);
                return segments == null ? empty(502, "Bad Gateway")
                        : new WebResourceResponse("application/json", "UTF-8", new ByteArrayInputStream(segments));
            }
            if ((MODEL_PREFIX + "weights.bin").equals(path)) {
                return asset("application/octet-stream", "framegen/rt_v7s.bin");
            }
            if ((MODEL_PREFIX + "weights.json").equals(path)) {
                return asset("application/json", "framegen/rt_v7s.json");
            }
            if (!request.isForMainFrame() && path != null && path.startsWith(MODEL_PREFIX + "flyhigh/")) {
                switch (path.substring((MODEL_PREFIX + "flyhigh/").length())) {
                    case "flyhigh_web_bg.wasm": return asset("application/wasm", "flyhigh/flyhigh_web_bg.wasm");
                    case "flyhighfg.bin": return asset("application/octet-stream", "flyhigh/flyhighfg.bin");
                    case "graph.json": return asset("application/json", "flyhigh/graph.json");
                    case "flyhighfg.json": return asset("application/json", "flyhigh/flyhighfg.json");
                    default: return empty(404, "Not Found");
                }
            }
            if (ASSET_HOST.equals(host)) {
                if ("/player.html".equals(path)) return asset("text/html", "player.html");
                if ("/player.css".equals(path)) return asset("text/css", "player.css");
                if ("/player.js".equals(path)) return asset("application/javascript", "player.js");
                if ("/home.js".equals(path)) return asset("application/javascript", "home.js");
                return empty(404, "Not Found");
            }
            return null;
        }

        @Override public void onPageFinished(WebView view, String url) {
            if (tab.closed || !url.equals(view.getUrl())) return;
            if (tab == activeTab) {
                recordSiteVisit(tab, url);
                updateHomeVisits(tab);
            }
            if (tab.filterScript == null && (blockAds || skipSponsors)) applyYoutubeFilter(view);
            int page = tab.documentId;
            if (tab == activeTab) updateAddress(url);
            view.evaluateJavascript(runtime, result -> {
                if (!tab.closed && page == tab.documentId && url.equals(view.getUrl())) {
                    tab.pageReady = true;
                    if (activeTab == tab && observing) setMode();
                    else if (activeTab == tab && backgroundAudio) {
                        view.evaluateJavascript("window.framegenPlayers?.enterBackgroundAudio(" + isYoutubePage() + ")", null);
                    } else view.evaluateJavascript("window.framegenPlayers?.suspend()", null);
                }
            });
        }

        @Override public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
            if (tab.closed || url == null) return;
            tab.url = url;
            if (tab == activeTab) {
                updateAddress(url);
                if (tab.pageReady && !isReload) recordSiteVisit(tab, url);
            }
        }
    }

    private final class BrowserChrome extends WebChromeClient {
        private final BrowserTab tab;

        BrowserChrome(BrowserTab tab) {
            this.tab = tab;
        }

        @Override public void onProgressChanged(WebView view, int progress) {
            if (tab.closed) return;
            tab.progress = progress;
            if (tab == activeTab) updateProgress(progress);
        }

        @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result,
                FileChooserParams params) {
            if (tab != activeTab || !HOME.equals(view.getUrl())) {
                result.onReceiveValue(null);
                return true;
            }
            if (fileResult != null) fileResult.onReceiveValue(null);
            fileResult = result;
            boolean wallpaper = Arrays.asList(params.getAcceptTypes()).contains("image/*");
            videoPickerTab = wallpaper ? null : tab;
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType(wallpaper ? "image/*" : "video/*");
            try {
                startActivityForResult(intent, FILE_PICKER);
            } catch (android.content.ActivityNotFoundException error) {
                fileResult = null;
                videoPickerTab = null;
                result.onReceiveValue(null);
            }
            return true;
        }

        @Override public void onShowCustomView(View view, CustomViewCallback callback) {
            if (tab != activeTab || fullscreen != null) {
                callback.onCustomViewHidden();
                return;
            }
            fullscreen = view;
            fullscreenCallback = callback;
            root.addView(view, new FrameLayout.LayoutParams(-1, -1));
            layout.setVisibility(View.GONE);
            if (fullscreenBar != null) fullscreenBar.bringToFront();
            showFullscreenControls();
        }

        @Override public void onHideCustomView() {
            if (tab == activeTab && fullscreen != null) closeFullscreen();
        }
    }

    private void updateProgress(int progress) {
        pageProgress.setProgress(progress);
        pageProgress.setVisibility(progress < 100 ? View.VISIBLE : View.INVISIBLE);
    }

    private void closeFullscreen() {
        if (fullscreen == null && !theater) return;
        root.removeView(fullscreenBar);
        fullscreenBar = null;
        root.removeView(fullscreenRotate);
        fullscreenRotate = null;
        if (targetFps == 0) updateRefreshRate();
        fullscreenHud = null;
        fullscreenGpu = null;
        fullscreenDetails = null;
        fullscreenToggle = null;
        if (fullscreen != null) root.removeView(fullscreen);
        fullscreen = null;
        layout.setVisibility(View.VISIBLE);
        toolbar.setVisibility(View.VISIBLE);
        navigation.setVisibility(View.VISIBLE);
        if (theater) web.evaluateJavascript("window.framegenPlayers?.setTheater(false)", null);
        theater = false;
        updatePageBottomMargin();
        setFullscreenAppearance(false);
        showImmersiveBars(true);
        WebChromeClient.CustomViewCallback callback = fullscreenCallback;
        fullscreenCallback = null;
        if (callback != null) callback.onCustomViewHidden();
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != FILE_PICKER || fileResult == null) return;
        ValueCallback<Uri[]> callback = fileResult;
        fileResult = null;
        Uri file = result == RESULT_OK && data != null ? data.getData() : null;
        if (file != null && videoPickerTab != null && !videoPickerTab.closed
                && HOME.equals(videoPickerTab.url)) videoPickerTab.localVideo = true;
        videoPickerTab = null;
        callback.onReceiveValue(file == null ? null : new Uri[] {file});
    }

    @Override public void onConfigurationChanged(Configuration configuration) {
        super.onConfigurationChanged(configuration);
        requestedRefresh = -1;
        dismissPanel();
        refreshPowerPolicy();
        if (targetFps != 0 || fullscreenBar != null) updateRefreshRate();
    }

    @Override public void onBackPressed() {
        if (fullscreen != null || theater) closeFullscreen();
        else if (browserPanel != null) dismissPanel();
        else if (address.hasFocus()) leaveAddress();
        else if (web.canGoBack()) web.goBack();
        else if (audioSession != 0) moveTaskToBack(true);
        else super.onBackPressed();
    }

    @Override protected void onDestroy() {
        if (fileResult != null) fileResult.onReceiveValue(null);
        stopAudioSession();
        dismissPanel();
        closeFullscreen();
        for (BrowserTab tab : tabs) disposeTab(tab);
        sponsorWorker.shutdownNow();
        gpuLoad.close();
        super.onDestroy();
    }
}
