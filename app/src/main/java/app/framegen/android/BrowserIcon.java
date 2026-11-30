package app.framegen.android;

import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.drawable.Drawable;

enum BrowserIcon {
    BACK, HOME, RELOAD, GO, ROTATE, TABS, STATS, MORE;

    Drawable drawable(int color) {
        return new Drawable() {
            private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            private final Path path = new Path();
            {
                paint.setColor(color);
                paint.setStyle(Paint.Style.STROKE);
                paint.setStrokeWidth(1.8f);
                paint.setStrokeCap(Paint.Cap.ROUND);
                paint.setStrokeJoin(Paint.Join.ROUND);
            }

            @Override public void draw(Canvas canvas) {
                Rect bounds = getBounds();
                float scale = Math.min(bounds.width(), bounds.height()) / 24f;
                int save = canvas.save();
                canvas.translate(bounds.exactCenterX() - 12 * scale, bounds.exactCenterY() - 12 * scale);
                canvas.scale(scale, scale);
                switch (BrowserIcon.this) {
                    case BACK:
                        line(canvas, 13, 6, 7, 12, 13, 18);
                        line(canvas, 7, 12, 20, 12);
                        break;
                    case GO:
                        line(canvas, 11, 6, 17, 12, 11, 18);
                        line(canvas, 4, 12, 17, 12);
                        break;
                    case HOME:
                        line(canvas, 3, 10, 12, 3.5f, 21, 10);
                        line(canvas, 5, 9, 5, 20, 19, 20, 19, 9);
                        line(canvas, 10, 20, 10, 14, 14, 14, 14, 20);
                        break;
                    case RELOAD:
                        canvas.drawArc(5, 5, 19, 19, -38, -292, false, paint);
                        line(canvas, 19, 4, 19, 9, 14, 9);
                        break;
                    case ROTATE:
                        canvas.drawRoundRect(6, 7, 16, 21, 1.7f, 1.7f, paint);
                        canvas.drawArc(10, 3, 21, 14, -90, 80, false, paint);
                        line(canvas, 18, 8, 21, 10, 22, 6);
                        break;
                    case TABS:
                        canvas.drawRoundRect(3.5f, 7, 17, 20.5f, 2, 2, paint);
                        line(canvas, 8, 3.5f, 20.5f, 3.5f, 20.5f, 16);
                        break;
                    case STATS:
                        line(canvas, 3, 19, 21, 19);
                        line(canvas, 6, 15, 6, 11);
                        line(canvas, 12, 15, 12, 5);
                        line(canvas, 18, 15, 18, 8);
                        break;
                    case MORE:
                        paint.setStyle(Paint.Style.FILL);
                        canvas.drawCircle(12, 5, 1.65f, paint);
                        canvas.drawCircle(12, 12, 1.65f, paint);
                        canvas.drawCircle(12, 19, 1.65f, paint);
                        paint.setStyle(Paint.Style.STROKE);
                        break;
                }
                canvas.restoreToCount(save);
            }

            private void line(Canvas canvas, float... points) {
                path.rewind();
                path.moveTo(points[0], points[1]);
                for (int i = 2; i < points.length; i += 2) path.lineTo(points[i], points[i + 1]);
                canvas.drawPath(path, paint);
            }

            @Override public void setAlpha(int alpha) { paint.setAlpha(alpha); invalidateSelf(); }
            @Override public void setColorFilter(ColorFilter filter) { paint.setColorFilter(filter); invalidateSelf(); }
            @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
        };
    }
}
