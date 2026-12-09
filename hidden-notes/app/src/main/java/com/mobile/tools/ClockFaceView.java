package com.mobile.tools;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.util.AttributeSet;
import android.view.View;

import java.util.Calendar;

/** Живой аналоговый циферблат для маскировки «Часы». */
public class ClockFaceView extends View {

    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Calendar cal = Calendar.getInstance();

    public ClockFaceView(Context context) {
        super(context);
    }

    public ClockFaceView(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    public ClockFaceView(Context context, AttributeSet attrs, int defStyleAttr) {
        super(context, attrs, defStyleAttr);
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        float w = getWidth();
        float h = getHeight();
        float cx = w / 2f;
        float cy = h / 2f;
        float r = Math.min(w, h) / 2f - 6f;
        if (r <= 0f) {
            return;
        }

        cal.setTimeInMillis(System.currentTimeMillis());
        int hour = cal.get(Calendar.HOUR_OF_DAY);
        int minute = cal.get(Calendar.MINUTE);
        int second = cal.get(Calendar.SECOND);

        paint.setStyle(Paint.Style.FILL);
        paint.setColor(0xFFFFFFFF);
        canvas.drawCircle(cx, cy, r, paint);

        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(r * 0.05f);
        paint.setColor(0xFFBDBDBD);
        canvas.drawCircle(cx, cy, r - paint.getStrokeWidth() / 2f, paint);

        for (int i = 0; i < 60; i++) {
            boolean major = (i % 5 == 0);
            double ang = Math.toRadians(i * 6 - 90);
            float r1 = r * (major ? 0.84f : 0.90f);
            float r2 = r * 0.95f;
            paint.setStrokeWidth(major ? r * 0.035f : r * 0.014f);
            paint.setColor(major ? 0xFF424242 : 0xFF9E9E9E);
            canvas.drawLine(
                    cx + r1 * (float) Math.cos(ang), cy + r1 * (float) Math.sin(ang),
                    cx + r2 * (float) Math.cos(ang), cy + r2 * (float) Math.sin(ang),
                    paint);
        }

        drawHand(canvas, cx, cy, (hour % 12) * 30 + minute * 0.5f, r * 0.50f, r * 0.055f, 0xFF212121);
        drawHand(canvas, cx, cy, minute * 6 + second * 0.1f, r * 0.70f, r * 0.038f, 0xFF212121);
        drawHand(canvas, cx, cy, second * 6, r * 0.78f, r * 0.014f, 0xFFE8871E);

        paint.setStyle(Paint.Style.FILL);
        paint.setColor(0xFFE8871E);
        canvas.drawCircle(cx, cy, r * 0.045f, paint);

        postInvalidateDelayed(500);
    }

    private void drawHand(Canvas canvas, float cx, float cy, float deg, float len, float width, int color) {
        double ang = Math.toRadians(deg - 90);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(width);
        paint.setStrokeCap(Paint.Cap.ROUND);
        paint.setColor(color);
        float tx = cx + len * (float) Math.cos(ang);
        float ty = cy + len * (float) Math.sin(ang);
        float bx = cx - len * 0.16f * (float) Math.cos(ang);
        float by = cy - len * 0.16f * (float) Math.sin(ang);
        canvas.drawLine(bx, by, tx, ty, paint);
    }
}
