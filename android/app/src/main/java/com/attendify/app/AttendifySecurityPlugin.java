package com.attendify.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyInfo;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "AttendifySecurity")
public class AttendifySecurityPlugin extends Plugin {

    private static final String KEYSTORE_PROVIDER = "AndroidKeyStore";
    private static final String VAULT_AES_ALIAS = "attendify_vault_aes_v1";
    private static final String DEVICE_EC_ALIAS = "attendify_device_ecdsa_v1";
    private static final String PREFS_NAME = "attendify_secure_vault";
    private static final String KEY_REFRESH_BLOB = "refresh_blob_gcm";
    private static final String KEY_PKCE_BLOB = "pending_pkce_gcm";

    private SecretKey getOrCreateVaultAesKey() throws Exception {
        KeyStore ks = KeyStore.getInstance(KEYSTORE_PROVIDER);
        ks.load(null);
        if (ks.containsAlias(VAULT_AES_ALIAS)) {
            KeyStore.Entry entry = ks.getEntry(VAULT_AES_ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) {
                return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            }
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER);
        kg.init(
            new KeyGenParameterSpec.Builder(
                VAULT_AES_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        return kg.generateKey();
    }

    private String encryptWithKeystore(String plaintext) throws Exception {
        SecretKey key = getOrCreateVaultAesKey();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key);
        byte[] iv = cipher.getIV();
        byte[] ct = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
        return Base64.encodeToString(iv, Base64.NO_WRAP) + "." + Base64.encodeToString(ct, Base64.NO_WRAP);
    }

    private String decryptWithKeystore(String encoded) throws Exception {
        if (encoded == null || !encoded.contains(".")) return null;
        String[] parts = encoded.split("\\.", 2);
        byte[] iv = Base64.decode(parts[0], Base64.NO_WRAP);
        byte[] ct = Base64.decode(parts[1], Base64.NO_WRAP);
        SecretKey key = getOrCreateVaultAesKey();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
        byte[] pt = cipher.doFinal(ct);
        return new String(pt, StandardCharsets.UTF_8);
    }

    private SharedPreferences getPrefs() {
        return getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private KeyPair getOrCreateDeviceEcKeyPair() throws Exception {
        KeyStore ks = KeyStore.getInstance(KEYSTORE_PROVIDER);
        ks.load(null);
        if (ks.containsAlias(DEVICE_EC_ALIAS)) {
            PrivateKey priv = (PrivateKey) ks.getKey(DEVICE_EC_ALIAS, null);
            PublicKey pub = ks.getCertificate(DEVICE_EC_ALIAS).getPublicKey();
            if (priv != null && pub != null) {
                return new KeyPair(pub, priv);
            }
        }
        KeyPairGenerator kpg = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE_PROVIDER);
        kpg.initialize(
            new KeyGenParameterSpec.Builder(
                DEVICE_EC_ALIAS,
                KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_VERIFY
            )
                .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .build()
        );
        return kpg.generateKeyPair();
    }

    private JSObject describeEcKey(KeyPair kp) throws Exception {
        byte[] spki = kp.getPublic().getEncoded();
        String spkiB64 = Base64.encodeToString(spki, Base64.NO_WRAP);
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] hash = digest.digest(spki);
        StringBuilder hex = new StringBuilder();
        for (int i = 0; i < 16; i++) {
            hex.append(String.format("%02x", hash[i]));
        }
        String keystoreKeyId = "aks1_" + hex;

        boolean hardwareBacked = false;
        String securityLevel = "UNKNOWN";
        try {
            KeyFactory kf = KeyFactory.getInstance(kp.getPrivate().getAlgorithm(), KEYSTORE_PROVIDER);
            KeyInfo info = kf.getKeySpec(kp.getPrivate(), KeyInfo.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                int lvl = info.getSecurityLevel();
                if (lvl == KeyProperties.SECURITY_LEVEL_STRONGBOX) {
                    hardwareBacked = true;
                    securityLevel = "STRONGBOX";
                } else if (lvl == KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT) {
                    hardwareBacked = true;
                    securityLevel = "TRUSTED_ENVIRONMENT";
                } else if (lvl == KeyProperties.SECURITY_LEVEL_UNKNOWN_SECURE) {
                    hardwareBacked = true;
                    securityLevel = "UNKNOWN_SECURE";
                } else if (lvl == KeyProperties.SECURITY_LEVEL_SOFTWARE) {
                    hardwareBacked = false;
                    securityLevel = "SOFTWARE";
                } else {
                    hardwareBacked = false;
                    securityLevel = "UNKNOWN";
                }
            } else {
                hardwareBacked = false;
                securityLevel = "KEYSTORE_LEGACY";
            }
        } catch (Exception ignored) {
            securityLevel = "UNAVAILABLE";
        }

        JSObject out = new JSObject();
        out.put("keystoreKeyId", keystoreKeyId);
        out.put("publicKeySpkiBase64", spkiB64);
        out.put("hardwareBacked", hardwareBacked);
        out.put("securityLevel", securityLevel);
        out.put("deviceLabel", Build.MANUFACTURER + " " + Build.MODEL);
        return out;
    }

