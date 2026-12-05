package com.pspwlk.mt;

import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;

/**
 * Full-featured ZIP / APK / JAR browser, extractor, creator, AXML binary XML decoder,
 * APK certificate verifier & DEX header/string analyzer.
 */
public final class ApkInspector {

    private ApkInspector() {}

    public static JSONObject listZip(String archivePath, int maxEntries) throws Exception {
        File f = new File(archivePath);
        if (!f.exists() || !f.canRead()) {
            throw new Exception("Архив недоступен для чтения: " + archivePath);
        }
        int cap = maxEntries > 0 ? Math.min(maxEntries, 5000) : 2000;
        JSONArray arr = new JSONArray();
        int total = 0;
        long totalUncompressed = 0;
        try (ZipFile zf = new ZipFile(f)) {
            Enumeration<? extends ZipEntry> en = zf.entries();
            while (en.hasMoreElements()) {
                ZipEntry ze = en.nextElement();
                total++;
                if (ze.getSize() > 0) totalUncompressed += ze.getSize();
                if (arr.length() < cap) {
                    JSONObject o = new JSONObject();
                    o.put("name", ze.getName());
                    o.put("dir", ze.isDirectory());
                    o.put("size", ze.getSize());
                    o.put("compressed", ze.getCompressedSize());
                    o.put("method", ze.getMethod() == ZipEntry.STORED ? "STORED" : "DEFLATE");
                    o.put("crc", String.format("%08x", ze.getCrc()));
                    o.put("time", ze.getTime());
                    arr.put(o);
                }
            }
        }
        JSONObject res = new JSONObject();
        res.put("ok", true);
        res.put("path", archivePath);
        res.put("archiveSize", f.length());
        res.put("totalEntries", total);
        res.put("totalUncompressed", totalUncompressed);
        res.put("truncated", total > cap);
        res.put("entries", arr);
        return res;
    }

    public static JSONObject readZipEntry(String archivePath, String entryName, boolean decodeAxml) throws Exception {
        try (ZipFile zf = new ZipFile(new File(archivePath))) {
            ZipEntry ze = zf.getEntry(entryName);
            if (ze == null) throw new Exception("Файл не найден в архиве: " + entryName);
            if (ze.getSize() > 2 * 1024 * 1024) {
                throw new Exception("Запись больше 2 MB (" + ze.getSize() + " B)");
            }
            byte[] data = readStream(zf.getInputStream(ze), 2 * 1024 * 1024);
            boolean isAxml = data.length >= 8
                    && (data[0] & 0xff) == 0x03 && (data[1] & 0xff) == 0x00
                    && (data[2] & 0xff) == 0x08 && (data[3] & 0xff) == 0x00;
            String text;
            if (decodeAxml && isAxml) {
                text = decodeBinaryXml(data);
            } else {
                text = new String(data, StandardCharsets.UTF_8);
            }
            JSONObject res = new JSONObject();
            res.put("ok", true);
            res.put("entry", entryName);
            res.put("size", data.length);
            res.put("decodedAxml", decodeAxml && isAxml);
            res.put("text", text);
            return res;
        }
    }

    public static JSONObject extractZip(String archivePath, String destDir) throws Exception {
        File outRoot = new File(destDir);
        if (!outRoot.exists() && !outRoot.mkdirs()) {
            throw new Exception("Не удалось создать папку: " + destDir);
        }
        String rootCanon = outRoot.getCanonicalPath() + File.separator;
        int files = 0;
        long bytes = 0;
        try (ZipFile zf = new ZipFile(new File(archivePath))) {
            Enumeration<? extends ZipEntry> en = zf.entries();
            byte[] buf = new byte[16384];
            while (en.hasMoreElements()) {
                ZipEntry ze = en.nextElement();
                File target = new File(outRoot, ze.getName());
                String targetCanon = target.getCanonicalPath();
                if (!targetCanon.startsWith(rootCanon) && !targetCanon.equals(outRoot.getCanonicalPath())) {
                    throw new Exception("Zip-Slip blocked: " + ze.getName());
                }
                if (ze.isDirectory()) {
                    target.mkdirs();
                } else {
                    File p = target.getParentFile();
                    if (p != null && !p.exists()) p.mkdirs();
                    try (InputStream in = zf.getInputStream(ze);
                         FileOutputStream fos = new FileOutputStream(target)) {
                        int n;
                        while ((n = in.read(buf)) != -1) {
                            fos.write(buf, 0, n);
                            bytes += n;
                        }
                    }
                    files++;
                }
            }
        }
        JSONObject res = new JSONObject();
        res.put("ok", true);
        res.put("dest", destDir);
        res.put("files", files);
        res.put("bytes", bytes);
        return res;
    }

