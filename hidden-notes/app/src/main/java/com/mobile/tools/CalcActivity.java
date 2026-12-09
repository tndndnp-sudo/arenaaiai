package com.mobile.tools;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.TextView;

import java.util.Locale;

/**
 * Калькулятор — главная маскировка и способ открыть хранилище:
 * введите PIN-код и нажмите «=». Обычные вычисления работают как обычно.
 */
public class CalcActivity extends Activity {

    private TextView display;
    private String entry = "0";
    private boolean fresh = true;
    private double acc = 0;
    private char op = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_calc);
        display = (TextView) findViewById(R.id.display);

        int[] ids = {
                R.id.btn0, R.id.btn1, R.id.btn2, R.id.btn3, R.id.btn4,
                R.id.btn5, R.id.btn6, R.id.btn7, R.id.btn8, R.id.btn9,
                R.id.btnDot, R.id.btnC, R.id.btnSign, R.id.btnPct,
                R.id.btnAdd, R.id.btnSub, R.id.btnMul, R.id.btnDiv, R.id.btnEq
        };
        for (int i = 0; i < ids.length; i++) {
            View v = findViewById(ids[i]);
            if (v != null) {
                v.setOnClickListener(click);
            }
        }
    }

    private final View.OnClickListener click = new View.OnClickListener() {
        public void onClick(View v) {
            int id = v.getId();
            if (id == R.id.btn0) digit("0");
            else if (id == R.id.btn1) digit("1");
            else if (id == R.id.btn2) digit("2");
            else if (id == R.id.btn3) digit("3");
            else if (id == R.id.btn4) digit("4");
            else if (id == R.id.btn5) digit("5");
            else if (id == R.id.btn6) digit("6");
            else if (id == R.id.btn7) digit("7");
            else if (id == R.id.btn8) digit("8");
            else if (id == R.id.btn9) digit("9");
            else if (id == R.id.btnDot) dot();
            else if (id == R.id.btnC) clearAll();
            else if (id == R.id.btnSign) sign();
            else if (id == R.id.btnPct) percent();
            else if (id == R.id.btnAdd) setOp('+');
            else if (id == R.id.btnSub) setOp('-');
            else if (id == R.id.btnMul) setOp('*');
            else if (id == R.id.btnDiv) setOp('/');
            else if (id == R.id.btnEq) equalsPressed();
        }
    };

    private void digit(String d) {
        if (fresh) {
            entry = d;
            fresh = false;
        } else {
            String digits = entry.replace("-", "").replace(".", "");
            if (entry.equals("0")) {
                entry = d;
            } else if (digits.length() < 15) {
                entry = entry + d;
            }
        }
        show();
    }

    private void dot() {
        if (fresh) {
            entry = "0.";
            fresh = false;
        } else if (entry.indexOf('.') < 0) {
            entry = entry + ".";
        }
        show();
    }

    private void clearAll() {
        entry = "0";
        fresh = true;
        acc = 0;
        op = 0;
        show();
    }

    private void sign() {
        if (fresh) {
            return;
        }
        if (entry.startsWith("-")) {
            entry = entry.substring(1);
        } else if (!entry.equals("0")) {
            entry = "-" + entry;
        }
        show();
    }

    private void percent() {
        double v = parse(entry) / 100.0;
        entry = fmt(v);
        fresh = false;
        show();
    }

    private void setOp(char o) {
        if (op != 0 && !fresh) {
            acc = apply(acc, op, parse(entry));
            entry = fmt(acc);
        } else if (op == 0) {
            acc = parse(entry);
        }
        op = o;
        fresh = true;
        show();
    }

    private void equalsPressed() {
        boolean maybePin = (op == 0) && !fresh && entry.matches("\\d{4,12}");
        if (op != 0) {
            double r = apply(acc, op, parse(entry));
            acc = r;
            entry = fmt(r);
            op = 0;
            fresh = true;
            show();
        } else {
            fresh = true;
            show();
        }
        if (maybePin) {
            final String pin = entry;
            Session.unlock(CalcActivity.this, pin, false, new Session.Callback() {
                public void onSuccess() {
                    startActivity(new Intent(CalcActivity.this, VaultActivity.class));
                }

                public void onFail() {
                    // Незаметно: просто результат вычисления, никаких подсказок.
                }
            });
        }
    }

    private void show() {
        display.setText(entry);
    }

    private static double parse(String s) {
        try {
            return Double.parseDouble(s);
        } catch (Exception e) {
            return 0;
        }
    }

    private static double apply(double a, char o, double b) {
        switch (o) {
            case '+':
                return a + b;
            case '-':
                return a - b;
            case '*':
                return a * b;
            case '/':
                if (b == 0) {
                    return Double.NaN;
                }
                return a / b;
            default:
                return b;
        }
    }

    private static String fmt(double v) {
        if (Double.isNaN(v)) {
            return "∞";
        }
        if (Double.isInfinite(v)) {
            return v > 0 ? "∞" : "-∞";
        }
        if (v == Math.floor(v) && Math.abs(v) < 1.0E15) {
            return Long.toString((long) v);
        }
        String s = Double.toString(v);
        if (s.indexOf('E') >= 0 || s.indexOf('e') >= 0) {
            return s;
        }
        if (s.length() > 16) {
            s = s.substring(0, 16);
        }
        if (s.indexOf('.') >= 0) {
            while (s.endsWith("0")) {
                s = s.substring(0, s.length() - 1);
            }
            if (s.endsWith(".")) {
                s = s.substring(0, s.length() - 1);
            }
        }
        if (s.equals("-0")) {
            s = "0";
        }
        return s;
    }

    @SuppressWarnings("unused")
    private static String localeHint() {
        return Locale.getDefault().getLanguage();
    }
}
