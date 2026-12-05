package com.pspwlk.mt;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.security.spec.KeySpec;
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Authenticated file encryption vault using AES-256-GCM + PBKDF2WithHmacSHA256.
 * Format (.pmtv):
 *   [0..7]   Magic "PMTV1\0\0\0"
 *   [8..23]  16-byte random salt
 *   [24..35] 12-byte random GCM IV
 *   [36..]   Ciphertext + 16-byte GCM authentication tag
 *
 * Compatible with WebCrypto AES-256-GCM fallback in browser preview.
 */
public final class CryptoVault {

    private static final byte[] MAGIC = new byte[]{'P', 'M', 'T', 'V', '1', 0, 0, 0};
    private static final int SALT_LEN = 16;
    private static final int IV_LEN = 12;
    private static final int TAG_BITS = 128;
    private static final int ITERATIONS = 120_000;
    private static final long MAX_FILE_BYTES = 64L * 1024L * 1024L;

    private CryptoVault() {}

    public static String encryptFile(String srcPath, String dstPath, String password, boolean deleteOriginal) throws Exception {
        if (password == null || password.length() < 4) {
            throw new Exception("Пароль должен быть не короче 4 символов");
        }
        File src = new File(srcPath);
        byte[] plain;
        boolean usedRoot = false;
        if (src.exists() && src.canRead()) {
            if (src.isDirectory()) throw new Exception("Сначала запакуйте папку в ZIP, затем шифруйте");
            if (src.length() > MAX_FILE_BYTES) throw new Exception("Файл больше 64 MB");
            plain = readAll(src);
        } else if (RootShell.checkRoot(false)) {
            plain = RootShell.readFileBytesRoot(srcPath, 0, (int) MAX_FILE_BYTES);
            usedRoot = true;
        } else {
            throw new Exception("Нет доступа к файлу: " + srcPath);
        }

        String outPath = (dstPath != null && !dstPath.isEmpty()) ? dstPath : (srcPath + ".pmtv");
        SecureRandom rng = new SecureRandom();
        byte[] salt = new byte[SALT_LEN];
        byte[] iv = new byte[IV_LEN];
        rng.nextBytes(salt);
        rng.nextBytes(iv);

        SecretKeySpec key = deriveKey(password, salt);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, iv));
        cipher.updateAAD(MAGIC);
        byte[] ct = cipher.doFinal(plain);

        ByteArrayOutputStream out = new ByteArrayOutputStream(MAGIC.length + SALT_LEN + IV_LEN + ct.length);
        out.write(MAGIC);
        out.write(salt);
        out.write(iv);
        out.write(ct);
        byte[] packed = out.toByteArray();

        writeBytesSmart(outPath, packed, usedRoot);
        if (deleteOriginal && !outPath.equals(srcPath)) {
            if (!src.delete() && RootShell.checkRoot(false)) {
                RootShell.exec("rm -f " + RootShell.shQuote(srcPath), true, 8000);
            }
        }
        return outPath;
    }

    public static String decryptFile(String srcPath, String dstPath, String password, boolean deleteEncrypted) throws Exception {
        if (password == null || password.isEmpty()) {
            throw new Exception("Введите пароль");
        }
        File src = new File(srcPath);
        byte[] packed;
        boolean usedRoot = false;
        if (src.exists() && src.canRead()) {
            if (src.length() > MAX_FILE_BYTES + 1024) throw new Exception("Файл слишком большой");
            packed = readAll(src);
        } else if (RootShell.checkRoot(false)) {
            packed = RootShell.readFileBytesRoot(srcPath, 0, (int) (MAX_FILE_BYTES + 1024));
            usedRoot = true;
        } else {
            throw new Exception("Нет доступа к файлу: " + srcPath);
        }

        int hdrLen = MAGIC.length + SALT_LEN + IV_LEN;
        if (packed.length < hdrLen + 16) {
            throw new Exception("Неверный формат .pmtv файла");
        }
        for (int i = 0; i < MAGIC.length; i++) {
            if (packed[i] != MAGIC[i]) {
                throw new Exception("Файл не зашифрован pspwlkMT Vault (PMTV1)");
            }
        }
        byte[] salt = Arrays.copyOfRange(packed, MAGIC.length, MAGIC.length + SALT_LEN);
        byte[] iv = Arrays.copyOfRange(packed, MAGIC.length + SALT_LEN, hdrLen);
        byte[] ct = Arrays.copyOfRange(packed, hdrLen, packed.length);

        SecretKeySpec key = deriveKey(password, salt);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, iv));
        cipher.updateAAD(MAGIC);
        byte[] plain;
        try {
            plain = cipher.doFinal(ct);
        } catch (Exception e) {
            throw new Exception("Неверный пароль или файл повреждён (GCM auth failed)");
        }

        String outPath = dstPath;
        if (outPath == null || outPath.isEmpty()) {
            outPath = srcPath.endsWith(".pmtv")
                ? srcPath.substring(0, srcPath.length() - 5)
                : (srcPath + ".dec");
        }
        writeBytesSmart(outPath, plain, usedRoot);
        if (deleteEncrypted && !outPath.equals(srcPath)) {
            if (!src.delete() && RootShell.checkRoot(false)) {
                RootShell.exec("rm -f " + RootShell.shQuote(srcPath), true, 8000);
            }
        }
        return outPath;
    }

    private static SecretKeySpec deriveKey(String password, byte[] salt) throws Exception {
        try {
            KeySpec spec = new PBEKeySpec(password.toCharArray(), salt, ITERATIONS, 256);
            SecretKeyFactory f = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256");
            return new SecretKeySpec(f.generateSecret(spec).getEncoded(), "AES");
        } catch (java.security.NoSuchAlgorithmException fallback) {
            // Pure RFC 2898 PBKDF2-HMAC-SHA256 for Android 7.x (API 24-25)
            javax.crypto.Mac mac = javax.crypto.Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(password.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            byte[] saltBlk = new byte[salt.length + 4];
            System.arraycopy(salt, 0, saltBlk, 0, salt.length);
            saltBlk[salt.length + 3] = 1; // block index 1 (32 bytes = 256 bits)
            byte[] u = mac.doFinal(saltBlk);
            byte[] out = Arrays.copyOf(u, u.length);
            for (int i = 1; i < ITERATIONS; i++) {
                u = mac.doFinal(u);
                for (int j = 0; j < out.length; j++) out[j] ^= u[j];
            }
            return new SecretKeySpec(out, "AES");
        }
    }

    private static byte[] readAll(File f) throws Exception {
        try (FileInputStream fis = new FileInputStream(f);
             ByteArrayOutputStream bos = new ByteArrayOutputStream((int) f.length())) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = fis.read(buf)) != -1) bos.write(buf, 0, n);
            return bos.toByteArray();
        }
    }

    private static void writeBytesSmart(String path, byte[] data, boolean preferRoot) throws Exception {
        File out = new File(path);
        if (!preferRoot) {
            try {
                File p = out.getParentFile();
                if (p != null && !p.exists()) p.mkdirs();
                try (FileOutputStream fos = new FileOutputStream(out)) {
                    fos.write(data);
                }
                return;
            } catch (Exception ignored) {}
        }
        RootShell.writeFileBytesRoot(path, data, false);
    }
}
