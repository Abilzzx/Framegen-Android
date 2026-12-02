package app.framegen.android;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.IBinder;

import java.lang.ref.WeakReference;

public final class BackgroundAudioService extends Service {
    interface PlaybackControls {
        void pauseBackgroundAudio(int session);
        void resumeBackgroundAudio(int session);
        void stopBackgroundAudio(int session);
    }

    private static final String CHANNEL = "background_audio";
    private static final String START = "app.framegen.android.audio.START";
    private static final String PAUSE = "app.framegen.android.audio.PAUSE";
    private static final String PLAY = "app.framegen.android.audio.PLAY";
    private static final String STOP = "app.framegen.android.audio.STOP";
    private static final int NOTIFICATION_ID = 240;

    // The WebView belongs to the activity. Do not retain it after the activity is destroyed.
    private static WeakReference<PlaybackControls> controls = new WeakReference<>(null);
    private static int lastSession;
    private static int currentSession;
    private static BackgroundAudioService running;
    private MediaSession mediaSession;
    private int sessionId;
    private String title;
    private boolean paused;

    static int start(Context context, PlaybackControls host, String title) {
        int id = ++lastSession;
        currentSession = id;
        controls = new WeakReference<>(host);
        try {
            context.startForegroundService(new Intent(context, BackgroundAudioService.class)
                    .setAction(START).putExtra("session", id).putExtra("title", title));
            return id;
        } catch (RuntimeException unavailable) {
            currentSession = 0;
            controls.clear();
            return 0;
        }
    }

    static void stop(Context context, int id) {
        if (id == 0 || id != currentSession) return;
        currentSession = 0;
        controls.clear();
        context.stopService(new Intent(context, BackgroundAudioService.class));
    }

    static void reportPaused(int id, boolean paused) {
        BackgroundAudioService service = running;
        if (service == null || id != currentSession || id != service.sessionId || service.paused == paused) return;
        service.paused = paused;
        service.getSystemService(NotificationManager.class).notify(NOTIFICATION_ID, service.createNotification());
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            stopSelf(startId);
            return START_NOT_STICKY;
        }
        int requested = intent.getIntExtra("session", 0);
        String action = intent.getAction();
        if (START.equals(action)) {
            sessionId = requested;
            title = intent.getStringExtra("title");
            paused = false;
            running = this;
            startForeground(NOTIFICATION_ID, createNotification(),
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            if (sessionId != currentSession || controls.get() == null) stopSelf(startId);
        } else if (requested != 0 && requested == sessionId && PAUSE.equals(action)) {
            pauseAudio();
        } else if (requested != 0 && requested == sessionId && STOP.equals(action)) {
            stopAudio();
        } else if (requested != 0 && requested == sessionId && PLAY.equals(action)) {
            playAudio();
        } else if (sessionId == 0) {
            stopSelf(startId);
        }
        return START_NOT_STICKY;
    }

    private Notification createNotification() {
        NotificationManager notifications = getSystemService(NotificationManager.class);
        notifications.createNotificationChannel(new NotificationChannel(
                CHANNEL, "Фоновый звук", NotificationManager.IMPORTANCE_LOW));
        if (mediaSession == null) {
            mediaSession = new MediaSession(this, "Framegen");
            mediaSession.setCallback(new MediaSession.Callback() {
                @Override public void onPlay() { playAudio(); }
                @Override public void onPause() { pauseAudio(); }
                @Override public void onStop() { stopAudio(); }
            });
        }
        PendingIntent showApp = PendingIntent.getActivity(this, 0,
                new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        mediaSession.setSessionActivity(showApp);
        mediaSession.setMetadata(new MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, title)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, "Framegen · Фоновый звук").build());
        mediaSession.setPlaybackState(new PlaybackState.Builder()
                .setActions((paused ? PlaybackState.ACTION_PLAY : PlaybackState.ACTION_PAUSE) | PlaybackState.ACTION_STOP)
                .setState(paused ? PlaybackState.STATE_PAUSED : PlaybackState.STATE_PLAYING,
                        PlaybackState.PLAYBACK_POSITION_UNKNOWN, paused ? 0f : 1f).build());
        mediaSession.setActive(true);

        return new Notification.Builder(this, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_media_play)
                .setContentTitle(title).setContentText("Framegen · Фоновый звук")
                .setContentIntent(showApp)
                .setCategory(Notification.CATEGORY_TRANSPORT)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setOnlyAlertOnce(true).setOngoing(true)
                .addAction(new Notification.Action.Builder(
                        paused ? android.R.drawable.ic_media_play : android.R.drawable.ic_media_pause,
                        paused ? "Продолжить" : "Пауза", command(paused ? PLAY : PAUSE, 1)).build())
                .addAction(new Notification.Action.Builder(android.R.drawable.ic_menu_close_clear_cancel, "Остановить", command(STOP, 2)).build())
                .setStyle(new Notification.MediaStyle().setMediaSession(mediaSession.getSessionToken())
                        .setShowActionsInCompactView(0, 1))
                .build();
    }

    private PendingIntent command(String action, int code) {
        Intent intent = new Intent(this, BackgroundAudioService.class)
                .setAction(action).putExtra("session", sessionId);
        return PendingIntent.getService(this, code, intent,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private void pauseAudio() {
        PlaybackControls host = controls.get();
        if (currentSession == sessionId && host != null) host.pauseBackgroundAudio(sessionId);
    }

    private void playAudio() {
        PlaybackControls host = controls.get();
        if (currentSession == sessionId && host != null) host.resumeBackgroundAudio(sessionId);
    }

    private void stopAudio() {
        PlaybackControls host = controls.get();
        if (currentSession == sessionId && host != null) host.stopBackgroundAudio(sessionId);
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public void onDestroy() {
        if (running == this) running = null;
        if (mediaSession != null) mediaSession.release();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}