    public static JSONObject createZip(List<String> srcPaths, String outZipPath) throws Exception {
        File outFile = new File(outZipPath);
        File parent = outFile.getParentFile();
        if (parent != null && !parent.exists()) parent.mkdirs();
        int[] count = new int[]{0};
        try (ZipOutputStream zos = new ZipOutputStream(new FileOutputStream(outFile))) {
            zos.setLevel(6);
            byte[] buf = new byte[16384];
            for (String sp : srcPaths) {
                File f = new File(sp);
                if (!f.exists()) continue;
                addToZip(zos, f, f.getName(), buf, count);
            }
        }
        JSONObject res = new JSONObject();
        res.put("ok", true);
        res.put("path", outZipPath);
        res.put("files", count[0]);
        res.put("size", outFile.length());
        return res;
    }

    private static void addToZip(ZipOutputStream zos, File file, String entryName, byte[] buf, int[] count) throws Exception {
        if (file.isDirectory()) {
            String dirName = entryName.endsWith("/") ? entryName : (entryName + "/");
            zos.putNextEntry(new ZipEntry(dirName));
            zos.closeEntry();
            File[] children = file.listFiles();
            if (children != null) {
                for (File c : children) {
                    addToZip(zos, c, dirName + c.getName(), buf, count);
                }
            }
        } else {
            zos.putNextEntry(new ZipEntry(entryName));
            try (FileInputStream fis = new FileInputStream(file)) {
                int n;
                while ((n = fis.read(buf)) != -1) zos.write(buf, 0, n);
            }
            zos.closeEntry();
            count[0]++;
        }
    }

