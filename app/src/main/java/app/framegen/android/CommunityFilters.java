package app.framegen.android;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.Reader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class CommunityFilters {
    private static final String[] LISTS = {
        "https://easylist.to/easylist/easylist.txt",
        "https://easylist.to/easylist/easyprivacy.txt",
        "https://easylist-downloads.adblockplus.org/advblock.txt"
    };
    private static final Pattern DOMAIN = Pattern.compile(
            "(@@)?\\|\\|([a-z0-9-]+(?:\\.[a-z0-9-]+)+)\\^");
    private static final int MAX_CHARS = 8_000_000;
    private volatile Rules rules = new Rules();
    private boolean loading;
    private long lastLoad;

    synchronized void refresh() {
        if (loading || (lastLoad != 0 && System.currentTimeMillis() - lastLoad < 24 * 60 * 60 * 1000L)) return;
        loading = true;
        new Thread(() -> {
            Rules next = new Rules();
            try {
                for (String source : LISTS) {
                    try {
                        load(source, next);
                    } catch (IOException ignored) {
                        // The built-in rules also work offline.
                    }
                }
                if (!next.blocked.isEmpty()) rules = next;
            } finally {
                synchronized (this) {
                    lastLoad = System.currentTimeMillis();
                    loading = false;
                }
            }
        }, "Framegen filter update").start();
    }

    boolean blocks(String host) {
        return rules.blocks(host);
    }

    private static void load(String source, Rules rules) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(source).openConnection();
        connection.setConnectTimeout(6000);
        connection.setReadTimeout(6000);
        connection.setInstanceFollowRedirects(false);
        try {
            if (connection.getResponseCode() != 200) return;
            try (Reader reader = new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8)) {
                rules.read(reader);
            }
        } finally {
            connection.disconnect();
        }
    }

    static final class Rules {
        private final Set<String> blocked = new HashSet<>();
        private final Set<String> allowed = new HashSet<>();

        void read(Reader input) throws IOException {
            BufferedReader reader = new BufferedReader(input);
            int consumed = 0;
            for (String line; (line = reader.readLine()) != null;) {
                consumed += line.length() + 1;
                if (consumed > MAX_CHARS) return;
                if (!line.startsWith("||") && !line.startsWith("@@||")) continue;
                Matcher domain = DOMAIN.matcher(line);
                if (!domain.matches()) continue;
                (domain.group(1) == null ? blocked : allowed).add(domain.group(2));
            }
        }

        boolean blocks(String host) {
            boolean match = false;
            for (String suffix = host; suffix.indexOf('.') != -1; suffix = suffix.substring(suffix.indexOf('.') + 1)) {
                if (allowed.contains(suffix)) return false;
                match |= blocked.contains(suffix);
            }
            return match;
        }
    }
}
