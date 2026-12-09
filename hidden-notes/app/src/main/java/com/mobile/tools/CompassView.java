package com.mobile.tools;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.util.AttributeSet;
import android.view.View;

/** Стрелка компаса: диск вращается по магнитному азимуту, маркер сверху неподвижен. */
public class CompassView extends View {

    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private float azimuth = 0f;

    public CompassView(Context context) {
        super(context);
    }

    public CompassView(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    public CompassView(Context context, AttributeSet attrs, int defStyleAttr) {
        super(context, attrs, defStyleAttr);
    }

    public void setAzimuth(float az) {
        azimuth = az;
        invalidate();
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        float w = getWidth();
        float h = getHeight();
        float cx = w / 2f;
        float cy = h / 2f;
        float r = Math.min(w, h) / 2f - 8f;
        if (r <= 0f) {
            return;
        }

        paint.setStyle(Paint.Style.FILL);
        paint.setColor(0xFFF5F5F5);
        canvas.drawCircle(cx, cy, r, paint);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(r * 0.05f);
        paint.setColor(0xFFBDBDBD);
        canvas.drawCircle(cx, cy, r - paint.getStrokeWidth() / 2f, paint);

        canvas.save();
        canvas.rotate(-azimuth, cx, cy);

        // Риски
        for (int i = 0; i < 24; i++) {
            boolean cardinal = (i % 6 == 0);
            boolean major = (i % 3 == 0);
            double ang = Math.toRadians(i * 15 - 90);
            float r1 = r * (cardinal ? 0.80f : (major ? 0.86f : 0.90f));
            float r2 = r * 0.95f;
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(cardinal ? r * 0.035f : r * 0.016f);
            paint.setColor(cardinal ? 0xFF424242 : 0xFF9E9E9E);
            canvas.drawLine(
                    cx + r1 * (float) Math.cos(ang), cy + r1 * (float) Math.sin(ang),
                    cx + r2 * (float) Math.cos(ang), cy + r2 * (float) Math.sin(ang),
                    paint);
        }

        // Буквы сторон света (вращаются вместе с диском)
        paint.setStyle(Paint.Style.FILL);
        paint.setTextAlign(Paint.Align.CENTER);
        paint.setTextSize(r * 0.17f);
        drawLetter(canvas, cx, cy, r * 0.70f, 0, "С", 0xFFD32F2F);
        drawLetter(canvas, cx, cy, r * 0.70f, 90, "В", 0xFF424242);
        drawLetter(canvas, cx, cy, r * 0.70f, 180, "Ю", 0xFF424242);
        drawLetter(canvas, cx, cy, r * 0.70f, 270, "З", 0xFF424242);

        // Северная (красная) и южная половины стрелки
        Path north = new Path();
        north.moveTo(cx, cy - r * 0.62f);
        north.lineTo(cx - r * 0.085f, cy);
        north.lineTo(cx + r * 0.085f, cy);
        north.close();
        paint.setColor(0xFFD32F2F);
        canvas.drawPath(north, paint);

        Path south = new Path();
        south.moveTo(cx, cy + r * 0.62f);
        south.lineTo(cx - r * 0.085f, cy);
        south.lineTo(cx + r * 0.085f, cy);
        south.close();
        paint.setColor(0xFFBDBDBD);
        canvas.drawPath(south, paint);

        canvas.restore();

        // Неподвижный маркер «север» сверху
        Path marker = new Path();
        marker.moveTo(cx, cy - r * 0.99f);
        marker.lineTo(cx - r * 0.075f, cy - r * 0.85f);
        marker.lineTo(cx + r * 0.075f, cy - r * 0.85f);
        marker.close();
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(0xFF212121);
        canvas.drawPath(marker, paint);

        // Ось
        paint.setColor(0xFF424242);
        canvas.drawCircle(cx, cy, r * 0.045f, paint);
    }

    private void drawLetter(Canvas canvas, float cx, float cy, float radius, int deg, String text, int color) {
        double ang = Math.toRadians(deg);
        float x = cx + radius * (float) Math.sin(ang);
        float y = cy - radius * (float) Math.cos(ang) + paint.getTextSize() / 3f;
        paint.setColor(color);
        canvas.drawText(text, x, y, paint);
    }
}