    /** Full APK inspection: manifest, permissions, components, signing certs, DEX stats. */
    @SuppressWarnings("deprecation")
    public static JSONObject inspectApk(Context ctx, String apkPath, String dexSearch) throws Exception {
        File f = new File(apkPath);
        if (!f.exists() || !f.canRead()) {
            throw new Exception("APK недоступен: " + apkPath);
        }
        JSONObject res = new JSONObject();
        res.put("ok", true);
        res.put("path", apkPath);
        res.put("size", f.length());

        PackageManager pm = ctx.getPackageManager();
        int flags = PackageManager.GET_PERMISSIONS
                | PackageManager.GET_ACTIVITIES
                | PackageManager.GET_SERVICES
                | PackageManager.GET_RECEIVERS;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            flags |= PackageManager.GET_SIGNING_CERTIFICATES;
        } else {
            flags |= PackageManager.GET_SIGNATURES;
        }
        PackageInfo pi = pm.getPackageArchiveInfo(apkPath, flags);
        if (pi != null) {
            res.put("packageName", pi.packageName != null ? pi.packageName : "");
            res.put("versionName", pi.versionName != null ? pi.versionName : "");
            long vc = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? pi.getLongVersionCode() : pi.versionCode;
            res.put("versionCode", vc);
            if (pi.applicationInfo != null) {
                ApplicationInfo ai = pi.applicationInfo;
                ai.sourceDir = apkPath;
                ai.publicSourceDir = apkPath;
                CharSequence lbl = ai.loadLabel(pm);
                res.put("label", lbl != null ? lbl.toString() : pi.packageName);
                res.put("minSdk", ai.minSdkVersion);
                res.put("targetSdk", ai.targetSdkVersion);
                res.put("debuggable", (ai.flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
            }
            JSONArray perms = new JSONArray();
            if (pi.requestedPermissions != null) {
                for (String p : pi.requestedPermissions) perms.put(p);
            }
            res.put("permissions", perms);

            JSONArray acts = new JSONArray();
            if (pi.activities != null) {
                for (android.content.pm.ActivityInfo a : pi.activities) acts.put(a.name);
            }
            res.put("activities", acts);

            JSONArray svcs = new JSONArray();
            if (pi.services != null) {
                for (android.content.pm.ServiceInfo s : pi.services) svcs.put(s.name);
            }
            res.put("services", svcs);

            JSONArray rcvs = new JSONArray();
            if (pi.receivers != null) {
                for (android.content.pm.ActivityInfo r : pi.receivers) rcvs.put(r.name);
            }
            res.put("receivers", rcvs);

            JSONArray certs = new JSONArray();
            Signature[] sigs = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && pi.signingInfo != null) {
                SigningInfo si = pi.signingInfo;
                sigs = si.hasMultipleSigners() ? si.getApkContentsSigners() : si.getSigningCertificateHistory();
            } else {
                sigs = pi.signatures;
            }
            if (sigs != null) {
                CertificateFactory cf = CertificateFactory.getInstance("X.509");
                for (Signature sig : sigs) {
                    byte[] raw = sig.toByteArray();
                    JSONObject co = new JSONObject();
                    co.put("sha256", digestHex("SHA-256", raw));
                    co.put("sha1", digestHex("SHA-1", raw));
                    co.put("md5", digestHex("MD5", raw));
                    try {
                        X509Certificate x = (X509Certificate) cf.generateCertificate(new ByteArrayInputStream(raw));
                        co.put("subject", x.getSubjectX500Principal().getName());
                        co.put("issuer", x.getIssuerX500Principal().getName());
                        co.put("algo", x.getSigAlgName());
                        co.put("notBefore", String.valueOf(x.getNotBefore()));
                        co.put("notAfter", String.valueOf(x.getNotAfter()));
                    } catch (Throwable ignored) {}
                    certs.put(co);
                }
            }
            res.put("certs", certs);
        }

        // Parse ZIP contents: decoded AndroidManifest.xml + DEX headers + optional DEX string search
        JSONArray dexList = new JSONArray();
        JSONArray dexHits = new JSONArray();
        JSONArray nativeLibs = new JSONArray();
        String manifestXml = "";
        int totalEntries = 0;

        try (ZipFile zf = new ZipFile(f)) {
            Enumeration<? extends ZipEntry> en = zf.entries();
            while (en.hasMoreElements()) {
                ZipEntry ze = en.nextElement();
                totalEntries++;
                String name = ze.getName();
                if (name.equals("AndroidManifest.xml")) {
                    byte[] raw = readStream(zf.getInputStream(ze), 1024 * 1024);
                    try {
                        manifestXml = decodeBinaryXml(raw);
                    } catch (Throwable t) {
                        manifestXml = "<!-- AXML decode error: " + t.getMessage() + " -->";
                    }
                } else if (name.startsWith("lib/") && name.endsWith(".so")) {
                    nativeLibs.put(name + " (" + ze.getSize() + " B)");
                } else if (name.matches("classes[0-9]*\\.dex")) {
                    byte[] dex = readStream(zf.getInputStream(ze), 12 * 1024 * 1024);
                    if (dex.length >= 112 && dex[0] == 'd' && dex[1] == 'e' && dex[2] == 'x') {
                        ByteBuffer bb = ByteBuffer.wrap(dex).order(ByteOrder.LITTLE_ENDIAN);
                        String ver = new String(dex, 4, 3, StandardCharsets.US_ASCII);
                        int fileSize = bb.getInt(32);
                        int stringIdsSize = bb.getInt(56);
                        int stringIdsOff = bb.getInt(60);
                        int typeIdsSize = bb.getInt(64);
                        int fieldIdsSize = bb.getInt(80);
                        int methodIdsSize = bb.getInt(88);
                        int classDefsSize = bb.getInt(96);

                        JSONObject dx = new JSONObject();
                        dx.put("name", name);
                        dx.put("version", ver);
                        dx.put("size", fileSize);
                        dx.put("strings", stringIdsSize);
                        dx.put("types", typeIdsSize);
                        dx.put("fields", fieldIdsSize);
                        dx.put("methods", methodIdsSize);
                        dx.put("classes", classDefsSize);
                        dexList.put(dx);

                        if (dexSearch != null && !dexSearch.trim().isEmpty() && dexHits.length() < 150) {
                            String needle = dexSearch.trim().toLowerCase();
                            int maxScan = Math.min(stringIdsSize, 60000);
                            for (int i = 0; i < maxScan && dexHits.length() < 150; i++) {
                                int idPos = stringIdsOff + i * 4;
                                if (idPos + 4 > dex.length) break;
                                int strOff = bb.getInt(idPos);
                                String s = readMutf8(dex, strOff);
                                if (s != null && s.toLowerCase().contains(needle)) {
                                    dexHits.put(name + ": " + (s.length() > 160 ? s.substring(0, 160) + "…" : s));
                                }
                            }
                        }
                    }
                }
            }
        }
        res.put("totalEntries", totalEntries);
        res.put("manifestXml", manifestXml);
        res.put("dex", dexList);
        res.put("dexHits", dexHits);
        res.put("nativeLibs", nativeLibs);
        return res;
    }

