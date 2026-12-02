package app.framegen.android;

import android.content.Context;
import android.webkit.WebView;

final class PlaybackWebView extends WebView {
    private boolean backgroundPlayback;

    PlaybackWebView(Context context) {
        super(context);
    }

    void setBackgroundPlayback(boolean enabled) {
        if (backgroundPlayback == enabled) return;
        backgroundPlayback = enabled;
        onWindowVisibilityChanged(getWindowVisibility());
    }

    @Override protected void onWindowVisibilityChanged(int visibility) {
        // Keep reporting visibility during the foreground-to-background audio handoff.
        super.onWindowVisibilityChanged(backgroundPlayback ? VISIBLE : visibility);
    }
}
