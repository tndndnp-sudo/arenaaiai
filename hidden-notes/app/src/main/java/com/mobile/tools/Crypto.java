package com.mobile.tools;

import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;

import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Криптография заметок.
 *
 * Формат файла (текст с расширением .exe):
 *   MZHN1:&lt;base64 salt&gt;:&lt;base64 iv&gt;:&lt;base64 ciphertext&gt;
 *
 * Ключ: PBKDF2-HMAC-SHA256(PIN, salt, 150000 итераций, 256 бит).
 * Шифр: AES-256-GCM (аутентифицированное шифрование, тег 128 бит).
 * Соль одинакова для всех заметок хранилища и записана в каждый файл,
 * поэтому файл можно расшифровать и на компьютере, зная только PIN.
 */
public final class Crypto {

    public static final String MAGIC = "MZHN1:";
    public static final int ITERATIONS = 150000;
    public static final int SALT_LEN = 16;
    public static final int IV_LEN = 12;
    private static final int KEY_BITS = 256;
    private static final int TAG_BITS = 128;

    private Crypto() {
    }

    public static byte[] randomBytes(int n) {
        byte[] b = new byte[n];
        new SecureRandom().nextBytes(b);
        return b;
    }

    /** Вывод ключа из PIN-кода. Ручной PBKDF2 — работает на всех версиях Android. */
    public static SecretKey deriveKey(char[] pin, byte[] salt) {
        byte[] pwd = new String(pin).getBytes(StandardCharsets.UTF_8);
        byte[] dk = pbkdf2(pwd, salt, ITERATIONS, KEY_BITS / 8);
        return new SecretKeySpec(dk, "AES");
    }

    /** RFC 2898 PBKDF2-HMAC-SHA256. */
    private static byte[] pbkdf2(byte[] password, byte[] salt, int iterations, int dkLen) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(password, "HmacSHA256"));
            int hLen = mac.getMacLength();
            int blocks = (dkLen + hLen - 1) / hLen;
            byte[] dk = new byte[dkLen];
            byte[] idx = new byte[4];
            int off = 0;
            for (int i = 1; i <= blocks; i++) {
                idx[0] = (byte) (i >>> 24);
                idx[1] = (byte) (i >>> 16);
                idx[2] = (byte) (i >>> 8);
                idx[3] = (byte) i;
                byte[] u = mac.doFinal(concat(salt, idx));
                byte[] t = u.clone();
                for (int j = 1; j < iterations; j++) {
                    u = mac.doFinal(u);
                    for (int k = 0; k < t.length; k++) {
                        t[k] ^= u[k];
                    }
                }
                int n = Math.min(hLen, dkLen - off);
                System.arraycopy(t, 0, dk, off, n);
                off += n;
            }
            return dk;
        } catch (GeneralSecurityException e) {
            throw new RuntimeException(e);
        }
    }

    private static byte[] concat(byte[] a, byte[] b) {
        byte[] r = new byte[a.length + b.length];
        System.arraycopy(a, 0, r, 0, a.length);
        System.arraycopy(b, 0, r, a.length, b.length);
        return r;
    }

    /** Шифрование: результат — строка MZHN1:salt:iv:ct. */
    public static String encrypt(SecretKey key, byte[] salt, String plaintext) {
        try {
            byte[] iv = randomBytes(IV_LEN);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, iv));
            byte[] ct = c.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
            return MAGIC + b64(salt) + ":" + b64(iv) + ":" + b64(ct);
        } catch (GeneralSecurityException e) {
            throw new RuntimeException(e);
        }
    }

    /**
     * Расшифровка. Возвращает null, если ключ неверен или файл повреждён.
     * (Соль берётся из файла; ключ должен быть выведен из соли этого же хранилища.)
     */
    public static String decrypt(SecretKey key, String blob) {
        try {
            if (blob == null || !blob.startsWith(MAGIC)) {
                return null;
            }
            String[] parts = blob.substring(MAGIC.length()).split(":", -1);
            if (parts.length != 3) {
                return null;
            }
            byte[] iv = Base64.decode(parts[1], Base64.NO_WRAP);
            byte[] ct = Base64.decode(parts[2], Base64.NO_WRAP);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, iv));
            return new String(c.doFinal(ct), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        }
    }

    private static String b64(byte[] b) {
        return Base64.encodeToString(b, Base64.NO_WRAP);
    }
}