    @PluginMethod
    public void getDeviceKeyInfo(PluginCall call) {
        try {
            KeyPair kp = getOrCreateDeviceEcKeyPair();
            call.resolve(describeEcKey(kp));
        } catch (Exception e) {
            call.reject("Unable to access Android Keystore device key: " + e.getMessage());
        }
    }

    @PluginMethod
    public void signChallenge(PluginCall call) {
        String challenge = call.getString("challenge", "");
        if (challenge == null || challenge.trim().isEmpty()) {
            call.reject("Challenge payload is required.");
            return;
        }
        try {
            KeyPair kp = getOrCreateDeviceEcKeyPair();
            Signature signer = Signature.getInstance("SHA256withECDSA");
            signer.initSign(kp.getPrivate());
            signer.update(challenge.getBytes(StandardCharsets.UTF_8));
            byte[] sigBytes = signer.sign();

            JSObject out = describeEcKey(kp);
            out.put("signatureBase64", Base64.encodeToString(sigBytes, Base64.NO_WRAP));
            call.resolve(out);
        } catch (Exception e) {
            call.reject("Unable to sign challenge with Android Keystore: " + e.getMessage());
        }
    }

    @PluginMethod
    public void storeSecureRefresh(PluginCall call) {
        String payload = call.getString("payload", "");
        if (payload == null || payload.isEmpty()) {
            call.reject("Encrypted vault payload cannot be empty.");
            return;
        }
        try {
            String blob = encryptWithKeystore(payload);
            getPrefs().edit().putString(KEY_REFRESH_BLOB, blob).apply();
            call.resolve();
        } catch (Exception e) {
            call.reject("Unable to store encrypted refresh credential: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getSecureRefresh(PluginCall call) {
        try {
            String blob = getPrefs().getString(KEY_REFRESH_BLOB, null);
            JSObject res = new JSObject();
            if (blob == null) {
                res.put("payload", JSObject.NULL);
                call.resolve(res);
                return;
            }
            String pt = decryptWithKeystore(blob);
            res.put("payload", pt != null ? pt : JSObject.NULL);
            call.resolve(res);
        } catch (Exception e) {
            getPrefs().edit().remove(KEY_REFRESH_BLOB).apply();
            JSObject res = new JSObject();
            res.put("payload", JSObject.NULL);
            call.resolve(res);
        }
    }

    @PluginMethod
    public void clearSecureRefresh(PluginCall call) {
        getPrefs().edit().remove(KEY_REFRESH_BLOB).apply();
        call.resolve();
    }

    @PluginMethod
    public void savePendingPkce(PluginCall call) {
        String payload = call.getString("payload", "");
        if (payload == null || payload.isEmpty()) {
            call.reject("PKCE payload is required.");
            return;
        }
        try {
            String blob = encryptWithKeystore(payload);
            getPrefs().edit().putString(KEY_PKCE_BLOB, blob).apply();
            call.resolve();
        } catch (Exception e) {
            call.reject("Unable to save PKCE state: " + e.getMessage());
        }
    }

    @PluginMethod
    public void consumePendingPkce(PluginCall call) {
        try {
            String blob = getPrefs().getString(KEY_PKCE_BLOB, null);
            getPrefs().edit().remove(KEY_PKCE_BLOB).apply();
            JSObject res = new JSObject();
            res.put("payload", blob != null ? decryptWithKeystore(blob) : JSObject.NULL);
            call.resolve(res);
        } catch (Exception e) {
            getPrefs().edit().remove(KEY_PKCE_BLOB).apply();
            JSObject res = new JSObject();
            res.put("payload", JSObject.NULL);
            call.resolve(res);
        }
    }
}
