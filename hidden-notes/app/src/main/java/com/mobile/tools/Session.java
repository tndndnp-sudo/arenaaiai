package com.mobile.tools;

import android.app.Activity;
import android.app.ProgressDialog;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Environment;
import android.util.Base64;
import android.widget.Toast;

import java.io.File;
import java.util.List;

import javax.crypto.SecretKey;

/**
 * Состояние сессии: PIN, ключ шифрования, маскировка, блокировка.
 */
public final class Session {

    public static final String DEFAULT_PIN = "1234";
    private static final String PREFS = "hn_vault";
    private static final String CHECK_VALUE = "HNVault1";

    /** Ключ текущей сессии; null — хранилище заблокировано. */
    public static volatile SecretKey key;

    /** Маскировка: имя класса активности-иконки на рабочем столе. */
    public static final String[][] DISGUISES = {
            {"com.mobile.tools.CalcActivity", "Калькулятор"},
            {"com.mobile.tools.ClockActivity", "Часы"},
            {"com.mobile.tools.CalendarActivity", "Календарь"},
            {"com.mobile.tools.CompassActivity", "Компас"},
            {"com.mobile.tools.FlashlightActivity", "Фонарик"},
            {"com.mobile.tools.WeatherActivity", "Погода"},
    };

    private Session() {
    }

    public interface Callback {
        void onSuccess();

        void onFail();
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static boolean isInitialized(Context c) {
        return prefs(c).getString("salt", null) != null;
    }

    public static boolean isDefaultPin(Context c) {
        return prefs(c).getBoolean("default_pin", false);
    }

    public static void lock() {
        key = null;
    }

    public static byte[] salt(Context c) {
        String s = prefs(c).getString("salt", null);
        if (s == null) {
            return null;
        }
        return Base64.decode(s, Base64.NO_WRAP);
    }

    /** Шифрование текста текущим ключом и солью хранилища. */
    public static String encryptText(Context c, String plain) {
        byte[] s = salt(c);
        if (key == null || s == null) {
            throw new IllegalStateException("хранилище заблокировано");
        }
        return Crypto.encrypt(key, s, plain);
    }

    /** Расшифровка текста текущим ключом; null — неверный ключ или битый файл. */
    public static String decryptText(String blob) {
        if (key == null) {
            return null;
        }
        return Crypto.decrypt(key, blob);
    }

    /** Проверка PIN и установка ключа в фоне. Колбэки — в UI-потоке. */
    public static void unlock(final Activity ctx, final String pin, final boolean showProgress, final Callback cb) {
        final ProgressDialog dlg;
        if (showProgress) {
            dlg = ProgressDialog.show(ctx, null, ctx.getString(R.string.pin_wait), true, false);
        } else {
            dlg = null;
        }
        new Thread(new Runnable() {
            public void run() {
                final boolean ok = tryUnlock(ctx, pin);
                ctx.runOnUiThread(new Runnable() {
                    public void run() {
                        if (dlg != null) {
                            try {
                                dlg.dismiss();
                            } catch (Exception ignored) {
                            }
                        }
                        if (ctx.isFinishing() || ctx.isDestroyed()) {
                            return;
                        }
                        if (ok) {
                            cb.onSuccess();
                        } else {
                            cb.onFail();
                        }
                    }
                });
            }
        }).start();
    }