    private static String readMutf8(byte[] dex, int off) {
        if (off < 0 || off >= dex.length) return null;
        int p = off;
        // Skip ULEB128 utf16_size
        for (int k = 0; k < 5 && p < dex.length; k++) {
            int b = dex[p++] & 0xff;
            if ((b & 0x80) == 0) break;
        }
        int start = p;
        int end = start;
        int cap = Math.min(dex.length, start + 512);
        while (end < cap && dex[end] != 0) end++;
        if (end <= start) return "";
        return new String(dex, start, end - start, StandardCharsets.UTF_8);
    }

    /** Standalone Android binary XML (AXML) decoder. */
    public static String decodeBinaryXml(byte[] data) {
        if (data == null || data.length < 12) return "";
        ByteBuffer bb = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN);
        int type = bb.getShort(0) & 0xffff;
        if (type != 0x0003) {
            return new String(data, StandardCharsets.UTF_8);
        }
        int totalSize = Math.min(bb.getInt(4), data.length);
        int pos = bb.getShort(2) & 0xffff;

        List<String> strings = new ArrayList<>();
        StringBuilder out = new StringBuilder("<?xml version=\"1.0\" encoding=\"utf-8\"?>\n");
        int indent = 0;

        while (pos + 8 <= totalSize) {
            int cType = bb.getShort(pos) & 0xffff;
            int cHdr = bb.getShort(pos + 2) & 0xffff;
            int cSize = bb.getInt(pos + 4);
            if (cSize < 8 || pos + cSize > totalSize) break;

            if (cType == 0x0001) {
                // RES_STRING_POOL_TYPE
                int strCount = bb.getInt(pos + 8);
                int flags = bb.getInt(pos + 16);
                boolean isUtf8 = (flags & 0x0100) != 0;
                int stringsStart = pos + bb.getInt(pos + 20);
                for (int i = 0; i < strCount; i++) {
                    int sOff = stringsStart + bb.getInt(pos + cHdr + i * 4);
                    strings.add(readPoolString(data, sOff, isUtf8));
                }
            } else if (cType == 0x0102) {
                // START_ELEMENT
                int nameIdx = bb.getInt(pos + 20);
                int attrStart = bb.getShort(pos + 24) & 0xffff;
                int attrSize = bb.getShort(pos + 26) & 0xffff;
                int attrCount = bb.getShort(pos + 28) & 0xffff;
                String tag = getStr(strings, nameIdx);
                appendIndent(out, indent);
                out.append('<').append(tag);
                if (indent == 0) {
                    out.append(" xmlns:android=\"http://schemas.android.com/apk/res/android\"");
                }
                int aBase = pos + cHdr + (attrStart - 20 >= 0 ? attrStart - 20 : 0);
                if (cHdr == 16) aBase = pos + 16 + attrStart;
                for (int i = 0; i < attrCount; i++) {
                    int ap = aBase + i * Math.max(attrSize, 20);
                    if (ap + 20 > pos + cSize) break;
                    int aNs = bb.getInt(ap);
                    int aName = bb.getInt(ap + 4);
                    int aRaw = bb.getInt(ap + 8);
                    int aValType = data[ap + 15] & 0xff;
                    int aValData = bb.getInt(ap + 16);
                    String nsStr = getStr(strings, aNs);
                    String prefix = nsStr.contains("schemas.android.com") ? "android:" : "";
                    String key = getStr(strings, aName);
                    String val = formatAttrVal(strings, aRaw, aValType, aValData);
                    out.append('\n');
                    appendIndent(out, indent + 1);
                    out.append(prefix).append(key).append("=\"").append(xmlEsc(val)).append('"');
                }
                out.append(">\n");
                indent++;
            } else if (cType == 0x0103) {
                // END_ELEMENT
                indent = Math.max(0, indent - 1);
                String tag = getStr(strings, bb.getInt(pos + 20));
                appendIndent(out, indent);
                out.append("</").append(tag).append(">\n");
            }
            pos += cSize;
        }
        return out.toString();
    }

    private static String readPoolString(byte[] data, int off, boolean utf8) {
        if (off < 0 || off + 2 > data.length) return "";
        try {
            if (utf8) {
                int p = off;
                int u16len = data[p++] & 0xff;
                if ((u16len & 0x80) != 0 && p < data.length) p++;
                int u8len = data[p++] & 0xff;
                if ((u8len & 0x80) != 0 && p < data.length) {
                    u8len = ((u8len & 0x7f) << 8) | (data[p++] & 0xff);
                }
                int len = Math.min(u8len, Math.max(0, data.length - p));
                return new String(data, p, len, StandardCharsets.UTF_8);
            } else {
                int p = off;
                int len = (data[p] & 0xff) | ((data[p + 1] & 0xff) << 8);
                p += 2;
                if ((len & 0x8000) != 0 && p + 2 <= data.length) {
                    len = ((len & 0x7fff) << 16) | (data[p] & 0xff) | ((data[p + 1] & 0xff) << 8);
                    p += 2;
                }
                int byteLen = Math.min(len * 2, Math.max(0, data.length - p));
                return new String(data, p, byteLen, StandardCharsets.UTF_16LE);
            }
        } catch (Throwable t) {
            return "";
        }
    }

    private static String getStr(List<String> pool, int idx) {
        return (idx >= 0 && idx < pool.size()) ? pool.get(idx) : "";
    }

    private static String formatAttrVal(List<String> pool, int rawIdx, int vType, int vData) {
        if (vType == 0x03) return getStr(pool, vData);
        if (vType == 0x01) return String.format("@0x%08x", vData);
        if (vType == 0x02) return String.format("?0x%08x", vData);
        if (vType == 0x10) return String.valueOf(vData);
        if (vType == 0x11) return String.format("0x%x", vData);
        if (vType == 0x12) return vData != 0 ? "true" : "false";
        if (vType >= 0x1c && vType <= 0x1f) return String.format("#%08x", vData);
        if (rawIdx >= 0 && rawIdx < pool.size()) return pool.get(rawIdx);
        return String.valueOf(vData);
    }

    private static void appendIndent(StringBuilder sb, int n) {
        for (int i = 0; i < n; i++) sb.append("  ");
    }

    private static String xmlEsc(String s) {
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;");
    }

    private static byte[] readStream(InputStream in, int cap) throws Exception {
        try (InputStream src = in; ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[16384];
            int n, total = 0;
            while ((n = src.read(buf)) != -1) {
                int take = Math.min(n, cap - total);
                if (take > 0) {
                    bos.write(buf, 0, take);
                    total += take;
                }
                if (total >= cap) break;
            }
            return bos.toByteArray();
        }
    }

    private static String digestHex(String algo, byte[] data) throws Exception {
        MessageDigest md = MessageDigest.getInstance(algo);
        byte[] d = md.digest(data);
        StringBuilder sb = new StringBuilder(d.length * 2);
        for (byte b : d) sb.append(String.format("%02x", b & 0xff));
        return sb.toString();
    }
}
