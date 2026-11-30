package app.framegen.android;

import java.io.FileInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class GpuLoad {
    private static final String[] PATHS = {
        "/sys/class/kgsl/kgsl-3d0/gpu_busy_percentage",
        "/sys/class/kgsl/kgsl-3d0/gpubusy",
        "/sys/kernel/ged/hal/gpu_utilization",
        "/sys/devices/platform/mali.0/utilization"
    };

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile int percent = -1;
    private int source = -1;
    private volatile boolean unsupported;
    private long nextSample;

    void request(long now) {
        if (unsupported || now < nextSample) return;
        nextSample = now + 1800;
        worker.execute(this::sample);
    }

    private void sample() {
        if (source >= 0) {
            percent = load(source);
            return;
        }
        for (int i = 0; i < PATHS.length; i++) {
            int value = load(i);
            if (value >= 0) {
                source = i;
                percent = value;
                return;
            }
        }
        // A busy/total counter can legitimately return 0/0 on its first read.
        unsupported = source < 0;
    }

    private int load(int index) {
        try (FileInputStream input = new FileInputStream(PATHS[index])) {
            byte[] buffer = new byte[128];
            int count = input.read(buffer);
            if (count <= 0) return -1;
            String value = new String(buffer, 0, count, StandardCharsets.US_ASCII).trim();
            if (index == 1 && value.matches("0\\s+0")) source = index;
            return parse(value, index);
        } catch (IOException | SecurityException ignored) {
            return -1;
        }
    }

    static int parse(String value, int index) {
        String[] parts = value.trim().replaceFirst("\\s*%$", "").split("\\s+");
        if (parts.length != (index == 1 ? 2 : index == 2 ? 3 : 1)) return -1;
        try {
            long busy = Long.parseLong(parts[0]);
            long total = index == 1 ? Long.parseLong(parts[1]) : 100;
            if (busy < 0 || total <= 0 || busy > total) return -1;
            if (index == 2) {
                for (int i = 1; i < parts.length; i++) {
                    int component = Integer.parseInt(parts[i]);
                    if (component < 0 || component > 100) return -1;
                }
            }
            return (int) Math.round(busy * 100.0 / total);
        } catch (NumberFormatException ignored) {
            return -1;
        }
    }

    int read() {
        return percent;
    }

    void close() {
        worker.shutdownNow();
    }
}