    private static boolean tryUnlock(Context ctx, String pin) {
        try {
            SharedPreferences p = prefs(ctx);
            String saltS = p.getString("salt", null);
            SecretKey k;
            if (saltS == null) {
                // Первый запуск: принимается только PIN по умолчанию.
                if (!DEFAULT_PIN.equals(pin)) {
                    return false;
                }
                byte[] salt = Crypto.randomBytes(Crypto.SALT_LEN);
                k = Crypto.deriveKey(pin.toCharArray(), salt);
                String check = Crypto.encrypt(k, salt, CHECK_VALUE);
                p.edit()
                        .putString("salt", Base64.encodeToString(salt, Base64.NO_WRAP))
                        .putString("check", check)
                        .putBoolean("default_pin", true)
                        .apply();
            } else {
                byte[] salt = Base64.decode(saltS, Base64.NO_WRAP);
                k = Crypto.deriveKey(pin.toCharArray(), salt);
                String check = p.getString("check", null);
                if (check == null || !CHECK_VALUE.equals(Crypto.decrypt(k, check))) {
                    return false;
                }
            }
            key = k;
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * Смена PIN: проверка старого, новая соль, перешифровка всех заметок.
     * В случае ошибки хранилище остаётся на старом ключе.
     */
    public static void changePin(final Activity ctx, final String oldPin, final String newPin, final Callback cb) {
        final ProgressDialog dlg = ProgressDialog.show(ctx, null, ctx.getString(R.string.pin_wait), true, false);
        new Thread(new Runnable() {
            public void run() {
                boolean ok = false;
                try {
                    SharedPreferences p = prefs(ctx);
                    byte[] oldSalt = Base64.decode(p.getString("salt", ""), Base64.NO_WRAP);
                    SecretKey oldKey = Crypto.deriveKey(oldPin.toCharArray(), oldSalt);
                    String oldCheck = p.getString("check", null);
                    if (oldCheck != null && CHECK_VALUE.equals(Crypto.decrypt(oldKey, oldCheck))) {
                        byte[] newSalt = Crypto.randomBytes(Crypto.SALT_LEN);
                        SecretKey newKey = Crypto.deriveKey(newPin.toCharArray(), newSalt);
                        String newCheck = Crypto.encrypt(newKey, newSalt, CHECK_VALUE);

                        // Сначала шифруем всё в памяти, потом пишем, потом коммитим PIN.
                        List<File> files = NoteStore.rawNotes();
                        String[] blobs = new String[files.size()];
                        String[] plains = new String[files.size()];
                        for (int i = 0; i < files.size(); i++) {
                            String blob = NoteStore.readFile(files.get(i));
                            String plain = Crypto.decrypt(oldKey, blob);
                            if (plain == null) {
                                continue; // чужой или битый файл — не трогаем
                            }
                            plains[i] = plain;
                            blobs[i] = Crypto.encrypt(newKey, newSalt, plain);
                        }
                        for (int i = 0; i < files.size(); i++) {
                            if (blobs[i] != null) {
                                NoteStore.writeFile(files.get(i), blobs[i]);
                            }
                        }
                        p.edit()
                                .putString("salt", Base64.encodeToString(newSalt, Base64.NO_WRAP))
                                .putString("check", newCheck)
                                .putBoolean("default_pin", false)
                                .apply();
                        key = newKey;
                        ok = true;
                    }
                } catch (Exception ignored) {
                }
                final boolean result = ok;
                ctx.runOnUiThread(new Runnable() {
                    public void run() {
                        try {
                            dlg.dismiss();
                        } catch (Exception ignored) {
                        }
                        if (result) {
                            cb.onSuccess();
                        } else {
                            cb.onFail();
                        }
                    }
                });
            }
        }).start();
    }

    public static String currentDisguise(Context c) {
        return prefs(c).getString("disguise", DISGUISES[0][0]);
    }

    /**
     * Включить выбранную маскировку, выключить остальные, закрыть хранилище
     * и открыть приложение «с нуля» уже под новой иконкой.
     */
    public static void applyDisguise(final Activity ctx, String clsName) {
        if (clsName.equals(currentDisguise(ctx))) {
            return;
        }
        PackageManager pm = ctx.getPackageManager();
        pm.setComponentEnabledSetting(
                new ComponentName(ctx, clsName),
                PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                PackageManager.DONT_KILL_APP);
        for (int i = 0; i < DISGUISES.length; i++) {
            String other = DISGUISES[i][0];
            if (!other.equals(clsName)) {
                pm.setComponentEnabledSetting(
                        new ComponentName(ctx, other),
                        PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                        PackageManager.DONT_KILL_APP);
            }
        }
        prefs(ctx).edit().putString("disguise", clsName).apply();
        lock();
        Intent launch = pm.getLaunchIntentForPackage(ctx.getPackageName());
        if (launch != null) {
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
            ctx.startActivity(launch);
        }
        ctx.finishAffinity();
    }

    /** Быстрая блокировка: стереть ключ и закрыть все экраны. */
    public static void lockAndClose(Activity ctx) {
        lock();
        ctx.finishAffinity();
    }

    /** Открыть системную страницу «Все файлы» для этого приложения (Android 11+). */
    public static void openStorageSettings(Activity ctx) {
        try {
            Intent i = new Intent(
                    android.provider.Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                    android.net.Uri.parse("package:" + ctx.getPackageName()));
            ctx.startActivity(i);
        } catch (Exception e1) {
            try {
                ctx.startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION));
            } catch (Exception e2) {
                Toast.makeText(ctx, R.string.perm_denied, Toast.LENGTH_LONG).show();
            }
        }
    }

    public static void toast(Context c, int resId) {
        Toast.makeText(c, resId, Toast.LENGTH_SHORT).show();
    }

    public static boolean storageWritable() {
        File d = NoteStore.dir();
        if (!d.exists() && !d.mkdirs()) {
            return false;
        }
        File probe = new File(d, ".probe" + System.nanoTime());
        try {
            java.io.FileOutputStream fos = new java.io.FileOutputStream(probe);
            try {
                fos.write(0);
                fos.getFD().sync();
            } finally {
                fos.close();
            }
            return true;
        } catch (Exception e) {
            return false;
        } finally {
            probe.delete();
        }
    }

    public static boolean haveWritePermission(Context c) {
        if (android.os.Build.VERSION.SDK_INT < 23) {
            return true;
        }
        return c.checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE)
                == PackageManager.PERMISSION_GRANTED;
    }

    public static boolean isAllFilesAccess() {
        if (android.os.Build.VERSION.SDK_INT < 30) {
            return true;
        }
        try {
            return Environment.isExternalStorageManager();
        } catch (Throwable t) {
            return false;
        }
    }
}
